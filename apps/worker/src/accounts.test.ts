import type { PeopleList } from "@dincharya/portal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Invitation } from "./accounts.ts";
import type { DurableState, Env } from "./env.ts";
import worker, { PersonDO, PortalDO } from "./index.ts";
import { fakeNamespace, idToken } from "./testing/fakes.ts";
import { fakePolicy, GUEST_POLICY } from "./testing/guests.ts";

const OWNER = "owner@example.com";
const WIFE = "wife@example.com";
const FRIEND = "friend@example.com";
const OTHER = "other@example.com";
const FACTS = {
  name: "Friend",
  birthDate: "1995-03-04",
  sex: "male",
  heightCm: 180,
  timeZone: "Asia/Kolkata",
};

function setup(vars: Partial<Env> = {}) {
  const env = {
    OWNER_EMAILS: `${OWNER}, ${WIFE.toUpperCase()}`,
    ORIGINS: "http://localhost:8787",
    BASE_PATH: "",
    GOOGLE_CLIENT_ID: "cid",
    GOOGLE_CLIENT_SECRET: "sec",
    ...vars,
  } as Env;
  const person = fakeNamespace((state: DurableState) => new PersonDO(state, env));
  const portal = fakeNamespace((state: DurableState) => new PortalDO(state, env));
  env.PERSON = person.namespace;
  env.PORTAL = portal.namespace;
  /** One request as this user; the answer's status and JSON. */
  const as = async (
    user: string,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    env.DEV_USER = user;
    const res = await worker.fetch(
      new Request(`http://localhost:8787${path}`, {
        method,
        redirect: "manual",
        headers: { "x-dincharya-request": "1", "content-type": "application/json", ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
    );
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json: json as never, text, location: res.headers.get("location") };
  };
  const signUp = async (email: string, facts: object = {}) => {
    await as(OWNER, "POST", "/api/invites", { email });
    return as(email, "POST", "/api/signup", { ...FACTS, email, ...facts });
  };
  const people = async (user: string) => (await as(user, "GET", "/api/people")).json as PeopleList;
  return { env, person, portal, as, signUp, people };
}

beforeEach(() =>
  vi.stubGlobal("fetch", async () => {
    throw new Error("unexpected network request");
  }),
);
afterEach(() => vi.unstubAllGlobals());

describe("who gets in", () => {
  it("is closed for everyone while the owners are not set", async () => {
    const { as, person } = setup({ OWNER_EMAILS: " , " });
    expect((await as(OWNER, "GET", "/api/people")).status).toBe(503);
    expect(person.names()).toEqual([]);
  });

  it("gives the household its shared portal, and a login that nobody invited nothing at all", async () => {
    const { as, people } = setup();
    expect((await people(OWNER)).people.map((p) => p.id)).toEqual(["me"]);
    expect((await people(WIFE)).people.map((p) => p.id)).toEqual(["me"]);
    expect((await people(WIFE)).signedIn).toEqual({ email: WIFE, owner: true });
    for (const [method, path] of [
      ["GET", "/api/people"],
      ["GET", "/api/status"],
      ["GET", "/api/together"],
      ["GET", "/api/export"],
      ["GET", "/api/invites"],
      ["GET", "/oauth/callback?code=x&state=me.aaaaaaaaaaaaaaaaaaaaaaaa"],
      ["POST", "/api/people"],
      ["POST", "/api/signup"],
      ["POST", "/api/account/delete"],
    ] as const) {
      const res = await as(OTHER, method, path, method === "POST" ? { ...FACTS, email: OTHER } : undefined);
      expect([path, res.status]).toEqual([path, 403]);
      expect((res.json as { kind: string }).kind).toBe("NotInvited");
    }
  });

  it("keeps the people of a list from before households in the household that runs the portal", async () => {
    const { portal, people, env } = setup();
    env.DEV_USER = OWNER;
    portal.object("portal");
    const db = portal.stateOf("portal")?.db;
    db?.exec("CREATE TABLE people(id TEXT PRIMARY KEY, pos INTEGER NOT NULL)");
    db?.exec("INSERT INTO people VALUES('me', 0)");
    // The person's own object is made as the earlier version made it.
    await env.PERSON.get(env.PERSON.idFromName("me")).fetch("https://person.internal/internal/init", {
      method: "POST",
      body: JSON.stringify({ id: "me", profile: { name: "Before" } }),
    });
    expect((await people(WIFE)).people.map((p) => p.name)).toEqual(["Before"]);
  });
});

describe("what a query for the portal's people can name", () => {
  it("never holds an invited person, so code that knows no households cannot show one", async () => {
    const { signUp, people, portal } = setup();
    await people(OWNER);
    await signUp(FRIEND);
    // Act: read the list the way a version without households does.
    const rows = portal.stateOf("portal")?.db?.prepare("SELECT * FROM people").all();
    // Assert
    expect(rows).toEqual([{ id: "me", pos: 0 }]);
  });
});

describe("signing up", () => {
  it("is offered to an invited address, and makes a portal for that person alone", async () => {
    const { as, people } = setup();
    await as(OWNER, "POST", "/api/invites", { email: " Friend@Example.com " });
    const before = await as(FRIEND, "GET", "/api/people");
    expect(before.status).toBe(403);
    expect(before.json).toMatchObject({ kind: "Invited", email: FRIEND });
    expect((await as(FRIEND, "POST", "/api/signup", { ...FACTS, email: FRIEND })).status).toBe(200);
    const mine = await people(FRIEND);
    expect(mine.people.map((p) => p.name)).toEqual(["Friend"]);
    expect(mine).toMatchObject({ canAdd: false, signedIn: { email: FRIEND, owner: false } });
    expect((await as(FRIEND, "GET", "/api/profile")).json).toMatchObject({ timeZone: "Asia/Kolkata" });
    expect((await as(FRIEND, "POST", "/api/people", { ...FACTS, name: "Second" })).status).toBe(400);
  });

  it("refuses facts that are not valid, and facts typed under another login", async () => {
    const { as, person } = setup();
    await as(OWNER, "POST", "/api/invites", { email: FRIEND });
    expect((await as(FRIEND, "POST", "/api/signup", { ...FACTS, email: FRIEND, heightCm: 9 })).status).toBe(
      400,
    );
    expect((await as(FRIEND, "POST", "/api/signup", { ...FACTS, email: OTHER })).status).toBe(403);
    expect((await as(FRIEND, "GET", "/api/people")).json).toMatchObject({ kind: "Invited" });
    expect(person.names()).toEqual([]);
  });

  it("reads nothing from a login without an invitation, and no body that is far too large", async () => {
    const { as } = setup();
    // The body is not JSON at all: it is refused for the login, before it is read.
    const none = await as(OTHER, "POST", "/api/signup", undefined);
    expect(none.json).toMatchObject({ kind: "NotInvited" });
    const huge = await as(
      OWNER,
      "POST",
      "/api/records/inbody",
      { text: "x" },
      { "content-length": "9000000" },
    );
    expect(huge.status).toBe(413);
    // A body that does not say how long it is, is counted while it comes in.
    const long = await as(OWNER, "POST", "/api/records/inbody", { text: "x".repeat(9_000_000) });
    expect([long.status, long.json]).toEqual([413, { error: "That is too large.", kind: "TooLarge" }]);
  });

  it("makes one first person for the requests of a new deployment that come together", async () => {
    const { as, people } = setup();
    const all = await Promise.all(
      ["/api/people", "/api/status", "/api/people"].map((x) => as(OWNER, "GET", x)),
    );
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect((await people(OWNER)).people.map((p) => [p.id, p.factsKnown])).toEqual([["me", false]]);
  });

  it("makes one person of two sign-ups at the same time, and leaves no second store", async () => {
    const { as, env, person, people } = setup();
    await as(OWNER, "POST", "/api/invites", { email: FRIEND });
    env.DEV_USER = FRIEND;
    const post = () => as(FRIEND, "POST", "/api/signup", { ...FACTS, email: FRIEND });
    await Promise.all([post(), post()]);
    expect((await people(FRIEND)).people).toHaveLength(1);
    const kept = person.names().filter((n) => (person.stateOf(n)?.tables() ?? []).includes("kv"));
    expect(kept).toHaveLength(1);
  });
});

describe("the wall between households", () => {
  it("shows neither side the other's people, whatever id or view is asked for", async () => {
    const { as, signUp, people } = setup();
    await people(OWNER);
    await as(OWNER, "PUT", "/api/profile", { name: "OwnerSecret" });
    await signUp(FRIEND, { name: "FriendSecret" });
    await signUp(OTHER, { name: "OtherSecret" });
    const friendId = (await people(FRIEND)).people[0]?.id as string;
    const names = ["OwnerSecret", "FriendSecret", "OtherSecret"];
    const ids: Record<string, string> = { [OWNER]: "me", [WIFE]: "me", [FRIEND]: friendId };
    const sees: Record<string, string> = {
      [OWNER]: "OwnerSecret",
      [WIFE]: "OwnerSecret",
      [FRIEND]: "FriendSecret",
    };
    for (const user of [OWNER, WIFE, FRIEND]) {
      for (const path of ["/api/people", "/api/together", "/api/export", "/api/profile", "/api/status"]) {
        const { text } = await as(user, "GET", path);
        expect(
          names.filter((n) => text.includes(n)),
          `${user} ${path}`,
        ).toEqual([sees[user]]);
      }
      // The id of a person of another household is answered as one that does not exist.
      for (const id of Object.values(ids).filter((x) => x !== ids[user])) {
        for (const [method, path, body] of [
          ["GET", "/api/export"],
          ["GET", "/api/today"],
          ["PUT", "/api/profile", { name: "Taken" }],
          ["POST", "/api/login"],
          ["POST", "/api/disconnect"],
          ["POST", "/api/sync"],
        ] as const) {
          const res = await as(user, method, path, body, { "x-dincharya-person": id });
          const none = await as(user, method, path, body, { "x-dincharya-person": "nobody" });
          expect([user, path, res.status]).toEqual([user, path, 404]);
          expect(res.text.replace(id, "nobody")).toBe(none.text);
        }
      }
    }
    expect((await people(FRIEND)).people.map((p) => p.name)).toEqual(["FriendSecret"]);
  });

  it("does not open a household to an address that is only written in a profile", async () => {
    const { as, signUp, people } = setup();
    await signUp(FRIEND);
    await as(FRIEND, "PUT", "/api/profile", { email: OWNER });
    expect((await people(OWNER)).people.map((p) => p.id)).toEqual(["me"]);
    await as(OWNER, "PUT", "/api/profile", { email: FRIEND });
    expect((await people(FRIEND)).people.map((p) => p.name)).toEqual(["Friend"]);
    expect((await as(OTHER, "GET", "/api/people")).status).toBe(403);
  });

  it("lets nobody finish a Google sign-in of another household", async () => {
    const { as, signUp } = setup();
    await signUp(FRIEND);
    const { url } = (await as(FRIEND, "POST", "/api/login")).json as { url: string };
    const state = new URL(url).searchParams.get("state");
    const res = await as(OWNER, "GET", `/oauth/callback?code=c&state=${state}`);
    expect(res.status).toBe(400);
  });

  it("lets only the people who run the portal see and change invitations", async () => {
    const { as, signUp } = setup();
    await signUp(FRIEND);
    expect((await as(FRIEND, "GET", "/api/invites")).status).toBe(403);
    expect((await as(FRIEND, "POST", "/api/invites", { email: OTHER })).status).toBe(403);
    expect((await as(FRIEND, "POST", "/api/invites/remove", { email: OTHER })).status).toBe(403);
    const list = (await as(WIFE, "GET", "/api/invites")).json as Invitation[];
    // Addresses and dates: nothing of what the person typed in.
    expect(list.map((x) => Object.keys(x).sort())).toEqual([["email", "invitedAt", "joinedAt"]]);
    expect((await as(OWNER, "POST", "/api/invites", { email: "no address" })).status).toBe(400);
    await as(OWNER, "POST", "/api/invites", { email: WIFE });
    expect((await as(OWNER, "GET", "/api/invites")).json).toHaveLength(1);
  });
});

describe("leaving", () => {
  /** Signs the friend in to Google, with every request to Google noted. */
  async function connected() {
    const t = setup();
    await t.signUp(FRIEND);
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: unknown) => {
      asked.push(String(input));
      return Response.json({
        access_token: "a",
        refresh_token: "r",
        expires_in: 3600,
        id_token: idToken("sub-friend"),
      });
    });
    const { url } = (await t.as(FRIEND, "POST", "/api/login")).json as { url: string };
    const back = await t.as(
      FRIEND,
      "GET",
      `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`,
    );
    expect(back.location).toContain("login=ok");
    const id = (await t.people(FRIEND)).people[0]?.id as string;
    return { ...t, asked, id };
  }

  it("deletes the store, the Google login and the sync of a person who deletes their account", async () => {
    const { as, asked, id, person, people } = await connected();
    expect(person.stateOf(id)?.alarm()).not.toBeNull();
    expect((await as(FRIEND, "POST", "/api/account/delete")).status).toBe(200);
    expect(asked.at(-1)).toBe("https://oauth2.googleapis.com/revoke");
    expect(person.stateOf(id)?.tables()).toEqual([]);
    expect(person.stateOf(id)?.alarm()).toBeNull();
    // A late alarm finds nobody and makes nothing.
    await person.object(id).alarm();
    expect(person.stateOf(id)?.tables()).toEqual([]);
    expect((await as(FRIEND, "GET", "/api/people")).json).toMatchObject({ kind: "NotInvited" });
    expect((await people(OWNER)).people.map((p) => p.id)).toEqual(["me"]);
  });

  it("deletes the data of a person whom the owners remove, also when Google does not answer", async () => {
    const { as, id, person } = await connected();
    vi.stubGlobal("fetch", async () => {
      throw new Error("offline");
    });
    expect((await as(OWNER, "POST", "/api/invites/remove", { email: FRIEND })).json).toEqual([]);
    expect(person.stateOf(id)?.tables()).toEqual([]);
    expect((await as(FRIEND, "GET", "/api/status")).status).toBe(403);
    // Invited again, they start with nothing.
    await as(OWNER, "POST", "/api/invites", { email: FRIEND });
    expect((await as(FRIEND, "GET", "/api/people")).json).toMatchObject({ kind: "Invited" });
  });

  it("keeps Google's permission when someone else here uses the same Google account", async () => {
    const { as, asked } = await connected();
    // Arrange: the owner signs in to the very same Google account.
    await as(OWNER, "GET", "/api/people");
    const { url } = (await as(OWNER, "POST", "/api/login")).json as { url: string };
    const back = await as(
      OWNER,
      "GET",
      `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`,
    );
    expect(back.location).toContain("login=ok");
    // Act
    await as(FRIEND, "POST", "/api/account/delete");
    // Assert: one permission stands for both, so taking it back would end the owner's login.
    expect(asked.some((u) => u.includes("/revoke"))).toBe(false);
  });

  it("deletes a person of its own household with their login, and keeps the first one", async () => {
    // Arrange: the owner adds a person, who signs in to a Google account of their own.
    const { as, asked, person, people } = await connected();
    const { id } = (await as(OWNER, "POST", "/api/people", { ...FACTS, name: "Maya" })).json as {
      id: string;
    };
    const hers = { "x-dincharya-person": id };
    const { url } = (await as(OWNER, "POST", "/api/login", undefined, hers)).json as { url: string };
    vi.stubGlobal("fetch", async (input: string) => {
      asked.push(String(input));
      return Response.json({
        access_token: "A",
        refresh_token: "R",
        expires_in: 3600,
        id_token: idToken("google-maya"),
      });
    });
    await as(OWNER, "GET", `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`);
    expect(person.stateOf(id)?.alarm()).not.toBeNull();

    // Act: the other person of the household does it.
    const gone = await as(WIFE, "DELETE", `/api/people/${id}`);

    // Assert
    expect(gone.json).toEqual({ removed: true });
    expect(asked.at(-1)).toBe("https://oauth2.googleapis.com/revoke");
    expect(person.stateOf(id)?.tables()).toEqual([]);
    expect(person.stateOf(id)?.alarm()).toBeNull();
    expect((await people(OWNER)).people.map((p) => p.id)).toEqual(["me"]);
    expect((await as(OWNER, "DELETE", "/api/people/me")).status).toBe(400);
    // An invited person can remove nobody: not themselves here, and not the people of another household.
    const own = (await people(FRIEND)).defaultId;
    expect((await as(FRIEND, "DELETE", "/api/people/me")).status).toBe(404);
    expect((await as(FRIEND, "DELETE", `/api/people/${own}`)).status).toBe(400);
  });

  it("deletes what an invited person had here also when they run the portal by now", async () => {
    const { as, env, id, person, people, portal } = await connected();
    env.OWNER_EMAILS = `${OWNER}, ${FRIEND}`;
    // A new deployment starts the object again, with the new list of owners.
    portal.evict();
    expect((await people(FRIEND)).people.map((p) => p.id)).toEqual(["me"]);
    expect((await as(OWNER, "POST", "/api/invites/remove", { email: FRIEND })).json).toEqual([]);
    expect(person.stateOf(id)?.tables()).toEqual([]);
  });

  it("does not bring a person back when a request arrives after the account was deleted", async () => {
    const { as, person, portal, id } = await connected();
    await as(FRIEND, "POST", "/api/account/delete");
    // The portal of that household, as a request that was under way still holds it.
    const registry = (
      portal.object("portal") as unknown as {
        registry: (h: string) => { create: (id: string, f: object) => Promise<unknown> };
      }
    ).registry(id);
    await expect(registry.create("new", FACTS)).rejects.toThrow("one person");
    expect(person.names()).not.toContain("new");
  });

  it("never deletes the household that runs the portal", async () => {
    const { as, people } = setup();
    await people(OWNER);
    expect((await as(WIFE, "POST", "/api/account/delete")).status).toBe(403);
    await as(OWNER, "POST", "/api/invites/remove", { email: WIFE });
    expect((await people(WIFE)).people.map((p) => p.id)).toEqual(["me"]);
  });

  it("does not delete for a tab that was opened under another login", async () => {
    const { as, signUp, people } = setup();
    const word = (await people(OWNER)).login as string;
    await signUp(FRIEND);
    const res = await as(FRIEND, "POST", "/api/account/delete", undefined, { "x-dincharya-login": word });
    expect(res.status).toBe(409);
    expect((await people(FRIEND)).people).toHaveLength(1);
  });
});

