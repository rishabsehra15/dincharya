import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DataPoint, DataType } from "@dincharya/google-health";
import { openStore } from "@dincharya/store/node";
import { describe, expect, it } from "vitest";
import { accountOf, setAccount } from "./account.ts";
import { createPersonApp, type PersonContext } from "./person.ts";
import { Syncer } from "./sync.ts";
import { AccountApi, DAY, idToken, memoryStoreWithDump, memoryTokens, OAUTH, taken } from "./testing.ts";
import { type Credentials, LoginFlow } from "./tokens.ts";

const NOW = Date.parse("2026-11-27T12:00:00Z") / 1000;

/**
 * A person, a Google stand-in, and a way to sign in as in the browser. `as` names the Google
 * account (`sub`) of the next sign-in; `claims` changes what the ID token says.
 */
function person(
  api: AccountApi,
  over: Partial<PersonContext> = {},
  made = memoryStoreWithDump(),
  tokens = memoryTokens(),
) {
  const { store, dump } = made;
  let granted = 0;
  const next = { sub: "sub-1" as string | null, claims: {} as Record<string, unknown>, idToken: true };
  let now = NOW;
  const p = createPersonApp({
    id: "me",
    store,
    tokens,
    oauth: OAUTH,
    basePath: "",
    api,
    clock: () => now * 1000,
    requestSync: () => {},
    post: async () => ({
      access_token: `A${++granted}`,
      refresh_token: `R${granted}`,
      expires_in: 3600,
      ...(next.idToken ? { id_token: idToken(next.sub, next.claims) } : {}),
    }),
    ...over,
  });
  /** The Google accounts the other people of the portal hold, as the portal says with a redirect. */
  const others: string[] = [];
  const call = (method: string, path: string, headers: Record<string, string> = taken(others)) =>
    p.app.request(path, { method, headers });
  const signIn = async (sub: string | null = "sub-1") => {
    next.sub = sub;
    const { url } = (await (await call("POST", "/api/login")).json()) as { url: string };
    return call("GET", `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`);
  };
  const status = async () =>
    (await (await call("GET", "/api/status")).json()) as {
      login: { connected: boolean; needsLogin: boolean; account: string | null };
      lastSync: { errors: Record<string, string> } | null;
    };
  return {
    p,
    store,
    dump,
    tokens,
    call,
    signIn,
    status,
    next,
    others,
    at: (t: number) => {
      now = t;
    },
  };
}

const weights = (t: ReturnType<typeof person>) => t.store.samples("weight").map((r) => [r.t, r.v]);

