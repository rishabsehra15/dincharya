import { describe, expect, it, vi } from "vitest";
import {
  ApiError,
  buildAuthUrl,
  buildFilter,
  DATA_TYPES,
  exchangeCode,
  fieldOf,
  googleSub,
  HealthClient,
  LoginRequired,
  NoAccount,
  parseClientFile,
  parseRedirect,
  pkceChallenge,
  postForm,
  RequestLimit,
  refresh,
  SCOPES,
  snakeOf,
  stamp,
} from "./index.ts";

const T0 = 1_700_000_000 - (1_700_000_000 % 86_400); // 2023-11-14T00:00:00Z

describe("data types", () => {
  it("names the union field and filter prefix", () => {
    expect(fieldOf(DATA_TYPES.dailyHeartRateVariability)).toBe("dailyHeartRateVariability");
    expect(fieldOf(DATA_TYPES.dailyVo2Max)).toBe("dailyVo2Max");
    expect(snakeOf(DATA_TYPES.heartRate)).toBe("heart_rate");
  });

  it("builds filters per kind", () => {
    expect(buildFilter(DATA_TYPES.heartRate, T0, T0 + 86_400)).toBe(
      'heart_rate.sample_time.physical_time >= "2023-11-14T00:00:00Z" AND heart_rate.sample_time.physical_time < "2023-11-15T00:00:00Z"',
    );
    expect(buildFilter(DATA_TYPES.steps, T0, T0 + 60)).toContain(
      'steps.interval.start_time >= "2023-11-14T00:00:00Z"',
    );
    expect(buildFilter(DATA_TYPES.dailyVo2Max, T0, T0 + 3600)).toBe(
      'daily_vo2_max.date >= "2023-11-14" AND daily_vo2_max.date < "2023-11-16"',
    );
    expect(buildFilter(DATA_TYPES.sleep, T0, T0 + 86_400)).toContain(
      'sleep.interval.end_time >= "2023-11-14T00:00:00Z"',
    );
    expect(buildFilter(DATA_TYPES.exercise, T0, T0 + 86_400)).toBe(
      'exercise.interval.civil_start_time >= "2023-11-13" AND exercise.interval.civil_start_time < "2023-11-17"',
    );
  });
});

