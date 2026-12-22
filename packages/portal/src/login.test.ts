import { HealthClient, LoginRequired, type TokenSet } from "@dincharya/google-health";
import { describe, expect, it } from "vitest";
import { createPersonApp, type PersonContext } from "./person.ts";
import { AccountApi, DAY, idToken, memoryStore, memoryTokens, OAUTH, taken } from "./testing.ts";
import { Tokens } from "./tokens.ts";

const NOW = Date.parse("2026-11-27T12:00:00Z") / 1000;
const TOKEN: TokenSet = { access_token: "A", refresh_token: "R", expires_at: NOW + 3600 };

/** A person with a working OAuth client, a Google stand-in, and a way to sign in as in the browser. */
function person(api: AccountApi, over: Partial<PersonContext> = {}) {
  const store = memoryStore();
  const tokens = memoryTokens();
  let granted = 0;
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
      id_token: idToken("sub-1"),
    }),
    ...over,
  });
  const call = (method: string, path: string, headers: Record<string, string> = {}) =>
    p.app.request(path, { method, headers: { ...taken(), ...headers } });
  /** Signs in to Google through the portal's own two steps. */
  const signIn = async (headers: Record<string, string> = {}) => {
    const { url } = (await (await call("POST", "/api/login", headers)).json()) as { url: string };
    const state = new URL(url).searchParams.get("state") ?? "";
    return call("GET", `/oauth/callback?code=c&state=${state}`, headers);
  };
  const status = async () =>
    (await (await call("GET", "/api/status")).json()) as {
      login: { connected: boolean; needsLogin?: boolean };
      sync: { running: boolean; errors: Record<string, string> };
      lastSync: { errors: Record<string, string> } | null;
    };
  return { p, store, tokens, call, signIn, status };
}