describe("whose Google account a history is", () => {
  it("is decided by the sign-in: the same account keeps its history, another one clears it", async () => {
    // Arrange: account sub-1 is synced; the person has also typed in a record and a profile.
    const api = new AccountApi("111", { sleep: [NOW - DAY], weight: [NOW - 5 * DAY] });
    const t = person(api);
    expect((await t.signIn("sub-1")).headers.get("location")).toBe("/settings?person=me&login=ok");
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });
    t.store.putRecord("m1", "measurement", "2026-11-20", { id: "m1" });
    t.store.set("profile", { name: "Me" });
    const first = accountOf(t.store);
    expect(first).toMatchObject({ sub: "sub-1", recordId: "111" });
    expect(t.tokens.token?.gen).toBe(first.gen);

    // Act: the same Google account signs in again.
    await t.signIn("sub-1");

    // Assert: a new generation, the history and its cursors as they were.
    const second = accountOf(t.store);
    expect(second).toEqual({ sub: "sub-1", gen: t.tokens.token?.gen, recordId: null });
    expect(second.gen).not.toBe(first.gen);
    expect(weights(t)).toEqual([[NOW - 5 * DAY, 70]]);
    expect(t.store.syncState("weight")?.synced_to).toBe(NOW);
    expect(t.store.get("lastSync")).not.toBeNull();

    // Act: another Google account signs in.
    await t.signIn("sub-2");

    // Assert: everything synced is gone with every note of how far it was read; what the
    // person typed in stays.
    expect(accountOf(t.store)).toEqual({ sub: "sub-2", gen: t.tokens.token?.gen, recordId: null });
    expect(weights(t)).toEqual([]);
    expect(t.store.points("sleep")).toEqual([]);
    expect(t.store.allSyncState()).toEqual([]);
    expect(["lastSync", "syncRound", "wholeRead", "rollup:distance"].map((k) => t.store.get(k))).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(t.store.rowCounts()).toMatchObject({ series: 0, points: 0, rollups: 0, records: 1 });
    expect(t.store.get("profile")).toEqual({ name: "Me" });

    // The next round reads the new account from the beginning, and only its readings are there.
    api.user = "222";
    api.has = { weight: [NOW - 3 * DAY] };
    const r = await t.p.syncer.runAll({ now: NOW + 60, firstDays: 30 });
    expect(r.errors).toEqual({});
    expect(weights(t)).toEqual([[NOW - 3 * DAY, 80]]);
    expect(accountOf(t.store).recordId).toBe("222");
  });

  it("never looks for the account in a sync: an account with no record at all syncs at once", async () => {
    // Arrange: a history of sub-1; then sub-2 signs in, an account with nothing in it.
    const api = new AccountApi("111", { weight: [NOW - 5 * DAY] });
    const t = person(api);
    await t.signIn("sub-1");
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });
    api.user = "222";
    api.has = {};
    await t.signIn("sub-2");
    const asked = api.requests;

    // Act
    const r = await t.p.syncer.runAll({ now: NOW + 60, firstDays: 30 });

    // Assert: one plain round, no error, and nothing of the other account is left. It asks
    // Google exactly what the first round of a new person asks.
    expect(r).toMatchObject({ more: false, errors: {} });
    expect(weights(t)).toEqual([]);
    expect((await t.status()).lastSync?.errors).toEqual({});
    const freshApi = new AccountApi("222", {});
    const fresh = person(freshApi);
    await fresh.signIn("sub-2");
    await fresh.p.syncer.runAll({ now: NOW + 60, firstDays: 30 });
    expect(api.requests - asked).toBe(freshApi.requests);
    expect(api.calls.slice(-freshApi.calls.length)).toEqual(freshApi.calls);
  });

  it("fails the sign-in, and stores nothing, when Google does not say which account it is", async () => {
    // Arrange: a signed-in person with a history.
    const api = new AccountApi("111", { weight: [NOW - 5 * DAY] });
    const t = person(api);
    await t.signIn("sub-1");
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });

    const answers: Array<
      [string, { idToken?: boolean; sub?: string | null; claims?: Record<string, unknown> }]
    > = [
      ["no ID token", { idToken: false }],
      ["no sub", { sub: null }],
      ["another issuer", { claims: { iss: "https://accounts.example.com" } }],
      ["another application", { claims: { aud: "someone-else" } }],
      ["a token that has ended", { claims: { exp: NOW - 100_000_000 } }],
    ];
    for (const [what, answer] of answers) {
      // Act: a sign-in whose answer from Google is not usable.
      const { url } = (await (await t.call("POST", "/api/login")).json()) as { url: string };
      const before = { store: t.dump(), tokens: structuredClone(t.tokens.token) };
      Object.assign(t.next, { idToken: true, sub: "sub-9", claims: {} }, answer);
      const back = await t.call(
        "GET",
        `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`,
      );

      // Assert: the person is told, and neither the store nor the credentials have changed.
      expect(back.status, what).toBe(302);
      expect(back.headers.get("location"), what).toBe("/settings?person=me&login=no_account");
      expect(t.dump(), what).toEqual(before.store);
      expect(t.tokens.token, what).toEqual(before.tokens);
    }
    expect(accountOf(t.store).sub).toBe("sub-1");
    expect((await t.status()).login.connected).toBe(true);
  });

  it("uses no credentials of another sign-in than the store's", async () => {
    // Arrange: the store knows the new sign-in, but its credentials could not be saved (the
    // process ended between the two): the saved ones are of the sign-in before.
    const api = new AccountApi("111", { weight: [NOW - 5 * DAY] });
    const t = person(api);
    await t.signIn("sub-1");
    const old = structuredClone(t.tokens.token) as Credentials;
    const write = t.tokens.write.bind(t.tokens);
    t.tokens.write = () => {
      throw new Error("the disk is full");
    };
    expect((await t.signIn("sub-2")).status).toBe(500);
    t.tokens.write = write;
    expect(t.tokens.token).toEqual(old);
    expect(accountOf(t.store).sub).toBe("sub-2");

    // Act
    const r = await t.p.syncer.runAll({ now: NOW, firstDays: 30 });

    // Assert: not connected, "sign in again", no token given out and no request sent.
    expect((await t.status()).login).toMatchObject({ connected: false, needsLogin: true });
    await expect(t.p.tokens.accessToken(() => NOW)).rejects.toThrow("Sign in again");
    expect(r.more).toBe(false);
    expect(api.requests).toBe(0);
    expect(t.p.summary().connected).toBe(false);
    // A new sign-in puts it right.
    await t.signIn("sub-2");
    expect((await t.status()).login).toMatchObject({ connected: true, needsLogin: false });
    expect((await t.p.syncer.runAll({ now: NOW, firstDays: 30 })).errors).toEqual({});
  });
});

