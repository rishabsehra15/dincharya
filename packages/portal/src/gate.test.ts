import type { DataPoint, DataType } from "@dincharya/google-health";
import { describe, expect, it } from "vitest";
import { createPersonApp } from "./person.ts";
import { AccountApi, DAY, idToken, memoryStoreWithDump, memoryTokens, OAUTH, taken } from "./testing.ts";

const NOW = Date.parse("2026-11-27T12:00:00Z") / 1000;

/**
 * A person, and a Google stand-in in which one chosen request of a round is slow: while it is on
 * its way the person signs in again, and only then does its answer come.
 */
function setup() {
  const { store, dump } = memoryStoreWithDump();
  const tokens = memoryTokens();
  const account = new AccountApi("111", { sleep: [NOW - DAY], weight: [NOW - 5 * DAY], steps: [NOW - 3600] });
  let sub = "sub-1";
  let granted = 0;
  /** The request (counted from 1) during which the sign-in happens; 0 for none. */
  let at = 0;
  let nextSub = "sub-1";
  let seen = 0;
  /** The store and the credentials as they were right after that sign-in. */
  let after: { store: unknown; tokens: unknown } | null = null;
  const during = async () => {
    if (++seen !== at) return;
    sub = nextSub;
    const res = await signIn();
    if (res.status !== 302) throw new Error(`the sign-in failed with ${res.status}`);
    after = { store: dump(), tokens: structuredClone(tokens.token) };
  };
  const api = {
    get requests() {
      return account.requests;
    },
    points(dt: DataType, start: number, end: number): AsyncGenerator<DataPoint> {
      const inner = account.points(dt, start, end);
      return (async function* () {
        await during();
        yield* inner;
      })();
    },
    async dailyRollUp() {
      await during();
      return {
        rollupDataPoints: [
          {
            civilStartTime: { date: { year: 2026, month: 11, day: 26 } },
            distance: { millimetersSum: "5000000" },
          },
        ],
      };
    },
  };
  const p = createPersonApp({
    id: "me",
    store,
    tokens,
    oauth: OAUTH,
    basePath: "",
    api,
    clock: () => NOW * 1000,
    requestSync: () => {},
    post: async () => ({
      access_token: `A${++granted}`,
      refresh_token: `R${granted}`,
      expires_in: 3600,
      id_token: idToken(sub),
    }),
  });
  async function signIn() {
    const start = await p.app.request("/api/login", { method: "POST" });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state");
    return p.app.request(`/oauth/callback?code=c&state=${state}`, { headers: taken() });
  }
  return {
    p,
    store,
    dump,
    tokens,
    account,
    signIn,
    /** Arms the stand-in: the sign-in (as `who`) happens during request number `n` from now. */
    signInDuring: (n: number, who: string) => {
      seen = 0;
      at = n;
      nextSub = who;
      after = null;
    },
    after: () => after,
    asked: () => seen,
  };
}

describe("a round and a sign-in that comes in the middle of it", () => {
  it("writes nothing more, whichever request of the round the sign-in comes during", async () => {
    // Arrange: how many requests a round makes after a first, full sync.
    const dry = setup();
    await dry.signIn();
    await dry.p.syncer.runAll({ now: NOW, firstDays: 10 });
    dry.signInDuring(0, "sub-1");
    await dry.p.syncer.runAll({ now: NOW + 900, firstDays: 10 });
    const requests = dry.asked();
    expect(requests).toBeGreaterThan(15);

    for (const who of ["sub-1", "sub-2"]) {
      for (let n = 1; n <= requests; n++) {
        // Arrange: a signed-in person with a history; the next round's answers hold new records.
        const t = setup();
        await t.signIn();
        await t.p.syncer.runAll({ now: NOW, firstDays: 10 });
        t.account.has = {
          sleep: [NOW - DAY, NOW + 100],
          weight: [NOW - 5 * DAY, NOW + 200],
          steps: [NOW - 3600, NOW + 300],
        };

        // Act: one tick, with the sign-in during its request number n.
        t.signInDuring(n, who);
        const r = await t.p.syncer.run({ now: NOW + 900, firstDays: 10 });

        // Assert: the store and the credentials are exactly as the sign-in left them: the old
        // round wrote no reading, no cursor, no total, no progress and no "last sync" after it.
        const where = `sign-in as ${who} during request ${n}`;
        expect(t.after(), where).not.toBeNull();
        expect(t.dump(), where).toEqual(t.after()?.store);
        expect(t.tokens.token, where).toEqual(t.after()?.tokens);
        expect(r.errors, where).toEqual({});
      }
    }
  });

  it("goes on for the new sign-in with rounds of its own", async () => {
    const t = setup();
    await t.signIn();
    await t.p.syncer.runAll({ now: NOW, firstDays: 10 });
    t.signInDuring(3, "sub-2");
    await t.p.syncer.run({ now: NOW + 900, firstDays: 10 });

    // Act: the account of the new sign-in, read by its own rounds.
    t.account.user = "222";
    t.account.has = { weight: [NOW + 200] };
    t.signInDuring(0, "sub-2");
    const r = await t.p.syncer.runAll({ now: NOW + 1800, firstDays: 10 });

    // Assert: only its readings are there.
    expect(r.errors).toEqual({});
    expect(t.store.samples("weight").map((x) => [x.t, x.v])).toEqual([[NOW + 200, 80]]);
    expect(t.store.points("sleep")).toEqual([]);
  });
});