describe("oauth", () => {
  it("parses both client kinds and rejects others", () => {
    expect(
      parseClientFile({
        installed: { client_id: "c", client_secret: "s", redirect_uris: ["http://localhost"] },
      }),
    ).toEqual({ clientId: "c", clientSecret: "s", redirectUris: ["http://localhost"] });
    expect(parseClientFile({ web: { client_id: "c", client_secret: "s" } }).redirectUris).toEqual([]);
    expect(() => parseClientFile({})).toThrow("not a Google OAuth client file");
  });

  it("builds an offline PKCE consent URL with read-only scopes", async () => {
    const challenge = await pkceChallenge("verifier");
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const q = new URL(
      buildAuthUrl({ clientId: "c", redirectUri: "http://127.0.0.1:1/cb", state: "st", challenge }),
    ).searchParams;
    expect(q.get("access_type")).toBe("offline");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("scope")?.split(" ")).toEqual([...SCOPES]);
    // "openid" comes first and gives no access to data; every other scope is read-only.
    expect(SCOPES[0]).toBe("openid");
    expect(SCOPES.slice(1).every((s) => s.endsWith(".readonly"))).toBe(true);
    expect(SCOPES).toHaveLength(4);
  });

  /** Text as base64url, as the parts of an ID token are written. */
  const b64url = (text: string) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(text)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
  /** An ID token as the token endpoint sends it: three parts, the claims in the middle one. */
  const idToken = (claims: Record<string, unknown>) => `e30.${b64url(JSON.stringify(claims))}.c2ln`;
  const CLAIMS = {
    iss: "https://accounts.google.com",
    aud: "cid",
    exp: 2000,
    sub: "10769150350006150715113082367",
  };

  it("reads the Google account of a sign-in from the ID token of the token endpoint", () => {
    expect(googleSub(idToken(CLAIMS), "cid", 1000)).toBe("10769150350006150715113082367");
    // Google names itself in two ways.
    expect(googleSub(idToken({ ...CLAIMS, iss: "accounts.google.com" }), "cid", 1000)).toBe(CLAIMS.sub);
    // Claims with characters that base64url writes as "-" and "_" are read too.
    const odd = { ...CLAIMS, name: "J\u00fcrgen ~~~???>>>" };
    expect(idToken(odd)).toMatch(/[-_]/);
    expect(googleSub(idToken(odd), "cid", 1000)).toBe(CLAIMS.sub);
  });

  it("takes no account from an ID token that is not Google's, not for this client, ended or empty", () => {
    const refused: Array<[unknown, string]> = [
      [idToken({ ...CLAIMS, iss: "https://accounts.example.com" }), "not from Google"],
      [idToken({ ...CLAIMS, aud: "another-client" }), "another application"],
      [idToken({ ...CLAIMS, exp: 1000 }), "has ended"],
      [idToken({ ...CLAIMS, exp: "2000" }), "has ended"],
      [idToken({ ...CLAIMS, sub: "" }), "names no account"],
      [idToken({ ...CLAIMS, sub: 42 }), "names no account"],
      [idToken({ iss: CLAIMS.iss, aud: "cid", exp: 2000 }), "names no account"],
      [undefined, "no ID token"],
      ["one-part-only", "no ID token"],
      ["a.%%%.c", "no ID token"],
      [`a.${b64url("[1,")}.c`, "no ID token"],
    ];
    for (const [token, why] of refused) {
      const call = () => googleSub(token, "cid", 1000);
      expect(call, String(token).slice(0, 30)).toThrow(NoAccount);
      expect(call, String(token).slice(0, 30)).toThrow(why);
    }
  });

  it("exchanges a code for the credentials and the account, and for nothing when Google names no account", async () => {
    const client = { clientId: "cid", clientSecret: "sec", redirectUris: [] };
    const answer = { access_token: "A", refresh_token: "R", expires_in: 3600, id_token: idToken(CLAIMS) };
    const post = vi.fn(async () => answer);

    const got = await exchangeCode(client, "the-code", "http://127.0.0.1:1/cb", "verifier", post, () => 1000);

    expect(got).toEqual({
      sub: CLAIMS.sub,
      token: { access_token: "A", refresh_token: "R", expires_at: 4600 },
    });
    expect(post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        grant_type: "authorization_code",
        code: "the-code",
        code_verifier: "verifier",
      }),
    );
    const { id_token: _none, ...bare } = answer;
    await expect(
      exchangeCode(
        client,
        "c",
        "http://127.0.0.1:1/cb",
        "v",
        async () => bare,
        () => 1000,
      ),
    ).rejects.toThrow(NoAccount);
  });

  it("checks the end of the ID token at the time the exchange finished, not when it began", async () => {
    // Arrange: the ID token ends at 2000. The exchange begins at 1000 and its answer comes at 2500.
    const client = { clientId: "cid", clientSecret: "sec", redirectUris: [] };
    let now = 1000;
    const slow = async () => {
      now = 2500;
      return { access_token: "A", refresh_token: "R", expires_in: 3600, id_token: idToken(CLAIMS) };
    };

    // Act and assert: the token has ended by the time it is read.
    await expect(exchangeCode(client, "c", "http://127.0.0.1:1/cb", "v", slow, () => now)).rejects.toThrow(
      "has ended",
    );
    // An answer that comes in time is taken, and the access token counts from when it was asked for.
    now = 1000;
    const quick = async () => {
      now = 1900;
      return { access_token: "A", refresh_token: "R", expires_in: 3600, id_token: idToken(CLAIMS) };
    };
    expect(await exchangeCode(client, "c", "http://127.0.0.1:1/cb", "v", quick, () => now)).toMatchObject({
      sub: CLAIMS.sub,
      token: { expires_at: 4600 },
    });
  });

  it("checks state and errors in the redirect", () => {
    expect(parseRedirect("/cb?state=st&code=4/abc", "st")).toBe("4/abc");
    expect(() => parseRedirect("/cb?state=x&code=c", "st")).toThrow("state mismatch");
    expect(() => parseRedirect("/cb?error=access_denied&state=st", "st")).toThrow("access_denied");
    expect(() => parseRedirect("/cb?state=st", "st")).toThrow("no authorization code");
  });

  it("stamps tokens and keeps the refresh token on refresh", async () => {
    const first = stamp(
      { access_token: "A", refresh_token: "R", expires_in: 3599, refresh_token_expires_in: 604_799 },
      100,
    );
    expect(first).toMatchObject({
      access_token: "A",
      refresh_token: "R",
      expires_at: 3699,
      refresh_expires_at: 604_899,
    });
    const post = vi.fn(async () => ({ access_token: "B", expires_in: 3600 }));
    const next = await refresh({ clientId: "c", clientSecret: "s", redirectUris: [] }, first, post, 200);
    expect(post).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ grant_type: "refresh_token", refresh_token: "R" }),
    );
    expect(next).toMatchObject({
      access_token: "B",
      refresh_token: "R",
      expires_at: 3800,
      refresh_expires_at: 604_899,
    });
    expect(() => stamp({ access_token: "A" }, 0)).toThrow("no refresh token");
  });

  it("maps invalid_grant to LoginRequired", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = vi.fn(
      async () => new Response('{"error":"invalid_grant"}', { status: 400 }),
    ) as typeof fetch;
    try {
      await expect(postForm("https://t.example/token", {})).rejects.toBeInstanceOf(LoginRequired);
      globalThis.fetch = vi.fn(
        async () => new Response('{"error":"invalid_client","error_description":"bad"}', { status: 401 }),
      ) as typeof fetch;
      await expect(postForm("https://t.example/token", {})).rejects.toThrow("invalid_client: bad");
    } finally {
      globalThis.fetch = real;
    }
  });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("client", () => {
  it("follows pages and uses the reconcile method", async () => {
    const urls: string[] = [];
    const pages = [
      json({ dataPoints: [{ a: 1 }, { a: 2 }], nextPageToken: "t1" }),
      json({ dataPoints: [{ a: 3 }] }),
    ];
    const api = new HealthClient({
      token: async () => "tok",
      fetch: (async (u: string) => {
        urls.push(u);
        return pages.shift();
      }) as unknown as typeof fetch,
    });
    const got = [];
    for await (const p of api.points(DATA_TYPES.steps, T0, T0 + 86_400, { method: "reconcile" })) got.push(p);
    expect(got).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
    expect(urls[0]).toContain("/dataTypes/steps/dataPoints:reconcile?");
    expect(urls[1]).toContain("pageToken=t1");
  });

  it("retries rate limits and server errors, then succeeds", async () => {
    const waits: number[] = [];
    const replies = [json({}, 429), json({}, 503), json({ ok: true })];
    const api = new HealthClient({
      token: async () => "tok",
      fetch: (async () => replies.shift()) as unknown as typeof fetch,
      sleep: async (ms) => void waits.push(ms),
    });
    await expect(api.request("GET", "https://h/x")).resolves.toEqual({ ok: true });
    expect(waits).toEqual([2000, 4000]);
  });

  it("raises client errors with the API message and without the query", async () => {
    const api = new HealthClient({
      token: async () => "tok",
      fetch: (async () =>
        json({ error: { message: "insufficient scopes" } }, 403)) as unknown as typeof fetch,
    });
    const err = (await api
      .request("GET", "https://h/v4/x?filter=secret")
      .catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe("HTTP 403 for https://h/v4/x: insufficient scopes");
  });

  it("counts every request sent, retries too, and stops at its allowance without sending", async () => {
    // Arrange: a first reply that is retried, then good replies.
    const replies = [json({}, 503), json({ ok: 1 }), json({ ok: 2 }), json({ ok: 3 })];
    let sent = 0;
    const api = new HealthClient({
      token: async () => "tok",
      fetch: (async () => {
        sent++;
        return replies.shift();
      }) as unknown as typeof fetch,
      sleep: async () => {},
    });
    api.allow(3);

    // Act: two calls use three requests; the third call has none left.
    await api.request("GET", "https://h/a");
    await api.request("GET", "https://h/b");
    const err = await api.request("GET", "https://h/c?x=1").catch((e: unknown) => e);

    // Assert
    expect(api.requests).toBe(3);
    expect(sent).toBe(3);
    expect(err).toBeInstanceOf(RequestLimit);
    expect((err as Error).message).toBe("request limit reached before https://h/c");
    // A new allowance lets it go on.
    api.allow(Number.POSITIVE_INFINITY);
    await expect(api.request("GET", "https://h/c")).resolves.toEqual({ ok: 3 });
  });

  it("gives up after the last attempt on network errors", async () => {
    const api = new HealthClient({
      token: async () => "tok",
      fetch: (async () => {
        throw new Error("reset");
      }) as unknown as typeof fetch,
      sleep: async () => {},
      attempts: 3,
    });
    await expect(api.request("GET", "https://h/x")).rejects.toThrow("network error: reset");
  });
});