describe("what the pages show after a sign-in", () => {
  const body = async (t: ReturnType<typeof person>) => (await t.call("GET", "/api/body")).json();
  /** The body page of a person with a sign-in and nothing synced. */
  const nothing = async () => {
    const empty = person(new AccountApi("222", {}));
    await empty.signIn("sub-2");
    return body(empty);
  };
  /** A person whose account sub-1 is synced and whose body page was loaded. */
  const loaded = async () => {
    const t = person(new AccountApi("111", { weight: [NOW - 5 * DAY, NOW - DAY], sleep: [NOW - DAY] }));
    await t.signIn("sub-1");
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });
    return { t, shown: await body(t) };
  };

  it("shows none of the first account's numbers after another account signs in, before any sync", async () => {
    // Arrange
    const { t, shown } = await loaded();
    const empty = await nothing();
    expect(shown).not.toEqual(empty);
    expect(JSON.stringify(shown)).toContain("70");

    // Act: another Google account signs in. No sync runs.
    await t.signIn("sub-2");

    // Assert: the store holds no weight, and the page shows what a person with no data sees.
    expect(weights(t)).toEqual([]);
    expect(await body(t)).toEqual(empty);
    expect(t.p.cached()).toBe(1);
  });

  it("never serves an analysis that was made under another sign-in, however the sign-in came about", async () => {
    // Arrange
    const { t } = await loaded();
    const empty = await nothing();

    // Act: the store becomes another sign-in's without a request passing this person's own
    // sign-in route (another process on the same store does it).
    t.store.tx(() => {
      t.store.clearSynced();
      setAccount(t.store, { sub: "sub-2", gen: "made-elsewhere", recordId: null });
    });

    // Assert
    expect(await body(t)).toEqual(empty);
  });

  it("names the sign-in in the status with a word that changes at each sign-in, and at nothing else", async () => {
    // Arrange: nobody has signed in.
    const api = new AccountApi("111", { weight: [NOW - 5 * DAY] });
    const t = person(api);
    expect((await t.status()).login.account).toBeNull();

    // Act and assert: a sign-in gives it; a sync, a page and a token refresh leave it.
    await t.signIn("sub-1");
    const first = (await t.status()).login.account;
    expect(first).toMatch(/^[A-Za-z0-9_-]{12,}$/);
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });
    await body(t);
    t.at(NOW + 3590);
    await t.p.tokens.accessToken(() => NOW + 3590);
    expect((await t.status()).login.account).toBe(first);
    // The same Google account again, and another one: a new word each time, never the account.
    await t.signIn("sub-1");
    const second = (await t.status()).login.account;
    await t.signIn("sub-2");
    const third = (await t.status()).login.account;
    expect(new Set([first, second, third]).size).toBe(3);
    expect([first, second, third].some((word) => word?.includes("sub"))).toBe(false);
    // A sign-in that fails changes nothing.
    t.next.idToken = false;
    await t.signIn("sub-3");
    expect((await t.status()).login.account).toBe(third);
  });
});

