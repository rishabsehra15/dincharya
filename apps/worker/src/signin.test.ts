import type { PeopleList } from "@dincharya/portal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DurableState, Env } from "./env.ts";
import worker, { PersonDO, PortalDO } from "./index.ts";
import { fakeNamespace, idToken } from "./testing/fakes.ts";

/** The Worker with its two kinds of object on Node stand-ins, served at the root with a Google client. */
function setup() {
  const env = {
    DEV_USER: "owner@example.com",
    OWNER_EMAILS: "owner@example.com",
    ORIGINS: "http://localhost:8787",
    BASE_PATH: "",
    GOOGLE_CLIENT_ID: "cid",
    GOOGLE_CLIENT_SECRET: "sec",
  } as Env;
  const person = fakeNamespace((state: DurableState) => new PersonDO(state, env));
  const portal = fakeNamespace((state: DurableState) => new PortalDO(state, env));
  env.PERSON = person.namespace;
  env.PORTAL = portal.namespace;
  const call = (
    method: string,
    path: string,
    opts: { person?: string; body?: unknown; headers?: Record<string, string> } = {},
  ) =>
    worker.fetch(
      new Request(`http://localhost:8787${path}`, {
        method,
        redirect: "manual",
        headers: {
          "x-dincharya-request": "1",
          "content-type": "application/json",
          ...(opts.person ? { "x-dincharya-person": opts.person } : {}),
          ...opts.headers,
        },
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
      }),
      env,
    );
  /** What a person's own storage holds under a key. */
  const kept = <T>(key: string, who = "me"): T | null => {
    const row = person.stateOf(who)?.db.prepare("SELECT json FROM kv WHERE key = ?").get(key) as
      | { json: string }
      | undefined;
    return row ? (JSON.parse(row.json) as T) : null;
  };
  /**
   * A Google sign-in through the portal's two steps; `answer` is what the token endpoint sends.
   * `headers` go with the redirect, as a browser could send them.
   */
  const signIn = async (
    answer: Record<string, unknown>,
    who = "me",
    headers: Record<string, string> = {},
  ) => {
    const { url } = (await (await call("POST", "/api/login", { person: who })).json()) as { url: string };
    vi.stubGlobal("fetch", async () => Response.json(answer));
    return call("GET", `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`, { headers });
  };
  const connected = async () =>
    ((await (await call("GET", "/api/people")).json()) as PeopleList).people[0]?.connected;
  return { call, kept, signIn, connected, person };
}

beforeEach(() =>
  vi.stubGlobal("fetch", async (input: unknown) => {
    throw new Error(`unexpected network request to ${String(input).split("?")[0]}`);
  }),
);
afterEach(() => vi.unstubAllGlobals());

