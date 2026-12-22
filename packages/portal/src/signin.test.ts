import { describe, expect, it } from "vitest";
import { createPersonApp } from "./person.ts";
import { AccountApi, DAY, idToken, memoryStoreWithDump, memoryTokens, OAUTH, taken } from "./testing.ts";

const NOW = Date.parse("2026-11-27T12:00:00Z") / 1000;

/**
 * A person whose Google sign-ins are under the test's control: each token exchange is answered
 * when the test says so, with the account (`sub`) the test gives.
 */
function person() {
  const { store, dump } = memoryStoreWithDump();
  const tokens = memoryTokens();
  const api = new AccountApi("111", {});
  /** Token exchanges that are on their way, oldest first: each is answered by calling it. */
  const waiting: Array<(answer: Record<string, unknown>) => void> = [];
  let hold = false;
  let nextSub: string | null = "sub-1";
  let n = 0;
  const answer = (sub: string | null) => ({
    access_token: `A${++n}`,
    refresh_token: `R${n}`,
    expires_in: 3600,
    id_token: idToken(sub),
  });
  const p = createPersonApp({
    id: "me",
    store,
    tokens,
    oauth: OAUTH,
    basePath: "",
    api,
    clock: () => NOW * 1000,
    requestSync: () => {},
    post: (_url, form) =>
      form.grant_type !== "authorization_code" || !hold
        ? Promise.resolve(answer(nextSub))
        : new Promise((resolve) => waiting.push(resolve)),
  });
  const call = (method: string, path: string) => p.app.request(path, { method, headers: taken() });
  const start = async () => {
    const { url } = (await (await call("POST", "/api/login")).json()) as { url: string };
    return new URL(url).searchParams.get("state") ?? "";
  };
  const back = (state: string) => call("GET", `/oauth/callback?code=c&state=${state}`);
  const status = async () =>
    (await (await call("GET", "/api/status")).json()) as {
      login: { connected: boolean; needsLogin: boolean };
      sync: { running: boolean };
      lastSync: unknown;
    };
  return {
    p,
    store,
    dump,
    tokens,
    api,
    start,
    back,
    status,
    answer,
    waiting,
    holdExchanges: (on: boolean) => {
      hold = on;
    },
    as: (sub: string | null) => {
      nextSub = sub;
    },
    signIn: async (sub: string | null = "sub-1") => {
      nextSub = sub;
      return back(await start());
    },
  };
}

describe("a Google sign-in", () => {
  it("does nothing when its token exchange finishes after a newer sign-in", async () => {
    // Arrange: sign-in A is on its way to Google when the person starts and finishes sign-in B.
    const t = person();
    t.holdExchanges(true);
    const a = t.back(await t.start());
    await new Promise((r) => setTimeout(r, 0));
    expect(t.waiting).toHaveLength(1);
    t.holdExchanges(false);
    expect((await t.signIn("sub-B")).status).toBe(302);
    const afterB = { tokens: structuredClone(t.tokens.token), store: t.dump() };
    expect(afterB.tokens?.access_token).toBeDefined();

    // Act: now Google answers sign-in A.
    t.waiting[0]?.(t.answer("sub-A"));
    const late = await a;

    // Assert: A is refused, and neither the credentials nor anything in the store has changed.
    expect(late.status).toBe(400);
    expect(t.tokens.token).toEqual(afterB.tokens);
    expect(t.dump()).toEqual(afterB.store);
    expect((await t.status()).login.connected).toBe(true);
  });
});

describe("history that appears later", () => {
  it("reads a type that has never had a record from the beginning again once a day", async () => {
    // Arrange: a first sync of an account with no record at all.
    const t = person();
    await t.signIn();
    let now = NOW;
    await t.p.syncer.runAll({ now, firstDays: 30 });
    expect(t.store.samples("weight")).toEqual([]);

    // Act: a weight that is 20 days old appears (a scale linked later). The rounds go on, one
    // each quarter of an hour, for a little more than a day.
    t.api.has = { weight: [NOW - 20 * DAY] };
    let rounds = 0;
    for (; rounds < 100 && t.store.samples("weight").length === 0; rounds++) {
      now += 900;
      await t.p.syncer.runAll({ now, firstDays: 30 });
    }

    // Assert: it was found without a new sign-in, within a day's rounds, not at once and not never.
    expect(t.store.samples("weight").map((r) => r.t)).toEqual([NOW - 20 * DAY]);
    expect(rounds).toBeGreaterThan(1);
    expect(rounds).toBeLessThanOrEqual(97);
  });
});