describe("a page that is worked out while another process changes the store", () => {
  it("reads the sign-in and all of the data as they were at one moment", async () => {
    // Arrange: a person on a store in a file, synced for account sub-1: a sleep and a weight.
    // A second connection to the same file stands for another process.
    const file = join(mkdtempSync(join(tmpdir(), "hp-snapshot-")), "portal-me.db");
    const api = new AccountApi("111", { weight: [NOW - 5 * DAY], sleep: [NOW - DAY] });
    const t = person(api, {}, { store: openStore(file), dump: () => ({}) });
    await t.signIn("sub-1");
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });
    const other = openStore(file);
    // The week page shows sleep and weight together.
    const week = async (x: ReturnType<typeof person>) =>
      (await x.call("GET", "/api/week?date=2026-11-26")).json();
    // What it shows for account sub-1 alone, from a person nothing happens to, and for the
    // other account alone.
    const calm = person(new AccountApi("111", { weight: [NOW - 5 * DAY], sleep: [NOW - DAY] }));
    await calm.signIn("sub-1");
    await calm.p.syncer.runAll({ now: NOW, firstDays: 30 });
    const theirs = { t: NOW - 2 * DAY, off: 0, v: 80, src: "FITBIT" };
    const elsewhere = person(new AccountApi("222", {}));
    setAccount(elsewhere.store, { sub: "sub-2", gen: "made-elsewhere", recordId: null });
    elsewhere.store.putSamples("weight", [theirs]);
    const alone = { first: await week(calm), second: await week(elsewhere) };
    expect(alone.first).not.toEqual(alone.second);

    // While the data of the page is read, after the sleeps and before the weights, the other
    // process commits a sign-in for another account and that account's weight.
    const samples = t.store.samples.bind(t.store);
    let armed = true;
    t.store.samples = (...args: Parameters<typeof samples>) => {
      if (armed && args[0] === "weight") {
        armed = false;
        other.tx(() => {
          other.clearSynced();
          setAccount(other, { sub: "sub-2", gen: "made-elsewhere", recordId: null });
          other.putSamples("weight", [theirs]);
        });
      }
      return samples(...args);
    };

    // Act: the page is asked for, and then once more.
    const first = await week(t);
    const second = await week(t);

    // Assert: the first answer is account sub-1's alone, sleep and weight from one moment, not
    // one account's sleep beside the other's weight. The next answer is the other account's alone.
    expect(armed).toBe(false);
    expect(first).toEqual(alone.first);
    expect(second).toEqual(alone.second);
    other.close();
    t.store.close();
  });
});