describe("a Google sign-in in the cloud", () => {
  const TOKENS = { access_token: "A", refresh_token: "R", expires_in: 3600 };

  it("keeps the account and the credentials of one sign-in in the person's own storage", async () => {
    // Arrange
    const { kept, signIn, connected, person } = setup();

    // Act
    const back = await signIn({ ...TOKENS, id_token: idToken("sub-1") });

    // Assert: the store knows the account, and the credentials carry the same sign-in.
    expect(back.headers.get("location")).toBe("/settings?person=me&login=ok");
    const account = kept<{ sub: string; gen: string; recordId: string | null }>("account");
    expect(account).toMatchObject({ sub: "sub-1", recordId: null });
    expect(kept<{ gen: string; refresh_token: string }>("googleToken")).toMatchObject({
      refresh_token: "R",
      gen: account?.gen,
    });
    expect(kept("pendingLogin")).toBeNull();
    expect(await connected()).toBe(true);
    // Signing in asks for a sync.
    expect(person.stateOf("me")?.alarm()).not.toBeNull();
  });

  it("fails a sign-in for which Google names no account, and keeps nothing of it", async () => {
    const { kept, signIn, connected, person } = setup();

    const back = await signIn(TOKENS);

    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe("/settings?person=me&login=no_account");
    expect(kept("googleToken")).toBeNull();
    expect(kept<{ sub: string | null }>("account")?.sub).toBeNull();
    expect(await connected()).toBe(false);
    expect(person.stateOf("me")?.alarm()).toBeNull();
  });

  it("gives one Google account to one person only", async () => {
    // Arrange: two people. Me is linked to account X; Maya has typed in a weight goal.
    const { call, kept, signIn, person } = setup();
    await call("POST", "/api/people", {
      body: { name: "Maya", birthDate: "1996-01-02", sex: "female", heightCm: 160 },
    });
    const answer = (sub: string) => ({ ...TOKENS, id_token: idToken(sub) });
    expect((await signIn(answer("X"))).headers.get("location")).toBe("/settings?person=me&login=ok");
    const mine = { account: kept("account"), token: kept("googleToken") };
    const hersBefore = person.stateOf("maya")?.db.prepare("SELECT key, json FROM kv ORDER BY key").all();

    // Act: Maya's sign-in comes back with X. The browser also sends the portal's own header,
    // saying that no account is taken.
    const back = await signIn(answer("X"), "maya", {
      "x-dincharya-taken-accounts": encodeURIComponent("[]"),
    });

    // Assert: refused with the reason; her storage is as before but for the attempt, which is
    // over; Me is untouched; no alarm waits for her.
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe("/settings?person=maya&login=account_in_use");
    const hersAfter = person.stateOf("maya")?.db.prepare("SELECT key, json FROM kv ORDER BY key").all();
    expect(hersAfter).toEqual(
      (hersBefore as Array<{ key: string }>).filter((row) => row.key !== "pendingLogin"),
    );
    expect(kept("googleToken", "maya")).toBeNull();
    expect({ account: kept("account"), token: kept("googleToken") }).toEqual(mine);
    expect(person.stateOf("maya")?.alarm()).toBeNull();

    // Another account works for her, and Me may sign in with X again.
    expect((await signIn(answer("Y"), "maya")).headers.get("location")).toBe(
      "/settings?person=maya&login=ok",
    );
    expect(kept<{ sub: string }>("account", "maya")?.sub).toBe("Y");
    expect((await signIn(answer("X"))).headers.get("location")).toBe("/settings?person=me&login=ok");
    expect(kept<{ gen: string }>("account")?.gen).not.toBe((mine.account as { gen: string }).gen);
  });

  it("disconnects a person from Google: nothing synced, no account, no credentials, no more rounds", async () => {
    // Arrange: two people. Me is signed in with account X, has a goal typed in, and has synced.
    const { call, kept, signIn, connected, person } = setup();
    await call("POST", "/api/people", {
      body: { name: "Maya", birthDate: "1996-01-02", sex: "female", heightCm: 160 },
    });
    await call("PUT", "/api/profile", { body: { stepGoal: 9000 } });
    const answer = (sub: string) => ({ ...TOKENS, id_token: idToken(sub) });
    await signIn(answer("X"));
    let sent = 0;
    vi.stubGlobal("fetch", async () => {
      sent++;
      return Response.json({});
    });
    for (let i = 0; i < 40 && sent < 1000; i++) {
      await person.object("me").alarm();
      if (!kept("syncRound")) break;
    }
    expect(kept("lastSync")).not.toBeNull();
    const db = person.stateOf("me")?.db;
    if (!db) throw new Error("no storage");
    const rows = (table: string) =>
      (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    expect(rows("sync_state")).toBeGreaterThan(5);
    expect((await signIn(answer("X"), "maya")).headers.get("location")).toBe(
      "/settings?person=maya&login=account_in_use",
    );

    // A tab of another login may not do it, and a request without the script's header may not.
    const stale = await call("POST", "/api/disconnect", {
      headers: { "x-dincharya-login": "0000000000000000" },
    });
    expect(stale.status).toBe(409);
    expect(await connected()).toBe(true);

    // Act
    const res = await call("POST", "/api/disconnect");

    // Assert
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ disconnected: true });
    expect(kept("googleToken")).toBeNull();
    expect(kept<{ sub: string | null; recordId: string | null }>("account")).toMatchObject({
      sub: null,
      recordId: null,
    });
    expect(["lastSync", "syncRound", "pendingLogin"].map((k) => kept(k))).toEqual([null, null, null]);
    expect(["series", "points", "rollups", "sync_state"].map(rows)).toEqual([0, 0, 0, 0]);
    expect(await connected()).toBe(false);
    const status = (await (await call("GET", "/api/status")).json()) as {
      login: { connected: boolean; needsLogin: boolean; account: string | null };
    };
    expect(status.login).toMatchObject({ connected: false, needsLogin: false, account: null });
    expect(((await (await call("GET", "/api/profile")).json()) as { stepGoal: number }).stepGoal).toBe(9000);
    // The alarm that was waiting comes once more. It asks Google for nothing and sets no new
    // one: no round runs for a person with no login.
    const before = sent;
    await person.stateOf("me")?.state.storage.deleteAlarm();
    await person.object("me").alarm();
    expect(sent).toBe(before);
    expect(person.stateOf("me")?.alarm()).toBeNull();
    await call("GET", "/api/status");
    expect(person.stateOf("me")?.alarm()).toBeNull();
    // The account is free: Maya can take it. And again answers the same.
    expect((await signIn(answer("X"), "maya")).headers.get("location")).toBe(
      "/settings?person=maya&login=ok",
    );
    expect(await (await call("POST", "/api/disconnect")).json()).toEqual({ disconnected: true });
  });

  it("reads the sign-in and the data of a page inside one transaction of the person's storage", async () => {
    // Arrange: a signed-in person; the object is made again, and its storage is watched: each
    // read of the account and of synced data is noted with the transaction it ran in.
    const { signIn, call, person } = setup();
    await signIn({ ...TOKENS, id_token: idToken("sub-1") });
    person.evict();
    const storage = person.stateOf("me")?.state.storage;
    if (!storage) throw new Error("no storage");
    let inside = 0;
    let transactions = 0;
    const reads: Array<{ what: string; tx: number | null }> = [];
    const transactionSync = storage.transactionSync.bind(storage);
    storage.transactionSync = <T>(fn: () => T): T => {
      const mine = ++transactions;
      inside = mine;
      try {
        return transactionSync(fn);
      } finally {
        inside = 0;
      }
    };
    const exec = storage.sql.exec.bind(storage.sql);
    storage.sql.exec = (query: string, ...bindings: unknown[]) => {
      const what =
        /FROM (series|points|rollups)/.exec(query)?.[1] ?? (bindings[0] === "account" ? "account" : null);
      if (what && query.startsWith("SELECT")) reads.push({ what, tx: inside || null });
      return exec(query, ...bindings);
    };

    // Act: a page that is not in memory yet.
    reads.length = 0;
    expect((await call("GET", "/api/body?date=2026-11-20")).status).toBe(200);

    // Assert: every read of synced data ran in one transaction, and the sign-in was read in it.
    const data = reads.filter((r) => r.what !== "account");
    expect(data.length).toBeGreaterThan(5);
    const tx = data[0]?.tx;
    expect(tx).not.toBeNull();
    expect(data.every((r) => r.tx === tx)).toBe(true);
    expect(reads.some((r) => r.what === "account" && r.tx === tx)).toBe(true);
  });

  it("shows a person whose saved credentials are of another sign-in as not connected", async () => {
    // Arrange: a signed-in person; then the store is of a newer sign-in than the credentials.
    const { kept, signIn, call, person } = setup();
    await signIn({ ...TOKENS, id_token: idToken("sub-1") });
    const account = kept<{ sub: string; gen: string }>("account");
    person
      .stateOf("me")
      ?.db.prepare("UPDATE kv SET json = ? WHERE key = 'account'")
      .run(JSON.stringify({ ...account, gen: "newer" }));
    person.evict();

    // Act
    const status = (await (await call("GET", "/api/status")).json()) as {
      login: { connected: boolean; needsLogin: boolean };
    };

    // Assert
    expect(status.login).toMatchObject({ connected: false, needsLogin: true });
  });
});