describe("credentials", () => {
  it("does not let a refresh that ends after a new login overwrite the new credentials", async () => {
    // Arrange: a token that needs a refresh, and a refresh that waits.
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW + 30, gen: "one" });
    let gen = "one";
    let finish: (v: Record<string, unknown>) => void = () => {};
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => gen,
      () => new Promise((resolve) => (finish = resolve)),
    );
    const asked = tokens.accessToken(() => NOW).catch((e: Error) => e);

    // Act: a new sign-in is settled and its credentials saved; then the old refresh comes back.
    gen = "two";
    kept.write({ access_token: "NEW", refresh_token: "R2", expires_at: NOW + 3600, gen: "two" });
    finish({ access_token: "OLD-REFRESHED", expires_in: 3600 });
    const result = await asked;

    // Assert: the new credentials stand, and the old caller gets no token.
    expect(kept.token).toEqual({
      access_token: "NEW",
      refresh_token: "R2",
      expires_at: NOW + 3600,
      gen: "two",
    });
    expect(result).toBeInstanceOf(LoginRequired);
    expect(await tokens.accessToken(() => NOW)).toBe("NEW");
  });

  it("keeps the refresh of a newer sign-in apart from one of an older sign-in that is still on its way", async () => {
    // Arrange: both sign-ins have a token that needs a refresh; each refresh waits.
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW + 30, gen: "one" });
    let gen = "one";
    const answers: Array<(v: Record<string, unknown>) => void> = [];
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => gen,
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const first = tokens.accessToken(() => NOW).catch((e: Error) => e);
    gen = "two";
    kept.write({ access_token: "NEW", refresh_token: "R2", expires_at: NOW + 30, gen: "two" });
    const second = tokens.accessToken(() => NOW);
    expect(answers).toHaveLength(2);

    // Act: the old refresh ends first, then the new one.
    answers[0]?.({ access_token: "OLD-REFRESHED", expires_in: 3600 });
    expect(await first).toBeInstanceOf(LoginRequired);
    const third = tokens.accessToken(() => NOW);
    answers[1]?.({ access_token: "NEW-REFRESHED", expires_in: 3600 });

    // Assert: the new sign-in's callers share its one refresh, and its result is saved.
    expect(await Promise.all([second, third])).toEqual(["NEW-REFRESHED", "NEW-REFRESHED"]);
    expect(answers).toHaveLength(2);
    expect(kept.token).toMatchObject({ access_token: "NEW-REFRESHED", refresh_token: "R2", gen: "two" });
  });

  it("saves a refresh only over the very credentials it started from", async () => {
    // Arrange: a refresh on its way. Meanwhile the saved credentials are replaced by others of
    // the same sign-in with another refresh token (another process got there first).
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW + 30, gen: "one" });
    let finish: (v: Record<string, unknown>) => void = () => {};
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => "one",
      () => new Promise((resolve) => (finish = resolve)),
    );
    const asked = tokens.accessToken(() => NOW);
    const other = { access_token: "OTHER", refresh_token: "R-other", expires_at: NOW + 3600, gen: "one" };
    kept.write(other);

    // Act
    finish({ access_token: "MINE", expires_in: 3600 });

    // Assert: the caller has a token of this sign-in to work with; what is saved is untouched.
    expect(await asked).toBe("MINE");
    expect(kept.token).toEqual(other);
  });

  it("notes a refusal only against the very credentials that were refused", async () => {
    // Arrange: a refresh that Google will refuse; before it does, the saved credentials are
    // replaced by others of the same sign-in.
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW + 30, gen: "one" });
    let refuse: (e: Error) => void = () => {};
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => "one",
      () => new Promise((_resolve, reject) => (refuse = reject)),
    );
    const asked = tokens.accessToken(() => NOW).catch((e: Error) => e);
    const other = { access_token: "OTHER", refresh_token: "R-other", expires_at: NOW + 3600, gen: "one" };
    kept.write(other);

    // Act
    refuse(new LoginRequired("Google refused the saved login."));

    // Assert
    expect(await asked).toBeInstanceOf(LoginRequired);
    expect(kept.token).toEqual(other);
  });

  it("does not let a caller with newer credentials join the refresh of older ones", async () => {
    // Arrange: a refresh of the credentials with refresh token R is on its way.
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW + 30, gen: "one" });
    const asked: Array<{ token: string; answer: (v: Record<string, unknown>) => void }> = [];
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => "one",
      (_url, form) => new Promise((answer) => asked.push({ token: String(form.refresh_token), answer })),
    );
    const older = tokens.accessToken(() => NOW);

    // Act: the same sign-in gets other credentials, which need a refresh too; a second caller asks.
    kept.write({ access_token: "A2", refresh_token: "R2", expires_at: NOW + 30, gen: "one" });
    const newer = tokens.accessToken(() => NOW);
    expect(asked.map((a) => a.token)).toEqual(["R", "R2"]);
    asked[1]?.answer({ access_token: "FROM-R2", expires_in: 3600 });
    asked[0]?.answer({ access_token: "FROM-R", expires_in: 3600 });

    // Assert: each caller has the token of the credentials it held; the newer ones are saved.
    expect(await newer).toBe("FROM-R2");
    expect(await older).toBe("FROM-R");
    expect(kept.token).toMatchObject({ access_token: "FROM-R2", refresh_token: "R2", gen: "one" });
  });

  it("keeps the login when a refresh fails for another reason than a refusal", async () => {
    const saved = { ...TOKEN, expires_at: NOW + 30, gen: "one" };
    const kept = memoryTokens({ ...saved });
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => "one",
      async () => {
        throw new Error("token request failed: http 503");
      },
    );
    await expect(tokens.accessToken(() => NOW)).rejects.toThrow("http 503");
    expect(kept.token).toEqual(saved);
    expect(tokens.status(NOW)).toMatchObject({ connected: true, needsLogin: false, account: "one" });
  });

  it("does not note a refusal against the credentials of a newer sign-in", async () => {
    // Arrange: a refresh of the first sign-in's token that Google will refuse, still on its way.
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW + 30, gen: "one" });
    let gen = "one";
    let refuse: (e: Error) => void = () => {};
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => gen,
      () => new Promise((_resolve, reject) => (refuse = reject)),
    );
    const asked = tokens.accessToken(() => NOW).catch((e: Error) => e);

    // Act: the person signs in again; then the refusal of the old token arrives.
    gen = "two";
    kept.write({ access_token: "NEW", refresh_token: "R2", expires_at: NOW + 3600, gen: "two" });
    refuse(new LoginRequired("Google refused the saved login."));

    // Assert: the new sign-in is not marked as refused.
    expect(await asked).toBeInstanceOf(LoginRequired);
    expect(kept.token?.needs_login).toBeUndefined();
    expect(tokens.status(NOW)).toMatchObject({ connected: true, needsLogin: false });
  });

  it("refreshes once for callers that ask together, and says when no login is saved", async () => {
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW + 30 });
    let refreshes = 0;
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => "first",
      async () => {
        refreshes++;
        return { access_token: "B", expires_in: 3600 };
      },
    );
    expect(await Promise.all([tokens.accessToken(() => NOW), tokens.accessToken(() => NOW)])).toEqual([
      "B",
      "B",
    ]);
    expect(refreshes).toBe(1);
    // A token saved before sign-ins had names is of the generation "first", and stays so.
    expect(kept.token).toMatchObject({ access_token: "B", gen: "first" });
    kept.token = null;
    await expect(tokens.accessToken(() => NOW)).rejects.toThrow("No Google login saved");
    expect(tokens.status(NOW)).toEqual({
      connected: false,
      refreshExpiresAt: null,
      daysLeft: null,
      needsLogin: false,
      account: null,
    });
  });

  it("shows a person as not connected once Google has refused the saved login", async () => {
    // Arrange: a token with no recorded end of its refresh token, which Google now refuses.
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW - 10 });
    let gen = "first";
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => gen,
      async () => {
        throw new LoginRequired("Google refused the saved login.");
      },
    );
    expect(tokens.status(NOW).connected).toBe(true);

    // Act
    await expect(tokens.accessToken(() => NOW)).rejects.toBeInstanceOf(LoginRequired);

    // Assert: reconnect needed, and no further request is made for it.
    expect(tokens.status(NOW)).toMatchObject({ connected: false, needsLogin: true });
    await expect(tokens.accessToken(() => NOW)).rejects.toThrow("Sign in again");
    // A new sign-in clears it.
    gen = "next";
    kept.write({ ...TOKEN, gen: "next" });
    expect(tokens.status(NOW)).toMatchObject({ connected: true, needsLogin: false });
  });

  it("gives up a request at once when the login is refused, without counting it as a network failure", async () => {
    // Arrange
    const waits: number[] = [];
    let sent = 0;
    const api = new HealthClient({
      token: async () => {
        throw new LoginRequired("Google refused the saved login.");
      },
      fetch: (async () => {
        sent++;
        return Response.json({});
      }) as unknown as typeof fetch,
      sleep: async (ms) => void waits.push(ms),
    });

    // Act
    const err = await api.request("GET", "https://h/x").catch((e: unknown) => e);

    // Assert
    expect(err).toBeInstanceOf(LoginRequired);
    expect(waits).toEqual([]);
    expect(sent).toBe(0);
  });

  it("stops a round at once when the login is refused, and shows the person as not connected", async () => {
    // Arrange: a signed-in person whose access token has ended and whose refresh Google refuses.
    const api = new AccountApi("111", { sleep: [NOW - DAY] });
    const store = memoryStore();
    const kept = memoryTokens({ ...TOKEN, expires_at: NOW - 10 });
    let refreshes = 0;
    const p = createPersonApp({
      id: "me",
      store,
      tokens: kept,
      oauth: OAUTH,
      basePath: "",
      clock: () => NOW * 1000,
      post: async () => {
        refreshes++;
        throw new LoginRequired(
          "Google refused the saved login. In Testing status it ends after 7 days. Sign in again.",
        );
      },
      // The stand-in asks for a token before each request, as the real client does.
      api: {
        points: (dt, start, end) => {
          const inner = api.points(dt, start, end);
          return (async function* () {
            await p.tokens.accessToken(() => NOW);
            yield* inner;
          })();
        },
        dailyRollUp: async () => {
          await p.tokens.accessToken(() => NOW);
          return {};
        },
      },
    });

    // Act
    const r = await p.syncer.runAll({ now: NOW, firstDays: 30 });

    // Assert: one refusal ends the round; no other type and no totals are tried.
    expect(refreshes).toBe(1);
    expect(r.more).toBe(false);
    expect(Object.keys(r.errors)).toHaveLength(1);
    expect(Object.values(r.errors)[0]).toContain("Sign in again");
    const status = (await (await p.app.request("/api/status")).json()) as {
      login: { connected: boolean; needsLogin: boolean };
      sync: { running: boolean };
    };
    expect(status.login).toMatchObject({ connected: false, needsLogin: true });
    expect(status.sync.running).toBe(false);
    expect(p.summary().connected).toBe(false);
  });

  it("closes a round that was under way when the credentials are gone before its next tick", async () => {
    // Arrange: a round stopped by its budget.
    const api = new AccountApi("111", { sleep: [NOW - DAY], weight: [NOW - 5 * DAY] });
    const { p, store, tokens, signIn, status } = person(api);
    await signIn();
    const first = await p.syncer.run({ now: NOW, firstDays: 300, budget: { requests: 3 } });
    expect(first.more).toBe(true);
    expect((await status()).sync.running).toBe(true);

    // Act: Google ends the login (as after seven days in Testing status); then the next tick comes.
    tokens.write({ ...(tokens.token as TokenSet), needs_login: true });
    const shown = await status();
    const sent = api.requests;
    const next = await p.syncer.run({});

    // Assert: the round is not shown as running, the tick sends nothing and closes the round.
    expect(shown.sync.running).toBe(false);
    expect(next.more).toBe(false);
    expect(api.requests).toBe(sent);
    expect(store.get("syncRound")).toBeNull();
    expect((await status()).lastSync?.errors.login).toContain("sign in");
  });

  it("checks the state and the user of Google's redirect before anything else, also when it brings an error", async () => {
    // Arrange: one user starts a sign-in.
    const api = new AccountApi("111", {});
    const { call, tokens } = person(api, { user: (req: Request) => req.headers.get("x-test-user") });
    const mine = { "x-test-user": "alex@example.com" };
    const start = await call("POST", "/api/login", mine);
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state");

    // Act: redirects that say "consent refused": with a state nobody started, with no state, and
    // from another user with the right state.
    const stray = await call(
      "GET",
      "/oauth/callback?error=access_denied&state=me.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      mine,
    );
    const bare = await call("GET", "/oauth/callback?error=access_denied", mine);
    const other = await call("GET", `/oauth/callback?error=access_denied&state=${state}`, {
      "x-test-user": "maya@example.com",
    });

    // Assert: none of them is taken as the answer to this sign-in.
    expect(stray.status).toBe(400);
    expect(bare.status).toBe(400);
    expect(other.status).toBe(403);
    // A redirect of the right sign-in that brings neither a code nor an error is not one.
    expect((await call("GET", `/oauth/callback?state=${state}`, mine)).status).toBe(400);
    // The user who started it gets the refusal shown in Settings, and can still try again.
    const refused = await call("GET", `/oauth/callback?error=access_denied&state=${state}`, mine);
    expect(refused.status).toBe(302);
    expect(refused.headers.get("location")).toBe("/settings?person=me&login=access_denied");
    expect(tokens.token).toBeNull();
  });

  it("lets only the user who started a Google sign-in finish it", async () => {
    // Arrange: the cloud names the signed-in user of each request.
    const api = new AccountApi("111", {});
    let exchanged = 0;
    const { call, tokens } = person(api, {
      user: (req: Request) => req.headers.get("x-test-user"),
      post: async () => {
        exchanged++;
        return { access_token: "A", refresh_token: "R", expires_in: 3600, id_token: idToken("sub-1") };
      },
    });
    const start = await call("POST", "/api/login", { "x-test-user": "alex@example.com" });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state");

    // Act: another signed-in user, and a request that names nobody, bring the redirect back.
    const other = await call("GET", `/oauth/callback?code=c&state=${state}`, {
      "x-test-user": "maya@example.com",
    });
    const nobody = await call("GET", `/oauth/callback?code=c&state=${state}`);

    // Assert: refused before the code is used; then the right user finishes it.
    expect(other.status).toBe(403);
    expect(nobody.status).toBe(403);
    expect(exchanged).toBe(0);
    expect(tokens.token).toBeNull();
    const mine = await call("GET", `/oauth/callback?code=c&state=${state}`, {
      "x-test-user": "alex@example.com",
    });
    expect(mine.status).toBe(302);
    expect(exchanged).toBe(1);
    expect(tokens.token).not.toBeNull();
  });
});