describe("disconnecting a person from Google", () => {
  const disconnect = (t: ReturnType<typeof person>) => t.call("POST", "/api/disconnect");
  /** A person who is signed in as sub-1 and synced, with a profile and a record typed in. */
  async function linked(api = new AccountApi("111", { weight: [NOW - 5 * DAY], sleep: [NOW - DAY] })) {
    const t = person(api);
    await t.signIn("sub-1");
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });
    t.store.putRecord("m1", "measurement", "2026-11-20", { id: "m1" });
    t.store.set("profile", { name: "Me", stepGoal: 9000 });
    return { t, api };
  }

  it("leaves no synced data, no account and no credentials, and keeps what was typed in", async () => {
    // Arrange
    const { t, api } = await linked();
    expect(weights(t)).toHaveLength(1);
    expect(t.p.cached()).toBe(0);
    await t.call("GET", "/api/body");
    expect(t.p.cached()).toBe(1);
    const before = accountOf(t.store);

    // Act
    const res = await disconnect(t);

    // Assert: the answer, and then every part.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ disconnected: true });
    expect(t.store.rowCounts()).toMatchObject({
      series: 0,
      points: 0,
      rollups: 0,
      sync_state: 0,
      records: 1,
    });
    expect(
      ["lastSync", "syncRound", "wholeRead", "rollup:distance", "pendingLogin"].map((k) => t.store.get(k)),
    ).toEqual([null, null, null, null, null]);
    const after = accountOf(t.store);
    expect(after).toMatchObject({ sub: null, recordId: null });
    expect(after.gen).not.toBe(before.gen);
    expect(after.gen).toMatch(/^[A-Za-z0-9_-]{12,}$/);
    expect(t.tokens.token).toBeNull();
    expect(t.store.get("profile")).toEqual({ name: "Me", stepGoal: 9000 });
    expect((await t.status()).login).toMatchObject({ connected: false, needsLogin: false, account: null });
    expect(t.p.summary()).toMatchObject({ connected: false, sub: null, account: null });
    // The pages show nothing of the account that is gone, and a sync asks Google for nothing.
    expect(t.p.cached()).toBe(0);
    const sent = api.requests;
    const r = await t.p.syncer.runAll({ now: NOW + 900, firstDays: 30 });
    expect(r).toMatchObject({ more: false, running: false });
    expect(api.requests).toBe(sent);
    expect(weights(t)).toEqual([]);
  });

  it("lets a round that was in flight write nothing more", async () => {
    // Arrange: a synced person; the next round waits for Google in the middle of its weight window.
    const account = new AccountApi("111", { weight: [NOW - 5 * DAY], sleep: [NOW - DAY] });
    let hold: Promise<void> | null = null;
    let reached: () => void = () => {};
    /** Requests the round has made, counted when they are made. */
    let asked = 0;
    const slow = {
      get requests() {
        return account.requests;
      },
      points(dt: DataType, start: number, end: number): AsyncGenerator<DataPoint> {
        asked++;
        const inner = account.points(dt, start, end);
        return (async function* () {
          if (hold && dt.name === "weight") {
            reached();
            await hold;
          }
          yield* inner;
        })();
      },
      dailyRollUp: () => {
        asked++;
        return account.dailyRollUp();
      },
    };
    const t = person(account, { api: slow });
    await t.signIn("sub-1");
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });
    account.has = { weight: [NOW - 5 * DAY, NOW + 100], sleep: [NOW - DAY, NOW + 200] };
    let release: () => void = () => {};
    hold = new Promise<void>((resolve) => (release = resolve));
    const waiting = new Promise<void>((resolve) => (reached = resolve));
    const round = t.p.syncer.run({ now: NOW + 900, firstDays: 30 });
    await waiting;

    // Act: the person is disconnected; then Google's answer comes.
    await disconnect(t);
    const after = { store: t.dump(), tokens: structuredClone(t.tokens.token) };
    const sent = asked;
    release();
    const r = await round;

    // Assert: nothing of the round is in the store, it asked for nothing more, and no round
    // goes on after it.
    expect(t.dump()).toEqual(after.store);
    expect(t.tokens.token).toBeNull();
    expect(asked).toBe(sent);
    expect(r.running).toBe(false);
    expect((await t.p.syncer.runAll({ now: NOW + 1800, firstDays: 30 })).more).toBe(false);
    expect(t.dump()).toEqual(after.store);
  });

  it("makes the next sign-in a first one: the same account is read from the beginning", async () => {
    // Arrange
    const { t, api } = await linked();
    await disconnect(t);
    const asked = api.calls.length;

    // Act: the same Google account is connected again.
    expect((await t.signIn("sub-1")).headers.get("location")).toBe("/settings?person=me&login=ok");
    const r = await t.p.syncer.runAll({ now: NOW + 900, firstDays: 30 });

    // Assert: connected, and every type is asked for from the start of the first-sync period.
    expect(r.errors).toEqual({});
    expect((await t.status()).login).toMatchObject({ connected: true, needsLogin: false });
    expect(accountOf(t.store)).toMatchObject({ sub: "sub-1", recordId: "111" });
    expect(api.calls.slice(asked).find((c) => c.type === "weight")?.start).toBe(NOW + 900 - 30 * DAY);
    expect(weights(t)).toEqual([[NOW - 5 * DAY, 70]]);
    expect(t.store.rowCounts().records).toBe(1);
  });

  it("answers the same when nothing is connected, and ends a sign-in that was under way", async () => {
    // Arrange: a person who never signed in, with a sign-in just started.
    const t = person(new AccountApi("111", {}));
    const { url } = (await (await t.call("POST", "/api/login")).json()) as { url: string };

    // Act
    const res = await disconnect(t);
    const again = await disconnect(t);

    // Assert
    expect([res.status, again.status]).toEqual([200, 200]);
    expect(await again.json()).toEqual({ disconnected: true });
    expect((await t.status()).login).toMatchObject({ connected: false, needsLogin: false, account: null });
    // The redirect of the sign-in that was under way is an expired link now.
    const back = await t.call(
      "GET",
      `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`,
    );
    expect(back.status).toBe(400);
    expect(t.tokens.token).toBeNull();
  });
});