describe("an invitation that also opens the login", () => {
  /** A deployment with a policy for guests in Cloudflare, which says no while `closed` is true. */
  function withPolicy() {
    const t = setup(GUEST_POLICY);
    const at = { closed: false };
    const cf = fakePolicy([OWNER], () =>
      at.closed ? Response.json({ success: false }, { status: 403 }) : null,
    );
    vi.stubGlobal("fetch", cf.fetch);
    return { ...t, cf, at };
  }

  it("lets the address through, with those invited before the policy was there", async () => {
    // Arrange: one person was invited while there was no policy for guests.
    const { as, env, portal, people } = setup();
    await as(OWNER, "POST", "/api/invites", { email: OTHER });
    expect((await people(OWNER)).signedIn).toEqual({ email: OWNER, owner: true });
    const cf = fakePolicy([OWNER]);
    vi.stubGlobal("fetch", cf.fetch);
    Object.assign(env, GUEST_POLICY);
    portal.evict();

    // Act: the other owner invites; an owner's own address is no guest.
    const res = await as(WIFE, "POST", "/api/invites", { email: " Friend@Example.com" });
    await as(WIFE, "POST", "/api/invites", { email: WIFE });

    // Assert
    expect((res.json as Invitation[]).map((x) => x.email)).toEqual([OTHER, FRIEND]);
    expect(cf.emails()).toEqual([OWNER, OTHER, FRIEND]);
    expect((await people(OWNER)).signedIn).toEqual({ email: OWNER, owner: true, opensLogin: true });
  });

  it("invites nobody when Cloudflare says no", async () => {
    const { as, at } = withPolicy();
    at.closed = true;
    const res = await as(OWNER, "POST", "/api/invites", { email: FRIEND });
    expect([res.status, res.json]).toEqual([
      503,
      { error: "Cloudflare said no (HTTP 403). Nobody was invited.", kind: "DoorError" },
    ]);
    expect((await as(OWNER, "GET", "/api/invites")).json).toEqual([]);
    expect((await as(FRIEND, "GET", "/api/people")).json).toMatchObject({ kind: "NotInvited" });
  });

  it("takes the address out when the owners remove a person, and when a person leaves", async () => {
    const { as, signUp, people, portal, cf } = withPolicy();
    await signUp(FRIEND);
    await signUp(OTHER);
    expect((await people(FRIEND)).signedIn).toEqual({ email: FRIEND, owner: false });
    expect((await as(OWNER, "POST", "/api/invites/remove", { email: FRIEND })).status).toBe(200);
    expect(cf.emails()).toEqual([OWNER, OTHER]);
    expect((await as(OTHER, "POST", "/api/account/delete")).status).toBe(200);
    await portal.stateOf("portal")?.rest();
    expect(cf.emails()).toEqual([OWNER]);
  });

  it("never takes an owner's address out", async () => {
    const { as, cf } = withPolicy();
    expect((await as(WIFE, "POST", "/api/invites/remove", { email: OWNER })).status).toBe(200);
    expect(cf.emails()).toEqual([OWNER]);
  });

  it("deletes the account also when Cloudflare says no, and closes the login with the next change", async () => {
    // Arrange
    const { as, signUp, portal, cf, at } = withPolicy();
    await signUp(FRIEND);
    await signUp(OTHER);
    at.closed = true;

    // Act
    const removed = await as(OWNER, "POST", "/api/invites/remove", { email: FRIEND });
    const left = await as(OTHER, "POST", "/api/account/delete");
    await portal.stateOf("portal")?.rest();

    // Assert: both are gone here, and the owner is told what is left.
    expect([removed.status, (removed.json as { error: string }).error]).toEqual([
      503,
      "Cloudflare said no (HTTP 403). The account is removed. Cloudflare still lets the address through to the login, until the next invitation or removal.",
    ]);
    expect([left.status, left.json]).toEqual([200, { deleted: true }]);
    expect((await as(OWNER, "GET", "/api/invites")).json).toEqual([]);
    expect(cf.emails()).toEqual([OWNER, FRIEND, OTHER]);
    at.closed = false;
    await as(OWNER, "POST", "/api/invites", { email: "new@example.com" });
    expect(cf.emails()).toEqual([OWNER, "new@example.com"]);
  });

  it("takes an address out again when the answer to its invitation was lost", async () => {
    // Arrange: Cloudflare writes the policy, and the answer never comes.
    const { as, cf } = withPolicy();
    const real = cf.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const res = await real(url, init);
      if (init?.method === "PUT") throw new Error("lost");
      return res;
    });
    const res = await as(OWNER, "POST", "/api/invites", { email: FRIEND });
    expect(res.json).toMatchObject({ error: "Cloudflare did not answer. Nobody was invited." });
    expect(cf.emails()).toEqual([OWNER, FRIEND]);

    // Act
    vi.stubGlobal("fetch", real);
    await as(OWNER, "POST", "/api/invites", { email: OTHER });

    // Assert
    expect(cf.emails()).toEqual([OWNER, OTHER]);
  });

  it("agrees with Cloudflare after an invitation and a removal of the same person at once", async () => {
    // Arrange: both requests come from owners, so the user of the host is one of them.
    const { as, cf } = withPolicy();
    await as(OWNER, "POST", "/api/invites", { email: FRIEND });

    // Act
    await Promise.all([
      as(OWNER, "POST", "/api/invites", { email: FRIEND }),
      as(OWNER, "POST", "/api/invites/remove", { email: FRIEND }),
    ]);

    // Assert: whichever of the two was last, the list here and the policy say the same.
    const here = ((await as(OWNER, "GET", "/api/invites")).json as Invitation[]).map((x) => x.email);
    expect(cf.emails()).toEqual([OWNER, ...here]);
  });

  it("changes nothing for a login that may not invite", async () => {
    const { as, signUp, cf } = withPolicy();
    await signUp(FRIEND);
    for (const path of ["/api/invites", "/api/invites/remove"])
      expect((await as(FRIEND, "POST", path, { email: OTHER })).status).toBe(403);
    expect((await as(OTHER, "POST", "/api/invites", { email: OTHER })).status).toBe(403);
    expect(cf.emails()).toEqual([OWNER, FRIEND]);
  });
});
