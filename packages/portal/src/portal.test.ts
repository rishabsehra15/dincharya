import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Store } from "@dincharya/store";
import { describe, expect, it } from "vitest";
import { accountOf, setAccount } from "./account.ts";
import { LocalRegistry } from "./local.ts";
import { type PersonContext, type PersonSummary, TAKEN_ACCOUNTS_HEADER } from "./person.ts";
import {
  createPortal,
  LOGIN_HEADER,
  loginWord,
  newPersonId,
  type PeopleList,
  type PersonHandle,
  type Registry,
  slug,
} from "./portal.ts";
import { idToken, memoryStore, memoryTokens, OAUTH } from "./testing.ts";

const ORIGINS = ["http://127.0.0.1:8484"];
const MAYA = { name: "Maya", birthDate: "1996-01-02", sex: "female" as const, heightCm: 160 };

function setup(
  opts: { summaryTtlMs?: number; clock?: () => number } = {},
  /** What Google's token endpoint answers; with none a sign-in cannot be finished. */
  post?: PersonContext["post"],
  clock?: () => number,
) {
  const stores = new Map<string, Store>();
  const tokens = new Map<string, ReturnType<typeof memoryTokens>>();
  const registry = new LocalRegistry({
    defaultId: "me",
    ids: [],
    open: (id) => {
      const store = stores.get(id) ?? memoryStore();
      stores.set(id, store);
      const kept = tokens.get(id) ?? memoryTokens();
      tokens.set(id, kept);
      return {
        id,
        store,
        tokens: kept,
        oauth: OAUTH,
        basePath: "",
        ...(post ? { post } : {}),
        ...(clock ? { clock } : {}),
      };
    },
  });
  const app = createPortal(registry, {
    origins: ORIGINS,
    user: (req) => req.headers.get("x-test-user"),
    ...opts,
  });
  const call = (
    method: string,
    path: string,
    person?: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(path, {
      method,
      headers: {
        host: "127.0.0.1:8484",
        "x-dincharya-request": "1",
        "content-type": "application/json",
        ...(person ? { "x-dincharya-person": person } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const people = async (headers: Record<string, string> = {}) =>
    (await (await call("GET", "/api/people", undefined, undefined, headers)).json()) as PeopleList;
  return { registry, stores, tokens, app, call, people };
}

describe("ids", () => {
  it("makes a file-safe id from a name", () => {
    expect(slug("Maya")).toBe("maya");
    expect(slug("  Maya S. ")).toBe("maya-s");
    expect(slug("A very long name that goes on and on")).toBe("a-very-long-name-that-go");
    expect(slug("!!!")).toBe("");
  });

  it("gives a new person an id of their own", () => {
    expect(newPersonId("Maya", ["me"])).toBe("maya");
    expect(newPersonId("Maya", ["me", "maya"])).toBe("maya-2");
    expect(newPersonId("Maya", ["maya", "maya-2"])).toBe("maya-3");
    expect(newPersonId("###", ["me"])).toBe("person");
  });
});

describe("portal", () => {
  it("starts with the default person and adds another with their own facts", async () => {
    const { call, people, registry } = setup();
    expect(await people()).toEqual({
      people: [
        {
          id: "me",
          name: "Me",
          factsKnown: false,
          connected: false,
          tone: "p1",
          account: null,
          loginEndsAt: null,
          syncedAt: null,
        },
      ],
      defaultId: "me",
      you: null,
      login: null,
      canAdd: true,
      signedIn: null,
    });

    const made = await call("POST", "/api/people", undefined, { ...MAYA, email: "S@Example.com" });

    expect(await made.json()).toEqual({ id: "maya" });
    expect(registry.person("maya")?.profile()).toMatchObject({
      name: "Maya",
      sex: "female",
      heightCm: 160,
      birthDate: "1996-01-02",
      email: "s@example.com",
    });
    // The default person's facts are untouched.
    expect(registry.person("me")?.profile().sex).toBe("male");
    // A second person of the same name gets her own id.
    expect(await (await call("POST", "/api/people", undefined, MAYA)).json()).toEqual({ id: "maya-2" });
    expect((await people()).people.map((p) => [p.id, p.tone])).toEqual([
      ["me", "p1"],
      ["maya", "p2"],
      ["maya-2", "p3"],
    ]);
  });

  it("refuses a person under 18 and a fifth person", async () => {
    const { call, people } = setup();
    const child = `${new Date().getUTCFullYear() - 17}-01-01`;
    for (const birthDate of [child, "2099-01-01"]) {
      const young = await call("POST", "/api/people", undefined, { ...MAYA, birthDate });
      expect(young.status).toBe(400);
      expect(((await young.json()) as { error: string }).error).toContain("for adults");
    }
    for (let i = 0; i < 3; i++) await call("POST", "/api/people", undefined, { ...MAYA, name: `P${i}` });
    // Four people is the limit, so that everyone keeps a colour of their own.
    expect((await people()).people.map((x) => x.tone)).toEqual(["p1", "p2", "p3", "p4"]);
    const fifth = await call("POST", "/api/people", undefined, MAYA);
    expect(fifth.status).toBe(400);
    expect(await fifth.json()).toMatchObject({
      kind: "PeopleError",
      error: "Dincharya holds at most 4 people.",
    });
  });

  it("hands each request to the person it names, and to the default person when it names none", async () => {
    const { call } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    const status = async (person?: string) =>
      (await (await call("GET", "/api/status", person)).json()) as {
        person: string;
        profile: { name: string };
      };
    expect(await status()).toMatchObject({ person: "me", profile: { name: "Me" } });
    expect(await status("maya")).toMatchObject({ person: "maya", profile: { name: "Maya" } });
    for (const id of ["nobody", "../me", "ME"]) {
      const unknown = await call("GET", "/api/status", id);
      expect(unknown.status).toBe(404);
      expect(await unknown.json()).toMatchObject({ kind: "UnknownPerson" });
    }
  });

  it("opens on the signed-in user's own page when a person has their address", async () => {
    const { call, people } = setup();
    await call("POST", "/api/people", undefined, { ...MAYA, email: "maya@example.com" });
    await call("PUT", "/api/profile", undefined, { email: "alex@example.com" });

    expect((await people({ "x-test-user": "Maya@Example.com" })).you).toBe("maya");
    expect((await people({ "x-test-user": "alex@example.com" })).you).toBe("me");
    // A user nobody has the address of, and a host with no login, get the default person.
    expect((await people({ "x-test-user": "guest@example.com" })).you).toBeNull();
    expect((await people()).you).toBeNull();
  });

  it("shows everyone together, each under their own name and colour", async () => {
    const { call } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    const v = (await (await call("GET", "/api/together")).json()) as {
      people: Array<{ id: string; name: string; tone: string; today: { needH: number } }>;
      charts: Array<{ id: string; series: Array<{ name: string }> }>;
    };
    expect(v.people.map((p) => [p.id, p.name, p.tone])).toEqual([
      ["me", "Me", "p1"],
      ["maya", "Maya", "p2"],
    ]);
    expect(v.charts.map((c) => c.id)).toEqual(["score", "asleep", "steps", "heart"]);
    expect(v.charts[0]?.series.map((s) => s.name)).toEqual(["Me", "Maya"]);
    expect((await call("GET", "/api/together?date=nonsense")).status).toBe(400);
  });

  it("keeps one person's records out of the other's", async () => {
    const { call } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    const m = { date: "2026-11-30", site: "waist-mid", cm: 70 };
    expect((await call("POST", "/api/records/measurement", "maya", m)).status).toBe(200);
    const count = async (person?: string) =>
      ((await (await call("GET", "/api/record", person)).json()) as { measurements: unknown[] }).measurements
        .length;
    expect(await count("maya")).toBe(1);
    expect(await count()).toBe(0);
    // Her profile change is hers alone.
    await call("PUT", "/api/profile", "maya", { stepGoal: 7000 });
    const goal = async (person?: string) =>
      ((await (await call("GET", "/api/profile", person)).json()) as { stepGoal: number }).stepGoal;
    expect(await goal("maya")).toBe(7000);
    expect(await goal()).toBe(8000);
  });

  it("rejects a person without the facts the calculations need", async () => {
    const { call, people } = setup();
    for (const bad of [
      { ...MAYA, name: " " },
      { ...MAYA, sex: "other" },
      { ...MAYA, heightCm: 20 },
      { ...MAYA, birthDate: "02/01/1996" },
      { name: "Maya" },
    ])
      expect((await call("POST", "/api/people", undefined, bad)).status).toBe(400);
    expect((await people()).people).toHaveLength(1);
  });

  it("does not add a person whose date of birth is not in the calendar", async () => {
    const { call, people } = setup();
    for (const birthDate of ["1996-02-31", "1996-13-01", "1996-00-10"])
      expect((await call("POST", "/api/people", undefined, { ...MAYA, birthDate })).status, birthDate).toBe(
        400,
      );
    expect((await people()).people).toHaveLength(1);
    expect((await call("GET", "/api/together?date=2026-13-40")).status).toBe(400);
  });

  it("refuses foreign hosts, cross-site writes and writes without the request header", async () => {
    const { app, call } = setup();
    const raw = (path: string, init: RequestInit) => app.request(path, init);
    expect((await raw("/api/status", { headers: { host: "evil.example" } })).status).toBe(403);
    expect((await raw("/api/people", { headers: { host: "evil.example" } })).status).toBe(403);
    expect((await raw("/api/sync", { method: "POST", headers: { host: "127.0.0.1:8484" } })).status).toBe(
      403,
    );
    expect((await raw("/api/people", { method: "POST", headers: { host: "127.0.0.1:8484" } })).status).toBe(
      403,
    );
    expect(
      (await call("POST", "/api/sync", undefined, undefined, { "sec-fetch-site": "cross-site" })).status,
    ).toBe(403);
    expect(
      (await call("POST", "/api/sync", undefined, undefined, { origin: "https://evil.example" })).status,
    ).toBe(403);
    const ok = await call("GET", "/api/status");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("gives each person the word of their sign-in, the one their status has, new at each sign-in", async () => {
    // Arrange: summaries may be reused for 30 seconds, as in the cloud. Nobody has signed in.
    let sub = "sub-1";
    const { call, app, people } = setup({ summaryTtlMs: 30_000, clock: () => 1_000_000 }, async () => ({
      access_token: "A",
      refresh_token: "R",
      expires_in: 3600,
      id_token: idToken(sub),
    }));
    await call("POST", "/api/people", undefined, MAYA);
    expect((await people()).people.map((p) => [p.id, p.account])).toEqual([
      ["me", null],
      ["maya", null],
    ]);
    const signIn = async (person: string) => {
      const { url } = (await (await call("POST", "/api/login", person)).json()) as { url: string };
      const state = new URL(url).searchParams.get("state");
      return app.request(`/oauth/callback?code=c&state=${state}`, { headers: { host: "127.0.0.1:8484" } });
    };
    const word = async (person: string) =>
      ((await (await call("GET", "/api/status", person)).json()) as { login: { account: string | null } })
        .login.account;

    // Act: Maya signs in.
    expect((await signIn("maya")).headers.get("location")).toBe("/settings?person=maya&login=ok");

    // Assert: her word is in the list at once, and it is the word of her own status.
    const first = (await people()).people;
    expect(first[0]?.account).toBeNull();
    expect(first[1]?.account).toMatch(/^[A-Za-z0-9_-]{12,}$/);
    expect(first[1]?.account).toBe(await word("maya"));
    // A second look changes nothing; a new sign-in gives a new word, and never the account itself.
    expect((await people()).people).toEqual(first);
    sub = "sub-2";
    await signIn("maya");
    const second = (await people()).people;
    expect(second[1]?.account).not.toBe(first[1]?.account);
    expect(second[1]?.account).toBe(await word("maya"));
    expect(JSON.stringify(second)).not.toContain("sub-");
  });

  it("sends a Google login back to the person who started it", async () => {
    const { call, app } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    const { url } = (await (await call("POST", "/api/login", "maya")).json()) as { url: string };
    const q = new URL(url).searchParams;
    // The account chooser is always asked for, so the right Google account is picked on purpose.
    expect(q.get("prompt")).toBe("consent select_account");
    expect(q.get("state")).toMatch(/^maya\./);
    const back = await app.request(`/oauth/callback?error=access_denied&state=${q.get("state")}`, {
      headers: { host: "127.0.0.1:8484" },
    });
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe("/settings?person=maya&login=access_denied");
    // A callback nobody started, or one that names a person the portal does not have, goes to the
    // default person, which refuses it.
    for (const state of ["unknown", "nobody.abcdefghijklmnopqrstuvwxyz"]) {
      const stray = await app.request(`/oauth/callback?code=x&state=${state}`, {
        headers: { host: "127.0.0.1:8484" },
      });
      expect(stray.status).toBe(400);
    }
    // Another person cannot finish her login: the state is checked by the person it names.
    const stolen = await app.request(`/oauth/callback?code=x&state=me.${"a".repeat(32)}`, {
      headers: { host: "127.0.0.1:8484" },
    });
    expect(stolen.status).toBe(400);
  });

  it("says when two people are linked to the same Google account", async () => {
    const { call, stores } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    const login = async (person?: string, headers: Record<string, string> = {}) =>
      (
        (await (await call("GET", "/api/status", person, undefined, headers)).json()) as {
          login: { sameAccountAs: string | null };
        }
      ).login;
    expect((await login("maya")).sameAccountAs).toBeNull();
    // Both sign in with the Google account "sub-1". The user ids in their record names say
    // nothing here: only Google's id of the account counts.
    const signedIn = (id: string, sub: string | null, recordId: string) => {
      const store = stores.get(id);
      if (store) setAccount(store, { sub, gen: `${id}-${sub}`, recordId });
    };
    signedIn("me", "sub-1", "111");
    signedIn("maya", "sub-1", "999");
    expect((await login("maya")).sameAccountAs).toBe("Me");
    expect((await login()).sameAccountAs).toBe("Maya");
    signedIn("maya", "sub-2", "111");
    expect((await login("maya")).sameAccountAs).toBeNull();
    // Two histories from before sign-ins named their account are not taken for the same one.
    signedIn("me", null, "111");
    signedIn("maya", null, "111");
    expect((await login("maya")).sameAccountAs).toBeNull();
    // Only the portal can say it: the same header from a browser is dropped.
    expect((await login("maya", { "x-dincharya-same-account": "Someone" })).sameAccountAs).toBeNull();
  });
});

describe("the login a tab was opened under", () => {
  const CHANGED = {
    error: "Another person is signed in now. The page is loading again.",
    kind: "SignedInChanged",
  };
  const A = "a@example.com";
  const B = "b@example.com";
  /** The word of a login, worked out here on its own: 16 hex characters of a SHA-256. */
  const wordOf = (email: string) =>
    createHash("sha256").update(`login\n${email.toLowerCase()}`).digest("hex").slice(0, 16);
  /** A portal with one person, whose address is no user's: A and B are linked to nobody. */
  function portal() {
    const s = setup();
    /** A request of the signed-in `user` from a tab that holds the word `login` (undefined: sends none). */
    const as = (
      user: string | null,
      login: string | undefined,
      method: string,
      path: string,
      person?: string,
      body?: unknown,
    ) =>
      s.call(method, path, person, body, {
        ...(user ? { "x-test-user": user } : {}),
        ...(login === undefined ? {} : { [LOGIN_HEADER]: login }),
      });
    const goal = () => s.registry.person("me")?.profile().stepGoal;
    return { ...s, as, goal };
  }

  it("gives every user a word of their own, also two users who are no person of the portal", async () => {
    // Arrange and act
    const t = portal();
    const first = await t.people({ "x-test-user": A });
    const second = await t.people({ "x-test-user": B });

    // Assert: both are nobody among the people, and each has another word, made from the address.
    expect([first.you, second.you]).toEqual([null, null]);
    expect(first.login).toBe(wordOf(A));
    expect(second.login).toBe(wordOf(B));
    expect(await loginWord(A)).toBe(wordOf(A));
    expect(first.login).toMatch(/^[0-9a-f]{16}$/);
    expect(first.login).not.toBe(second.login);
    // The address is never in the answer.
    expect(JSON.stringify([first, second])).not.toMatch(/example\.com/);
    // The same address in other letters, or with space around it, is the same login.
    expect((await t.people({ "x-test-user": "  A@Example.COM " })).login).toBe(first.login);
    // A host that knows no user has no word.
    expect((await t.people()).login).toBeNull();
    expect(await loginWord(null)).toBeNull();
    // The word is made from the address in lower case, whoever asks for it.
    expect(await loginWord(" A@Example.COM ")).toBe(wordOf(A));
  });

  it("refuses a tab that holds the word of another login, forwards nothing, and nothing is written", async () => {
    // Arrange: the tab was opened under A's login; now B is signed in.
    const t = portal();
    const tab = wordOf(A);
    const before = t.goal();

    // Act
    const answers = [
      await t.as(B, tab, "GET", "/api/status"),
      await t.as(B, tab, "PUT", "/api/profile", "me", { stepGoal: 12_345 }),
      await t.as(B, tab, "GET", "/api/people"),
      await t.as(B, tab, "POST", "/api/people", undefined, MAYA),
      await t.as(B, tab, "GET", "/api/together"),
    ];

    // Assert: refused with the reason, with the headers every answer of the portal has, and
    // nothing was written: no profile field, no new person.
    for (const res of answers) {
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual(CHANGED);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    expect(t.goal()).toBe(before);
    expect((await t.people()).people.map((p) => p.id)).toEqual(["me"]);
  });

  it("lets through the word of the login that is signed in, and a request that sends none", async () => {
    const t = portal();
    expect((await t.as(B, wordOf(B), "GET", "/api/status")).status).toBe(200);
    expect((await t.as(B, wordOf(B), "PUT", "/api/profile", "me", { stepGoal: 9_000 })).status).toBe(200);
    expect(t.goal()).toBe(9_000);
    expect((await t.as(B, wordOf(B), "GET", "/api/people")).status).toBe(200);
    expect((await t.as("B@EXAMPLE.com", wordOf(B), "GET", "/api/status")).status).toBe(200);
    expect((await t.as(B, undefined, "GET", "/api/status")).status).toBe(200);
    expect((await t.as(B, undefined, "PUT", "/api/profile", "me", { stepGoal: 7_000 })).status).toBe(200);
    expect(t.goal()).toBe(7_000);
  });

  it("takes an empty word only when there is no user", async () => {
    const t = portal();
    // No user at all, as on the Mac: no login is right, and any word is wrong.
    expect((await t.as(null, "", "GET", "/api/status")).status).toBe(200);
    expect((await t.as(null, wordOf(A), "GET", "/api/status")).status).toBe(409);
    // A user: no login is wrong, whether or not the user is a person of the portal.
    expect((await t.as(B, "", "GET", "/api/status")).status).toBe(409);
    await t.call("PUT", "/api/profile", "me", { email: A });
    expect((await t.people({ "x-test-user": A })).you).toBe("me");
    expect((await t.as(A, "", "GET", "/api/status")).status).toBe(409);
    expect((await t.as(A, wordOf(A), "GET", "/api/status")).status).toBe(200);
  });
});

describe("one Google account for one person", () => {
  /** A portal with two people, and a Google whose next token answer is for the account `next.sub`. */
  async function two() {
    const next = { sub: "X" };
    /** Token exchanges that wait for the test, when `hold` is on. */
    const waiting: Array<() => void> = [];
    const world = { hold: false };
    const s = setup({ summaryTtlMs: 30_000, clock: () => 1_000_000 }, async () => {
      const sub = next.sub;
      if (world.hold) await new Promise<void>((resolve) => waiting.push(resolve));
      return {
        access_token: `A-${sub}`,
        refresh_token: `R-${sub}`,
        expires_in: 3600,
        id_token: idToken(sub),
      };
    });
    await s.call("POST", "/api/people", undefined, MAYA);
    const start = async (person: string) => {
      const { url } = (await (await s.call("POST", "/api/login", person)).json()) as { url: string };
      return new URL(url).searchParams.get("state") ?? "";
    };
    const back = (state: string, headers: Record<string, string> = {}) =>
      s.app.request(`/oauth/callback?code=c&state=${state}`, {
        headers: { host: "127.0.0.1:8484", ...headers },
      });
    const signIn = async (person: string, sub: string, headers: Record<string, string> = {}) => {
      const state = await start(person);
      next.sub = sub;
      return back(state, headers);
    };
    /** What a sign-in may change for a person: the account, the credentials, the history, the pending attempt. */
    const of = (person: string) => {
      const store = s.stores.get(person) as Store;
      return {
        account: accountOf(store),
        token: structuredClone(s.tokens.get(person)?.token ?? null),
        weights: store.samples("weight"),
        cursors: store.allSyncState(),
        pending: store.get("pendingLogin"),
      };
    };
    return { ...s, next, world, waiting, start, back, signIn, of };
  }
  const where = (res: Response) => res.headers.get("location");

  it("refuses a sign-in that comes back with the account of another person, and changes nothing", async () => {
    // Arrange: Me is linked to account X. Maya is linked to account Y and has a history.
    const t = await two();
    expect(where(await t.signIn("me", "X"))).toBe("/settings?person=me&login=ok");
    expect(where(await t.signIn("maya", "Y"))).toBe("/settings?person=maya&login=ok");
    const hers = t.stores.get("maya") as Store;
    hers.putSamples("weight", [{ t: 1_795_000_000, off: 0, v: 61, src: "FITBIT" }]);
    hers.setSynced("weight", 1_795_000_000, 1_795_000_000);
    const before = { me: t.of("me"), maya: t.of("maya") };

    // Act: a sign-in for Maya comes back with account X.
    const back = await t.signIn("maya", "X");

    // Assert: she is sent to Settings with the reason. Her account, credentials and history are
    // as before, the attempt is over, and Me is untouched.
    expect(back.status).toBe(302);
    expect(where(back)).toBe("/settings?person=maya&login=account_in_use");
    expect(t.of("maya")).toEqual(before.maya);
    expect(t.of("maya").pending).toBeNull();
    expect(t.of("me")).toEqual(before.me);
    expect((await t.people()).people.map((p) => p.connected)).toEqual([true, true]);
    // The refusal names no account.
    expect(`${where(back)} ${await back.text()}`).not.toMatch(/X|Y/);
  });

  it("takes another account for that person, and the same account again for the person who has it", async () => {
    // Arrange
    const t = await two();
    await t.signIn("me", "X");
    await t.signIn("maya", "X");
    expect(t.of("maya").account.sub).toBeNull();

    // Act and assert: Maya with an account of her own.
    expect(where(await t.signIn("maya", "Y"))).toBe("/settings?person=maya&login=ok");
    expect(t.of("maya").account.sub).toBe("Y");
    // Me again with X: it is Me's own, and the sign-in is a new one.
    const first = t.of("me").account.gen;
    expect(where(await t.signIn("me", "X"))).toBe("/settings?person=me&login=ok");
    expect(t.of("me").account).toMatchObject({ sub: "X" });
    expect(t.of("me").account.gen).not.toBe(first);
    // And each still not with the other's.
    expect(where(await t.signIn("me", "Y"))).toBe("/settings?person=me&login=account_in_use");
    expect(t.of("me").account.sub).toBe("X");
  });

  it("frees an account when its person is disconnected from Google", async () => {
    // Arrange: Me holds account X, so Maya's sign-in with X is refused.
    const t = await two();
    await t.signIn("me", "X");
    expect(where(await t.signIn("maya", "X"))).toBe("/settings?person=maya&login=account_in_use");

    // Act: Me is disconnected.
    const res = await t.call("POST", "/api/disconnect", "me");

    // Assert: the list shows it at once, and the account is free for Maya.
    expect(await res.json()).toEqual({ disconnected: true });
    expect((await t.people()).people.map((p) => [p.id, p.connected, p.account])).toEqual([
      ["me", false, null],
      ["maya", false, null],
    ]);
    expect(t.of("me")).toMatchObject({ account: { sub: null, recordId: null }, token: null });
    expect(where(await t.signIn("maya", "X"))).toBe("/settings?person=maya&login=ok");
    // Now it is hers: Me cannot take it back while she holds it.
    expect(where(await t.signIn("me", "X"))).toBe("/settings?person=me&login=account_in_use");
    // It is a write like any other: without the header of the portal's own script it is refused.
    const bare = await t.app.request("/api/disconnect", {
      method: "POST",
      headers: { host: "127.0.0.1:8484", "x-dincharya-person": "maya" },
    });
    expect(bare.status).toBe(403);
    expect(t.of("maya").account.sub).toBe("X");
  });

  it("does not let the browser say which accounts are taken", async () => {
    // Arrange: Me has account X.
    const t = await two();
    await t.signIn("me", "X");

    // Act: Maya's redirect comes back with X, and with the portal's own header saying that no
    // account is taken, as a browser could send it.
    const forged = await t.signIn("maya", "X", { [TAKEN_ACCOUNTS_HEADER]: encodeURIComponent("[]") });

    // Assert: the header from outside counts for nothing.
    expect(where(forged)).toBe("/settings?person=maya&login=account_in_use");
    expect(t.of("maya").token).toBeNull();
    // On any other request the header is dropped too: nothing breaks, nothing changes.
    const status = await t.call("GET", "/api/status", "maya", undefined, { [TAKEN_ACCOUNTS_HEADER]: "x" });
    expect(status.status).toBe(200);
  });

  it("knows of a sign-in that has only just been made, though the list of people is reused for a while", async () => {
    // Arrange: the list is read, so everyone's summary is in the 30-second cache with no account.
    const t = await two();
    await t.people();

    // Act: Me signs in with X, and at once Maya's sign-in comes back with X.
    await t.signIn("me", "X");
    const second = await t.signIn("maya", "X");

    // Assert
    expect(where(second)).toBe("/settings?person=maya&login=account_in_use");
  });

  it("shows a sign-in in the list of people at once, also when the list was read while it was under way", async () => {
    // Arrange: Maya starts a sign-in; before Google's redirect comes back the list is read,
    // which keeps her summary for 30 seconds.
    const t = await two();
    const state = await t.start("maya");
    expect((await t.people()).people[1]).toMatchObject({ connected: false, account: null });
    t.next.sub = "Y";

    // Act
    await t.back(state);

    // Assert
    const hers = (await t.people()).people[1];
    expect(hers?.connected).toBe(true);
    expect(hers?.account).toBe(t.of("maya").account.gen);
  });

  it("links one account to one person only when two sign-ins with it come back at the same time", async () => {
    // Arrange: both people have a sign-in under way; Google answers neither yet.
    const t = await two();
    const [mine, hers] = [await t.start("me"), await t.start("maya")];
    t.world.hold = true;
    t.next.sub = "X";

    // Act: both redirects come back together, then Google answers.
    const both = [t.back(mine), t.back(hers)];
    for (let i = 0; i < 2; i++) {
      for (let waited = 0; t.waiting.length === 0 && waited < 50; waited++)
        await new Promise((resolve) => setTimeout(resolve, 1));
      t.waiting.shift()?.();
    }
    const [first, second] = await Promise.all(both);

    // Assert: the first is linked; the second finds the account taken.
    expect([first, second].map((res) => res && where(res))).toEqual([
      "/settings?person=me&login=ok",
      "/settings?person=maya&login=account_in_use",
    ]);
    expect([t.of("me").account.sub, t.of("maya").account.sub]).toEqual(["X", null]);
  });

  it("still warns about two people who shared an account before this rule", async () => {
    // Arrange: two stores that hold the same account from before.
    const t = await two();
    for (const id of ["me", "maya"])
      setAccount(t.stores.get(id) as Store, { sub: "X", gen: `old-${id}`, recordId: null });
    const same = async (person: string) =>
      (
        (await (await t.call("GET", "/api/status", person)).json()) as {
          login: { sameAccountAs: string | null };
        }
      ).login.sameAccountAs;

    // Assert: the warning is there, and neither may sign in with that account while the other
    // holds it; one of them takes an account of their own, and the other is free again.
    expect([await same("me"), await same("maya")]).toEqual(["Maya", "Me"]);
    expect(where(await t.signIn("me", "X"))).toBe("/settings?person=me&login=account_in_use");
    expect(where(await t.signIn("maya", "Y"))).toBe("/settings?person=maya&login=ok");
    expect(where(await t.signIn("me", "X"))).toBe("/settings?person=me&login=ok");
    expect([await same("me"), await same("maya")]).toEqual([null, null]);
  });
});

describe("a new installation", () => {
  it("says that the first person's facts are only assumed, until they are given", async () => {
    // Arrange
    const { call, people } = setup();
    const known = async () => (await people()).people.map((p) => [p.id, p.factsKnown]);
    expect(await known()).toEqual([["me", false]]);

    // Act and assert: a name is not enough; the three facts are.
    await call("PUT", "/api/profile", "me", { name: "Alex", birthDate: "1990-04-05", heightCm: 181 });
    expect(await known()).toEqual([["me", false]]);
    await call("PUT", "/api/profile", "me", { sex: "male", timeZone: "America/New_York" });
    expect(await known()).toEqual([["me", true]]);
    // A person who is added comes with their facts and the zone of the browser they were typed in.
    await call("POST", "/api/people", undefined, { ...MAYA, timeZone: "America/New_York" });
    expect(await known()).toEqual([
      ["me", true],
      ["maya", true],
    ]);
    const hers = (await (await call("GET", "/api/profile", "maya")).json()) as { timeZone: string };
    expect(hers.timeZone).toBe("America/New_York");
  });
});

describe("Together in two time zones", () => {
  it("compares everyone on the day that has come for all of them", async () => {
    // Arrange: 20:00 UTC on 10 December is 07:00 on the 11th in Auckland.
    const at = Date.parse("2026-12-10T20:00:00Z");
    const { call } = setup({}, undefined, () => at);
    await call("PUT", "/api/profile", "me", { timeZone: "Europe/London" });
    await call("POST", "/api/people", undefined, { ...MAYA, timeZone: "Pacific/Auckland" });

    // Act
    const seen = await Promise.all(
      ["me", "maya"].map(async (id) => (await (await call("GET", "/api/status", id)).json()) as object),
    );
    const v = (await (await call("GET", "/api/together")).json()) as {
      date: string;
      people: Array<{ today: { date?: string }; strip?: unknown }>;
    };

    // Assert: each has a day of their own, and the page has one.
    expect(seen).toMatchObject([{ profile: { today: "2026-12-10" } }, { profile: { today: "2026-12-11" } }]);
    expect(v.date).toBe("2026-12-10");
    const same = (await (await call("GET", "/api/together?date=2026-12-10")).json()) as object;
    expect(v).toEqual(same);
  });
});

describe("removing a person of a household", () => {
  it("deletes their login and data and takes them off the list; the first person stays", async () => {
    // Arrange
    const { call, people, registry, tokens } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    tokens.get("maya")?.write({ access_token: "A", refresh_token: "R", expires_at: 9e9 });
    const store = registry.person("maya")?.store as Store;

    // Act
    const gone = await call("DELETE", "/api/people/maya");

    // Assert
    expect(await gone.json()).toEqual({ removed: true });
    expect((await people()).people.map((p) => p.id)).toEqual(["me"]);
    expect(tokens.get("maya")?.read()).toBeNull();
    expect(() => store.get("profile")).toThrow();
    expect((await call("GET", "/api/status", "maya")).status).toBe(404);
    // Someone who is not there, and the first person.
    expect((await call("DELETE", "/api/people/maya")).status).toBe(404);
    const first = await call("DELETE", "/api/people/me");
    expect([first.status, ((await first.json()) as { error: string }).error]).toEqual([
      400,
      "The first person cannot be removed.",
    ]);
    // Removing nobody changes nothing.
    await registry.remove("nobody");
    expect((await people()).people).toHaveLength(1);
  });
});

describe("summaries", () => {
  /** A registry that counts how often each person is asked for a summary. */
  function counting() {
    const asked: Record<string, number> = {};
    const facts: Record<string, PersonSummary> = {
      me: {
        name: "Me",
        factsKnown: true,
        connected: true,
        sub: "1",
        account: "word-1",
        loginEndsAt: null,
        syncedAt: null,
        email: "",
      },
      her: {
        name: "Her",
        factsKnown: true,
        connected: false,
        sub: "2",
        account: null,
        loginEndsAt: null,
        syncedAt: null,
        email: "",
      },
    };
    const handle = (id: string): PersonHandle => ({
      id,
      fetch: async (req) =>
        Response.json({
          same: req.headers.get("x-dincharya-same-account"),
          taken: req.headers.get(TAKEN_ACCOUNTS_HEADER),
          login: req.headers.get(LOGIN_HEADER),
        }),
      summary: async () => {
        asked[id] = (asked[id] ?? 0) + 1;
        // A copy, as an answer from another place is: a later change does not reach an old answer.
        return { ...(facts[id] as PersonSummary) };
      },
      togetherPart: async () => {
        throw new Error("not used");
      },
    });
    const registry: Registry = {
      defaultId: async () => "me",
      ids: async () => Object.keys(facts),
      get: async (id) => (facts[id] ? handle(id) : null),
      create: async () => {
        throw new Error("not used");
      },
      remove: async () => {
        throw new Error("not used");
      },
    };
    return { registry, asked, facts };
  }
  const headers = { host: "127.0.0.1:8484", "x-dincharya-request": "1" };

  it("asks a person again only after the time allowed, or after a write to that person", async () => {
    // Arrange: summaries may be reused for 30 seconds.
    const { registry, asked, facts } = counting();
    let t = 1_000_000;
    const app = createPortal(registry, { origins: ORIGINS, summaryTtlMs: 30_000, clock: () => t });
    const names = async () =>
      ((await (await app.request("/api/people", { headers })).json()) as PeopleList).people.map(
        (p) => p.name,
      );

    // Act and assert: two lists in a row ask each person once.
    await names();
    await names();
    expect(asked).toEqual({ me: 1, her: 1 });
    // A write to one person asks that person again, at once.
    (facts.her as PersonSummary).name = "Maya";
    await app.request("/api/profile", {
      method: "PUT",
      headers: { ...headers, "x-dincharya-person": "her" },
    });
    expect(await names()).toEqual(["Me", "Maya"]);
    expect(asked).toEqual({ me: 1, her: 2 });
    // After the time allowed, everyone is asked again.
    t += 31_000;
    await names();
    expect(asked).toEqual({ me: 2, her: 3 });
  });

  it("says at once when two people come to share a Google account, while names are still reused", async () => {
    // Arrange: summaries may be reused for 30 seconds, and two people with different accounts.
    const { registry, facts } = counting();
    const app = createPortal(registry, { origins: ORIGINS, summaryTtlMs: 30_000, clock: () => 1_000_000 });
    const same = async (person: string) =>
      (
        (await (
          await app.request("/api/status", { headers: { ...headers, "x-dincharya-person": person } })
        ).json()) as {
          same: string | null;
        }
      ).same;
    await app.request("/api/people", { headers });
    expect(await same("her")).toBeNull();

    // Act: she signs in with his Google account. No write went through the portal.
    (facts.her as PersonSummary).sub = "1";

    // Assert: the very next status says so, for both.
    expect(await same("her")).toBe("Me");
    expect(await same("me")).toBe("Her");
    // And it stops as soon as it is no longer true.
    (facts.her as PersonSummary).sub = "3";
    expect(await same("her")).toBeNull();
  });

  it("hands a person, with Google's redirect, the accounts the others hold now, and never what a browser says", async () => {
    // Arrange: summaries may be reused for 30 seconds, and the list of people was just read.
    const { registry, facts } = counting();
    const app = createPortal(registry, { origins: ORIGINS, summaryTtlMs: 30_000, clock: () => 1_000_000 });
    await app.request("/api/people", { headers });
    const forged = { ...headers, [TAKEN_ACCOUNTS_HEADER]: encodeURIComponent('["someone"]') };
    const handed = async (path: string, with_: Record<string, string>) => {
      const got = ((await (await app.request(path, { headers: with_ })).json()) as { taken: string | null })
        .taken;
      return got === null ? null : (JSON.parse(decodeURIComponent(got)) as string[]);
    };

    // Act: his account changes with no write through the portal; then her redirect comes back.
    (facts.me as PersonSummary).sub = "X";
    const redirect = `/oauth/callback?code=c&state=her.${"a".repeat(32)}`;

    // Assert: she is told his account of now, and only the accounts of the others. A person
    // with no account yet adds nothing. What the browser sent is gone, on every kind of request.
    expect(await handed(redirect, headers)).toEqual(["X"]);
    expect(await handed(redirect, forged)).toEqual(["X"]);
    expect(await handed(`/oauth/callback?code=c&state=me.${"a".repeat(32)}`, forged)).toEqual(["2"]);
    (facts.her as PersonSummary).sub = null;
    expect(await handed(`/oauth/callback?code=c&state=me.${"a".repeat(32)}`, headers)).toEqual([]);
    expect(await handed("/api/status", { ...forged, "x-dincharya-person": "her" })).toBeNull();
  });

  it("does not hand on to a person the word a tab holds for its login, and asks no person to check it", async () => {
    // Arrange: a host with no login for the first requests: the tab holds no word, and says so.
    const { registry, asked } = counting();
    const app = createPortal(registry, { origins: ORIGINS, user: (req) => req.headers.get("x-test-user") });
    const said = { ...headers, [LOGIN_HEADER]: "" };

    // Act
    const api = (await (await app.request("/api/status", { headers: said })).json()) as {
      login: string | null;
    };
    const redirect = (await (
      await app.request(`/oauth/callback?code=c&state=me.${"a".repeat(32)}`, { headers: said })
    ).json()) as { login: string | null };
    const seen = { ...asked };
    const refused = await app.request("/api/status", {
      headers: { ...said, "x-test-user": "a@example.com" },
    });

    // Assert: the person never sees the header, and a refusal asks no person for anything.
    expect(api.login).toBeNull();
    expect(redirect.login).toBeNull();
    expect(refused.status).toBe(409);
    expect(asked).toEqual(seen);
  });

  it("asks every time when no reuse is allowed", async () => {
    const { registry, asked } = counting();
    const app = createPortal(registry, { origins: ORIGINS });
    await app.request("/api/people", { headers });
    await app.request("/api/people", { headers });
    expect(asked).toEqual({ me: 2, her: 2 });
  });
});

describe("portable code", () => {
  it("imports nothing from Node, so it runs in a Worker too", () => {
    const here = import.meta.dirname;
    const dirs = [
      here,
      join(here, "../../google-health/src"),
      join(here, "../../engine/src"),
      join(here, "../../engine/src/views"),
    ];
    const portableStore = ["codec.ts", "sql.ts", "store.ts", "do.ts", "index.ts"].map((f) =>
      join(here, "../../store/src", f),
    );
    const files = [
      ...dirs.flatMap((d) =>
        readdirSync(d)
          .filter((f) => f.endsWith(".ts"))
          .map((f) => join(d, f)),
      ),
      ...portableStore,
    ].filter((f) => !f.endsWith(".test.ts") && !f.endsWith("testing.ts"));
    expect(files.length).toBeGreaterThan(30);
    const offenders = files.filter((f) =>
      /from\s+["'](node:|fs|path|os|crypto|better-sqlite3)/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