describe("a Google account that another person of the portal holds", () => {
  it("is refused at the sign-in before anything is changed; only the attempt is over", async () => {
    // Arrange: a signed-in person with a history; the portal says that "sub-X" is another's.
    const api = new AccountApi("111", { weight: [NOW - 5 * DAY] });
    const t = person(api);
    await t.signIn("sub-1");
    await t.p.syncer.runAll({ now: NOW, firstDays: 30 });
    t.others.push("sub-X", "sub-Z");
    const { url } = (await (await t.call("POST", "/api/login")).json()) as { url: string };
    const path = `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`;
    const before = { store: t.dump(), tokens: structuredClone(t.tokens.token) };
    const attempt = (row: unknown) => String(row).includes("pendingLogin");
    t.next.sub = "sub-X";

    // Act
    const back = await t.call("GET", path);

    // Assert: sent to Settings with the reason. The store differs only by the attempt, which is
    // gone; the credentials and the history are as before.
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe("/settings?person=me&login=account_in_use");
    expect(before.store.kv?.filter(attempt)).toHaveLength(1);
    expect(t.dump()).toEqual({ ...before.store, kv: before.store.kv?.filter((row) => !attempt(row)) });
    expect(t.tokens.token).toEqual(before.tokens);
    expect(weights(t)).toEqual([[NOW - 5 * DAY, 70]]);
    expect((await t.status()).login.connected).toBe(true);
    // The same redirect again is an expired link, and an account nobody holds is taken.
    expect((await t.call("GET", path)).status).toBe(400);
    expect((await t.signIn("sub-2")).headers.get("location")).toBe("/settings?person=me&login=ok");
  });

  it("is not looked at for a sign-in that a newer one has replaced: that one changes nothing at all", async () => {
    // Arrange: sign-in A is on its way to Google when the person starts sign-in B.
    const t = person(new AccountApi("111", {}));
    let answer: (v: Record<string, unknown>) => void = () => {};
    const flow = new LoginFlow(
      "me",
      t.store,
      t.tokens,
      OAUTH,
      () => new Promise((resolve) => (answer = resolve)),
    );
    const a = new URL(await flow.start()).searchParams.get("state") ?? "";
    const late = flow.finish("c", a, null, ["sub-X"]).catch((e: Error) => e);
    await flow.start();
    const pending = t.store.get("pendingLogin");

    // Act: Google answers A, with an account that another person holds.
    answer({ access_token: "A", refresh_token: "R", expires_in: 3600, id_token: idToken("sub-X") });

    // Assert: A is over as a replaced sign-in, and B is still under way.
    expect(((await late) as Error).name).toBe("LoginReplaced");
    expect(t.store.get("pendingLogin")).toEqual(pending);
    expect(t.tokens.token).toBeNull();
  });

  it("refuses a redirect that carries no word of the portal about the other people's accounts", async () => {
    // Arrange: a sign-in under way.
    const t = person(new AccountApi("111", {}));
    const { url } = (await (await t.call("POST", "/api/login")).json()) as { url: string };
    const path = `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`;

    // Act: the redirect reaches the person without the portal's header, and with one that is
    // not a list.
    const bare = await t.call("GET", path, {});
    const odd = await t.call("GET", path, { "x-dincharya-taken-accounts": "%7B%7D" });

    // Assert: neither finishes the sign-in; with the portal's header it still can be finished.
    expect(bare.status).toBe(400);
    expect(odd.status).toBe(400);
    expect(t.tokens.token).toBeNull();
    expect(accountOf(t.store).sub).toBeNull();
    expect((await t.call("GET", path)).headers.get("location")).toBe("/settings?person=me&login=ok");
  });
});

describe("a sign-in that another one overtakes", () => {
  it("does not save its credentials when the store is no longer of this sign-in at that moment", async () => {
    // Arrange: a signed-in person. In the next sign-in, right after its commit and before its
    // credentials are saved, another process finishes a newer sign-in on the same store and file.
    const t = person(new AccountApi("111", {}));
    await t.signIn("sub-1");
    const newer: Credentials = {
      access_token: "NEWER",
      refresh_token: "RN",
      expires_at: NOW + 3600,
      gen: "g-new",
    };
    const tx = t.store.tx.bind(t.store);
    let armed = true;
    t.store.tx = <T>(fn: () => T): T => {
      const out = tx(fn);
      if (armed && t.store.get("pendingLogin") === null) {
        armed = false;
        setAccount(t.store, { sub: "sub-9", gen: "g-new", recordId: null });
        t.tokens.write(newer);
      }
      return out;
    };

    // Act
    const back = await t.signIn("sub-2");

    // Assert: the overtaken sign-in is told that its link is over, and the newer credentials stand.
    expect(armed).toBe(false);
    expect(back.status).toBe(400);
    expect(t.tokens.token).toEqual(newer);
    expect(accountOf(t.store)).toEqual({ sub: "sub-9", gen: "g-new", recordId: null });
    expect((await t.status()).login).toMatchObject({ connected: true, account: "g-new" });
  });
});

describe("a store and a token from before sign-ins named their account", () => {
  /** The token file of the Mac as it is: these fields and no other. */
  const OLD_TOKEN = {
    access_token: "A0",
    refresh_token: "R0",
    expires_at: NOW + 1800,
    refresh_expires_at: NOW + 6 * DAY,
    scope: "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
    token_type: "Bearer",
  };

  /** A store as the version before left it: a history, its record id, and no account record. */
  async function oldStore(check: boolean) {
    const made = memoryStoreWithDump();
    const api = new AccountApi("111", { sleep: [NOW - DAY], weight: [NOW - 5 * DAY] });
    await new Syncer(made.store, api).runAll({ now: NOW, firstDays: 30 });
    made.store.unset("account");
    made.store.unset("wholeRead");
    made.store.set("accountId", "111");
    made.store.set("accountCheck", check);
    made.store.set("stepsMerge", 2);
    api.requests = 0;
    return { made, api };
  }

  it("keeps syncing without a new sign-in, and is cleared and read again at the next sign-in", async () => {
    // Arrange
    const { made, api } = await oldStore(false);
    made.store.putRecord("m1", "measurement", "2026-11-20", { id: "m1" });
    const t = person(api, {}, made, memoryTokens({ ...OLD_TOKEN }));

    // Assert: adopted at open as the first generation, with the record id it had and no sub.
    expect(accountOf(t.store)).toEqual({ sub: null, gen: "first", recordId: "111" });
    expect((made.dump().kv ?? []).filter((row) => /accountId|accountCheck/.test(String(row)))).toEqual([]);
    expect((await t.status()).login).toMatchObject({ connected: true, needsLogin: false, account: "first" });
    expect(t.tokens.token).toEqual(OLD_TOKEN);

    // Act: a round, with a new weight at the source, and later a token refresh.
    api.has = { sleep: [NOW - DAY], weight: [NOW - 5 * DAY, NOW + 100] };
    const r = await t.p.syncer.runAll({ now: NOW + 900, firstDays: 30 });
    t.at(NOW + 3600);
    const token = await t.p.tokens.accessToken(() => NOW + 3600);

    // Assert: the history went on, and the refreshed token is of the same generation.
    expect(r.errors).toEqual({});
    expect(weights(t)).toEqual([
      [NOW - 5 * DAY, 70],
      [NOW + 100, 70],
    ]);
    expect(token).toBe("A1");
    expect(t.tokens.token).toMatchObject({ access_token: "A1", refresh_token: "R1", gen: "first" });
    expect((await t.status()).login.connected).toBe(true);

    // Act: the next sign-in. Whose the old history was, Google never said.
    await t.signIn("sub-1");

    // Assert: the history is cleared, what was typed in stays, and the next round reads all again.
    expect(weights(t)).toEqual([]);
    expect(t.store.allSyncState()).toEqual([]);
    expect(t.store.rowCounts().records).toBe(1);
    expect(accountOf(t.store)).toMatchObject({ sub: "sub-1", recordId: null });
    await t.p.syncer.runAll({ now: NOW + 4000, firstDays: 30 });
    expect(weights(t)).toHaveLength(2);
    expect(accountOf(t.store).recordId).toBe("111");
  });

  it("refuses a record of another account than the old history's, and does not clear the history", async () => {
    // Arrange: the old token now reads another account (it cannot, with one sign-in; this is
    // the check that is left).
    const { made, api } = await oldStore(false);
    const t = person(api, {}, made, memoryTokens({ ...OLD_TOKEN }));
    api.user = "222";
    api.has = { weight: [NOW + 100] };

    // Act
    const r = await t.p.syncer.runAll({ now: NOW + 900, firstDays: 30 });

    // Assert
    expect(Object.keys(r.errors)).toEqual(["account"]);
    expect(weights(t)).toEqual([[NOW - 5 * DAY, 70]]);
    expect((await t.status()).lastSync?.errors.account).toContain("Sign in again");
  });

  it("asks for a new sign-in when the old version had not yet checked its last sign-in", async () => {
    // Arrange: the version before noted that a sign-in still waited for its account check.
    const { made, api } = await oldStore(true);
    const t = person(api, {}, made, memoryTokens({ ...OLD_TOKEN }));

    // Act
    const r = await t.p.syncer.runAll({ now: NOW + 900, firstDays: 30 });

    // Assert: nothing is read with the old token, and nothing is cleared.
    expect((await t.status()).login).toMatchObject({ connected: false, needsLogin: true });
    expect(r.more).toBe(false);
    expect(api.requests).toBe(0);
    expect(weights(t)).toEqual([[NOW - 5 * DAY, 70]]);
    // The sign-in clears the history, as for every history with no sub, and syncing goes on.
    await t.signIn("sub-1");
    expect(weights(t)).toEqual([]);
    expect((await t.p.syncer.runAll({ now: NOW + 1000, firstDays: 30 })).errors).toEqual({});
  });
});
