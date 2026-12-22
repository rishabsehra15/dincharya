import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PeopleList, PersonExport } from "@dincharya/portal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aliasTarget, isApiPath, stripBase } from "./base.ts";
import type { DurableState, Env } from "./env.ts";
import worker, { asPage, authenticate, PersonDO, PortalDO } from "./index.ts";
import { MORE_MS, SYNC_EVERY_MS } from "./person-do.ts";
import { fakeNamespace, idToken } from "./testing/fakes.ts";

const OWNER = "owner@example.com";
const MAYA = { name: "Maya", birthDate: "1996-01-02", sex: "female" as const, heightCm: 160 };

/** The Worker with its two kinds of object, on Node stand-ins, reached as wrangler dev reaches it. */
function setup(vars: Partial<Env> = {}) {
  // Most tests serve the portal under a base path, the harder case; production serves it at the root.
  const env = {
    DEV_USER: OWNER,
    OWNER_EMAILS: OWNER,
    ORIGINS: "http://localhost:8787",
    BASE_PATH: "/health",
    ...vars,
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
  const json = async <T>(res: Response | Promise<Response>) => (await (await res).json()) as T;
  return { env, person, portal, call, json };
}

// No test may reach the network: a request that is not answered by a test's own stand-in fails.
beforeEach(() =>
  vi.stubGlobal("fetch", async (input: unknown) => {
    throw new Error(`unexpected network request to ${String(input).split("?")[0]}`);
  }),
);
afterEach(() => vi.unstubAllGlobals());

describe("the portal's own address", () => {
  const own = { DEV_USER: undefined, ORIGINS: "https://dincharya.example.com", BASE_PATH: "" };
  const home = { ...own, ALIAS_PATH: "/health" };

  it("says so when it is asked at an address that is not its own, and reads and sends nothing", async () => {
    const { env, portal } = setup(own);
    const res = await worker.fetch(new Request("https://example.com/health/api/people"), env);
    expect([res.status, await res.json()]).toEqual([
      421,
      { error: "This is not the address in ORIGINS, so nothing is served here.", kind: "WrongAddress" },
    ]);
    expect(portal.names()).toEqual([]);
  });

  it("takes an address in ORIGINS that was typed with a slash at its end", async () => {
    const { call, json } = setup({
      BASE_PATH: "",
      ORIGINS: "http://localhost:8787/",
      GOOGLE_CLIENT_ID: "cid",
      GOOGLE_CLIENT_SECRET: "sec",
    });
    const res = await call("POST", "/api/login", { headers: { origin: "http://localhost:8787" } });
    expect(res.status).toBe(200);
    const { url } = await json<{ url: string }>(res);
    expect(new URL(url).searchParams.get("redirect_uri")).toBe("http://localhost:8787/oauth/callback");
  });

  it("serves the API and the Google login at the root when there is no base path", async () => {
    const { call, json } = setup({ BASE_PATH: "", GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec" });
    expect((await call("GET", "/api/status")).status).toBe(200);
    expect((await call("GET", "/health/api/status")).status).toBe(404);
    const { url } = await json<{ url: string }>(call("POST", "/api/login"));
    expect(new URL(url).searchParams.get("redirect_uri")).toBe("http://localhost:8787/oauth/callback");
    // A refused consent comes back to the app's own Settings page, at the root.
    const state = new URL(url).searchParams.get("state");
    const back = await call("GET", `/oauth/callback?error=access_denied&state=${state}`);
    expect(back.headers.get("location")).toBe("/settings?person=me&login=access_denied");
  });

  it("sends a request for the website's old path on to the portal, and answers nothing itself", async () => {
    const { env, person, portal } = setup(home);
    const to = async (u: string) => {
      const res = await worker.fetch(new Request(u), env);
      return [res.status, res.headers.get("location")];
    };
    expect(await to("https://example.com/health")).toEqual([301, "https://dincharya.example.com/"]);
    expect(await to("https://example.com/health?date=2026-11-30")).toEqual([
      301,
      "https://dincharya.example.com/?date=2026-11-30",
    ]);
    expect(await to("https://example.com/health/sleep?date=2026-11-30")).toEqual([
      301,
      "https://dincharya.example.com/sleep?date=2026-11-30",
    ]);
    // An API path on the old address gets no data, only the way to the portal.
    expect(await to("https://example.com/health/api/people")).toEqual([
      301,
      "https://dincharya.example.com/api/people",
    ]);
    expect(portal.names()).toEqual([]);
    expect(person.names()).toEqual([]);
  });

  it("passes any other path on the website's address to the website untouched", async () => {
    // The route "example.com/health*" also takes paths such as "/healthy".
    const { env, portal } = setup(home);
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: Request) => {
      seen.push(input.url);
      return new Response("the website's own page");
    });
    const res = await worker.fetch(new Request("https://example.com/healthy-habits?x=1"), env);
    expect(await res.text()).toBe("the website's own page");
    expect(seen).toEqual(["https://example.com/healthy-habits?x=1"]);
    expect(portal.names()).toEqual([]);
  });

  it("serves no file of the web app without a login", async () => {
    const asked: string[] = [];
    const ASSETS = {
      fetch: async (req: Request) => {
        asked.push(new URL(req.url).pathname);
        return new Response("<html>app</html>", { headers: { "content-type": "text/html; charset=utf-8" } });
      },
    };
    // On the real address with no Access login: closed, and the files are not even read.
    const closed = setup({
      ...home,
      ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      ACCESS_AUD: "aud",
      ASSETS,
    });
    for (const path of ["/", "/sleep", "/assets/index.js", "/manifest.webmanifest"]) {
      const res = await worker.fetch(new Request(`https://dincharya.example.com${path}`), closed.env);
      expect(res.status, path).toBe(403);
    }
    expect(asked).toEqual([]);
    // Signed in (the development user on localhost): the page, with the portal's headers.
    const open = setup({ BASE_PATH: "", ASSETS });
    const page = await open.call("GET", "/sleep");
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("<html>app</html>");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(page.headers.get("cache-control")).toBe("private, no-cache");
    expect(asked).toEqual(["/sleep"]);
  });

  it("lets a browser keep a built file for good, but never the app's page", () => {
    const js = asPage(new Response("x", { headers: { "content-type": "text/javascript" } }), "/assets/a.js");
    expect(js.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    // A path under /assets/ that is no file gets the app's page: that answer must not be kept.
    const miss = asPage(
      new Response("<html>", { headers: { "content-type": "text/html" } }),
      "/assets/gone.js",
    );
    expect(miss.headers.get("cache-control")).toBe("private, no-cache");
    const icon = asPage(new Response("x", { headers: { "content-type": "image/png" } }), "/icon-192.png");
    expect(icon.headers.get("cache-control")).toBe("private, no-cache");
  });

  it("never takes the place to send a visitor from the request", () => {
    const origin = "https://dincharya.example.com";
    const target = aliasTarget(new URL("https://example.com/health//evil.example/x"), origin, "/health");
    expect(new URL(target).origin).toBe(origin);
    expect(aliasTarget(new URL("https://evil.example/health/a?b=1"), `${origin}/`, "/health")).toBe(
      `${origin}/a?b=1`,
    );
  });
});

describe("base path", () => {
  it("gives the path inside the portal, or null outside it", () => {
    expect(stripBase("/health/api/status", "/health")).toBe("/api/status");
    expect(stripBase("/health", "/health")).toBe("/");
    expect(stripBase("/health/", "/health")).toBe("/");
    expect(stripBase("/healthy/api/status", "/health")).toBeNull();
    expect(stripBase("/api/status", "/health")).toBeNull();
    expect(stripBase("/api/status", "")).toBe("/api/status");
    expect(isApiPath("/api/status")).toBe(true);
    expect(isApiPath("/oauth/callback")).toBe(true);
    expect(isApiPath("/apiary")).toBe(false);
    expect(isApiPath("/sleep")).toBe(false);
  });

  it("answers only the API under the base, and nothing outside it", async () => {
    const { call } = setup();
    expect((await call("GET", "/health/api/status")).status).toBe(200);
    expect((await call("GET", "/api/status")).status).toBe(404);
    expect((await call("GET", "/healthy/api/status")).status).toBe(404);
    expect((await call("GET", "/health/internal/summary")).status).toBe(404);
    expect((await call("GET", "/health/sleep")).status).toBe(404);
  });
});

describe("login gate", () => {
  const prod: Partial<Env> = { DEV_USER: undefined, ORIGINS: "https://example.com" };
  const at = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

  it("is closed while the Access settings are missing", async () => {
    for (const vars of [{}, { ACCESS_AUD: "aud" }, { ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com" }]) {
      const res = await authenticate(at("https://example.com/health/api/status"), {
        ...prod,
        ...vars,
      } as Env);
      expect(res).toBeInstanceOf(Response);
      expect((res as Response).status).toBe(503);
      expect(await (res as Response).json()).toMatchObject({ kind: "AccessNotSetUp" });
    }
  });

  it("refuses a request with no Access token, or with one that does not verify", async () => {
    const env = { ...prod, ACCESS_AUD: "aud", ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com" } as Env;
    const none = (await authenticate(at("https://example.com/health/api/status"), env)) as Response;
    expect(none.status).toBe(403);
    expect(await none.json()).toMatchObject({ kind: "AccessDenied" });
    const bad = (await authenticate(
      at("https://example.com/health/api/status", { "cf-access-jwt-assertion": "not-a-token" }),
      env,
    )) as Response;
    expect(bad.status).toBe(403);
    expect(((await bad.json()) as { error: string }).error).toContain("not a signed token");
  });

  it("stays closed when the team's keys cannot be reached", async () => {
    // Arrange: a token with a readable header; the network (see beforeEach) refuses the key request.
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const token = `${part({ alg: "RS256", kid: "k1" })}.${part({ email: "x@example.com" })}.c2ln`;
    const env = { ...prod, ACCESS_AUD: "aud", ACCESS_TEAM_DOMAIN: "unreachable.cloudflareaccess.com" } as Env;

    // Act
    const res = (await authenticate(
      at("https://example.com/health/api/status", { "cf-access-jwt-assertion": token }),
      env,
    )) as Response;

    // Assert
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ kind: "AccessUnavailable" });
  });

  it("takes the development user only for a request to localhost", async () => {
    const env = { DEV_USER: "Dev@Example.com" } as Env;
    expect(await authenticate(at("http://localhost:8787/health/api/status"), env)).toEqual({
      email: "dev@example.com",
    });
    expect(await authenticate(at("http://127.0.0.1:8787/health/api/status"), env)).toEqual({
      email: "dev@example.com",
    });
    // The same setting on the real host changes nothing: the request still needs the login.
    const real = (await authenticate(at("https://example.com/health/api/status"), env)) as Response;
    expect(real.status).toBe(503);
    const withAccess = (await authenticate(at("https://example.com/health/api/status"), {
      ...env,
      ACCESS_AUD: "aud",
      ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com",
    } as Env)) as Response;
    expect(withAccess.status).toBe(403);
  });

  it("is closed end to end on the real host without a login, and stores nothing", async () => {
    const { env, person, portal } = setup(prod);
    const res = await worker.fetch(new Request("https://example.com/health/api/people"), env);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(portal.names()).toEqual([]);
    expect(person.names()).toEqual([]);
  });

  it("ships a configuration with no development user, no workers.dev address and no preview addresses", () => {
    const text = readFileSync(join(import.meta.dirname, "../wrangler.example.jsonc"), "utf8");
    const config = JSON.parse(text.replace(/^\s*\/\/.*$/gm, "")) as {
      workers_dev: boolean;
      preview_urls: boolean;
      vars: Record<string, string>;
      routes: Array<{ pattern: string; custom_domain?: boolean; zone_name?: string }>;
      assets: { run_worker_first: boolean };
      observability: { enabled: boolean; redact_query_string: boolean };
    };
    expect(text).not.toContain("DEV_USER");
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    // One address of its own, and closed until its login is filled in.
    expect(config.routes).toEqual([{ pattern: "dincharya.example.com", custom_domain: true }]);
    expect(config.vars.ACCESS_AUD).toBe("");
    // The Worker runs for every request, so the login is checked before any file is served.
    expect(config.assets.run_worker_first).toBe(true);
    expect(config.vars.ORIGINS).toBe("https://dincharya.example.com");
    expect(config.vars.BASE_PATH).toBe("");
    expect(Object.keys(config.vars).sort()).toEqual([
      "ACCESS_AUD",
      "ACCESS_TEAM_DOMAIN",
      "BASE_PATH",
      "ORIGINS",
    ]);
    // The OAuth redirect carries a code and a state in its query string: they stay out of the logs.
    expect(config.observability).toEqual({ enabled: true, redact_query_string: true });
    // No secret value is written down: the Google client comes from `wrangler secret put`.
    expect(text).not.toMatch(/GOOGLE_CLIENT_(ID|SECRET)"\s*:/);
  });
});

describe("portal in the cloud", () => {
  it("starts with one person, adds another, and opens on the signed-in user's own page", async () => {
    const { call, json, person } = setup();
    expect(await json<PeopleList>(call("GET", "/health/api/people"))).toEqual({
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
      // An opaque word for the signed-in login, never its address.
      login: expect.stringMatching(/^[0-9a-f]{16}$/),
      canAdd: true,
      signedIn: { email: OWNER, owner: true },
    });

    const made = await call("POST", "/health/api/people", { body: { ...MAYA, email: OWNER } });

    expect(await made.json()).toEqual({ id: "maya" });
    const list = await json<PeopleList>(call("GET", "/health/api/people"));
    expect(list.people.map((p) => [p.id, p.name, p.tone])).toEqual([
      ["me", "Me", "p1"],
      ["maya", "Maya", "p2"],
    ]);
    expect(list.you).toBe("maya");
    expect(person.names().sort()).toEqual(["maya", "me"]);
    // The signed-in user is named by the Worker; a header from the browser does not change it.
    const spoof = await json<PeopleList>(
      call("GET", "/health/api/people", { headers: { "x-dincharya-user": "someone@example.com" } }),
    );
    expect(spoof.you).toBe("maya");
  });

  it("hands each request to its person and keeps their data apart", async () => {
    const { call, json } = setup();
    await call("POST", "/health/api/people", { body: MAYA });
    const status = (p?: string) =>
      json<{ person: string; profile: { name: string } }>(
        call("GET", "/health/api/status", p ? { person: p } : {}),
      );
    expect(await status()).toMatchObject({ person: "me", profile: { name: "Me" } });
    expect(await status("maya")).toMatchObject({ person: "maya", profile: { name: "Maya" } });

    const m = { date: "2026-11-30", site: "waist-mid", cm: 70 };
    expect((await call("POST", "/health/api/records/measurement", { person: "maya", body: m })).status).toBe(
      200,
    );
    const count = async (p?: string) =>
      (await json<{ measurements: unknown[] }>(call("GET", "/health/api/record", p ? { person: p } : {})))
        .measurements.length;
    expect(await count("maya")).toBe(1);
    expect(await count()).toBe(0);

    const together = await json<{ people: Array<{ id: string; tone: string }> }>(
      call("GET", "/health/api/together"),
    );
    expect(together.people.map((p) => [p.id, p.tone])).toEqual([
      ["me", "p1"],
      ["maya", "p2"],
    ]);
  });

  it("stores nothing for a person who was never added", async () => {
    const { call, person, env } = setup();
    await call("GET", "/health/api/people");

    const res = await call("GET", "/health/api/status", { person: "ghost" });

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ kind: "UnknownPerson" });
    // The portal did not even reach for the object.
    expect(person.names()).toEqual(["me"]);
    // An object reached directly under such an id answers the same and makes no table.
    const direct = await env.PERSON.get(env.PERSON.idFromName("ghost")).fetch(
      "https://person.internal/api/status",
    );
    expect(direct.status).toBe(404);
    expect((await env.PERSON.get("ghost").fetch("https://person.internal/internal/summary")).status).toBe(
      404,
    );
    // An alarm on such an object does nothing either.
    await person.object("ghost").alarm();
    expect(person.stateOf("ghost")?.tables()).toEqual([]);
    expect(person.stateOf("ghost")?.alarm()).toBeNull();
  });

  it("takes the portal's own calls to a person only from the portal", async () => {
    const { call, env, person } = setup();
    await call("GET", "/health/api/people");
    const me = env.PERSON.get(env.PERSON.idFromName("me"));

    // A request that came from a browser carries the public host, whatever its path.
    const outside = await me.fetch("http://localhost:8787/internal/summary");
    const takeover = await me.fetch("http://localhost:8787/internal/init", {
      method: "POST",
      body: JSON.stringify({ id: "me", profile: { name: "Intruder" } }),
    });
    const stranger = await env.PERSON.get("new-one").fetch("http://localhost:8787/internal/init", {
      method: "POST",
      body: JSON.stringify({ id: "new-one" }),
    });

    expect(outside.status).toBe(404);
    expect(takeover.status).toBe(404);
    expect(stranger.status).toBe(404);
    expect(person.stateOf("new-one")?.tables()).toEqual([]);
    // The portal's call is answered, and making a person twice changes nothing.
    expect((await me.fetch("https://person.internal/internal/summary")).status).toBe(200);
    expect((await me.fetch("https://person.internal/internal/unknown")).status).toBe(404);
    await me.fetch("https://person.internal/internal/init", {
      method: "POST",
      body: JSON.stringify({ id: "other", profile: { name: "Twice" } }),
    });
    expect(await (await me.fetch("https://person.internal/internal/summary")).json()).toMatchObject({
      name: "Me",
    });
  });

  it("keeps people, records and a started login when the objects are dropped from memory", async () => {
    const { call, json, person, portal } = setup({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec" });
    await call("POST", "/health/api/people", { body: MAYA });
    await call("PUT", "/health/api/profile", { person: "maya", body: { stepGoal: 7000 } });
    const { url } = await json<{ url: string }>(call("POST", "/health/api/login", { person: "maya" }));
    const q = new URL(url).searchParams;
    expect(q.get("redirect_uri")).toBe("http://localhost:8787/health/oauth/callback");
    expect(q.get("client_id")).toBe("cid");

    // Act: Cloudflare drops idle objects; the next request makes them again from their storage.
    person.evict();
    portal.evict();
    vi.stubGlobal("fetch", async () =>
      Response.json({ access_token: "A", refresh_token: "R", expires_in: 3600, id_token: idToken("sub-1") }),
    );
    const back = await call("GET", `/health/oauth/callback?code=c&state=${q.get("state")}`);

    // Assert
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe("/health/settings?person=maya&login=ok");
    const list = await json<PeopleList>(call("GET", "/health/api/people"));
    expect(list.people.map((p) => [p.id, p.connected])).toEqual([
      ["me", false],
      ["maya", true],
    ]);
    expect(
      (await json<{ stepGoal: number }>(call("GET", "/health/api/profile", { person: "maya" }))).stepGoal,
    ).toBe(7000);
    // Signing in asks for a sync: the person's alarm is set for now.
    expect(person.stateOf("maya")?.alarm()).not.toBeNull();
    expect(person.stateOf("me")?.alarm()).toBeNull();
  });

  it("lets only the signed-in user who started a Google sign-in finish it", async () => {
    // Arrange: one user of the portal starts a sign-in for the default person.
    const { call, json, env } = setup({
      GOOGLE_CLIENT_ID: "cid",
      GOOGLE_CLIENT_SECRET: "sec",
      OWNER_EMAILS: `${OWNER},other@example.com`,
    });
    const { url } = await json<{ url: string }>(call("POST", "/health/api/login"));
    const state = new URL(url).searchParams.get("state");
    let exchanged = 0;
    vi.stubGlobal("fetch", async () => {
      exchanged++;
      return Response.json({
        access_token: "A",
        refresh_token: "R",
        expires_in: 3600,
        id_token: idToken("sub-1"),
      });
    });

    // Act: another signed-in user brings Google's redirect back.
    env.DEV_USER = "other@example.com";
    const other = await call("GET", `/health/oauth/callback?code=c&state=${state}`);

    // Assert: refused, and the code was not used.
    expect(other.status).toBe(403);
    expect(exchanged).toBe(0);
    expect((await json<PeopleList>(call("GET", "/health/api/people"))).people[0]?.connected).toBe(false);
    // The user who started it finishes it.
    env.DEV_USER = OWNER;
    const mine = await call("GET", `/health/oauth/callback?code=c&state=${state}`);
    expect(mine.status).toBe(302);
    expect(exchanged).toBe(1);
  });

  it("moves a person's typed-in data in with an export file", async () => {
    const { call, json } = setup();
    const file = {
      format: "health-portal-export",
      version: 1,
      exportedAt: "2026-12-01T00:00:00.000Z",
      person: "me",
      profile: { name: "Alex", stepGoal: 9000 } as PersonExport["profile"],
      records: [
        {
          id: "m-2026-11-27-waist-mid",
          kind: "measurement",
          date: "2026-11-27",
          json: {
            id: "m-2026-11-27-waist-mid",
            date: "2026-11-27",
            site: "waist-mid",
            cm: 88,
            source: "entered by hand",
          },
        },
      ],
    };

    expect(await json(call("POST", "/health/api/import", { body: file }))).toEqual({
      profileFields: 2,
      records: 1,
    });
    await call("POST", "/health/api/import", { body: file });

    const out = await json<PersonExport>(call("GET", "/health/api/export"));
    expect(out.profile).toMatchObject({ name: "Alex", stepGoal: 9000 });
    expect(out.records).toEqual(file.records);
    expect((await json<PeopleList>(call("GET", "/health/api/people"))).people[0]?.name).toBe("Alex");
  });

  it("answers 401 with a kind while the cloud has no Google OAuth client", async () => {
    const { call } = setup();
    const res = await call("POST", "/health/api/login");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ kind: "LoginRequired" });
  });

  it("refuses a write that did not come from the portal's own page", async () => {
    const { call, env } = setup();
    const bare = await worker.fetch(
      new Request("http://localhost:8787/health/api/sync", { method: "POST" }),
      env,
    );
    expect(bare.status).toBe(403);
    expect(
      (await call("POST", "/health/api/sync", { headers: { origin: "https://evil.example" } })).status,
    ).toBe(403);
    expect(
      (await call("POST", "/health/api/sync", { headers: { "sec-fetch-site": "cross-site" } })).status,
    ).toBe(403);
  });
});

describe("sync by alarm", () => {
  const TOKEN = { access_token: "A", refresh_token: "R", expires_at: 4_000_000_000 };

  /** A person who is signed in to Google, and a Google that answers every request with an empty page. */
  async function connected() {
    let requests = 0;
    vi.stubGlobal("fetch", async () => {
      requests++;
      return Response.json({});
    });
    const s = setup({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec" });
    await s.call("GET", "/health/api/people");
    const state = s.person.stateOf("me");
    if (!state) throw new Error("no person");
    state.db.prepare("INSERT INTO kv(key, json) VALUES('googleToken', ?)").run(JSON.stringify(TOKEN));
    return { ...s, state, sent: () => requests, me: () => s.person.object("me") };
  }

  it("does not set an alarm for a person who is not signed in to Google", async () => {
    const { call, person } = setup();
    await call("GET", "/health/api/status");
    expect(person.stateOf("me")?.alarm()).toBeNull();
    await person.object("me").alarm();
    expect(person.stateOf("me")?.alarm()).toBeNull();
  });

  it("gives a signed-in person an alarm on their next request, whatever stopped the last one", async () => {
    const { call, state } = await connected();
    expect(state.alarm()).toBeNull();
    const before = Date.now();
    await call("GET", "/health/api/status");
    expect(state.alarm()).toBeGreaterThanOrEqual(before);
    expect(state.alarm()).toBeLessThan(before + 60_000);
  });

  it("reads a long history in ticks that each stay under the limit of one invocation, then waits a quarter of an hour", async () => {
    const { state, sent, me, call, json } = await connected();

    // Act: tick after tick, as the alarm would, until the round is done.
    const perTick: number[] = [];
    const waits: number[] = [];
    for (let i = 0; i < 100; i++) {
      const before = sent();
      const at = Date.now();
      await me().alarm();
      perTick.push(sent() - before);
      waits.push((state.alarm() ?? 0) - at);
      if ((waits.at(-1) ?? 0) > 60_000) break;
    }

    // Assert: several ticks, none over 45 requests (Cloudflare allows 50 in one invocation).
    expect(perTick.length).toBeGreaterThan(3);
    expect(Math.max(...perTick)).toBeLessThanOrEqual(45);
    expect(sent()).toBeGreaterThan(200);
    // Between ticks of one round the next comes at once; after the last, in a quarter of an hour.
    expect(waits.slice(0, -1).every((w) => w >= MORE_MS && w < MORE_MS + 5_000)).toBe(true);
    expect(waits.at(-1)).toBeGreaterThanOrEqual(SYNC_EVERY_MS);
    const status = await json<{ sync: { running: boolean }; lastSync: { errors: object } }>(
      call("GET", "/health/api/status"),
    );
    expect(status.sync.running).toBe(false);
    expect(status.lastSync.errors).toEqual({});
  });

  it("goes on with a round after the object was dropped from memory between two ticks", async () => {
    const { person, me, state, call, json } = await connected();
    await me().alarm();
    expect((await json<{ sync: { running: boolean } }>(call("GET", "/health/api/status"))).sync.running).toBe(
      true,
    );

    person.evict();
    for (let i = 0; i < 100 && (state.alarm() ?? 0) - Date.now() < 60_000; i++) await me().alarm();

    const status = await json<{ sync: { running: boolean }; types: Array<{ dtype: string }> }>(
      call("GET", "/health/api/status"),
    );
    expect(status.sync.running).toBe(false);
    expect(status.types.map((t) => t.dtype)).toContain("heart-rate");
  });

  it("keeps the alarm going when Google refuses every request", async () => {
    const { me, state, call, json } = await connected();
    vi.stubGlobal("fetch", async () =>
      Response.json({ error: { message: "scope missing" } }, { status: 403 }),
    );
    const at = Date.now();

    await me().alarm();

    // The round ends with every type reported, and the next one is set.
    expect((state.alarm() ?? 0) - at).toBeGreaterThanOrEqual(SYNC_EVERY_MS);
    const status = await json<{ lastSync: { errors: Record<string, string> } }>(
      call("GET", "/health/api/status"),
    );
    expect(status.lastSync.errors.steps).toContain("scope missing");
  });

  it("sets the next alarm even when a tick breaks, so the sync does not stop for good", async () => {
    // Arrange: the person's storage refuses to save the round's state.
    const { me, state } = await connected();
    const exec = state.state.storage.sql.exec.bind(state.state.storage.sql);
    state.state.storage.sql.exec = (query: string, ...bindings: unknown[]) => {
      if (bindings[0] === "syncRound") throw new Error("storage reset");
      return exec(query, ...bindings);
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const at = Date.now();

    // Act
    await me().alarm();

    // Assert: the failure is logged and the alarm is set for the next round.
    expect(logged.mock.calls[0]?.[0]).toContain("sync me failed: storage reset");
    expect((state.alarm() ?? 0) - at).toBeGreaterThanOrEqual(SYNC_EVERY_MS);
    logged.mockRestore();
  });

  it("ends a round that was under way, and sets no alarm, once Google has ended the login", async () => {
    // Arrange: a round stopped after its first tick.
    const { me, state, call, json } = await connected();
    await me().alarm();
    expect((await json<{ sync: { running: boolean } }>(call("GET", "/health/api/status"))).sync.running).toBe(
      true,
    );

    // Act: the saved login is refused from now on (as after seven days in Testing status), and
    // the next alarm comes.
    state.db
      .prepare("UPDATE kv SET json = ? WHERE key = 'googleToken'")
      .run(JSON.stringify({ ...TOKEN, needs_login: true }));
    await state.state.storage.deleteAlarm();
    await me().alarm();

    // Assert: the round is closed with the reason, the person shows as not connected, no alarm waits.
    const status = await json<{
      login: { connected: boolean; needsLogin: boolean };
      sync: { running: boolean };
      lastSync: { errors: Record<string, string> };
    }>(call("GET", "/health/api/status"));
    expect(status.login).toMatchObject({ connected: false, needsLogin: true });
    expect(status.sync.running).toBe(false);
    expect(status.lastSync.errors.login).toContain("sign in again");
    expect(state.db.prepare("SELECT 1 FROM kv WHERE key = 'syncRound'").all()).toEqual([]);
    expect(state.alarm()).toBeNull();
  });

  it("marks the person as not connected when Google refuses the saved login during a sync", async () => {
    // Arrange: an access token that has ended, and a Google that refuses to renew it.
    const { me, state, call, json } = await connected();
    state.db
      .prepare("UPDATE kv SET json = ? WHERE key = 'googleToken'")
      .run(JSON.stringify({ ...TOKEN, expires_at: 1 }));
    let asked = 0;
    vi.stubGlobal("fetch", async () => {
      asked++;
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    });

    // Act
    await me().alarm();

    // Assert: one refusal is enough; the round is over and nothing is retried.
    expect(asked).toBe(1);
    const status = await json<{
      login: { connected: boolean; needsLogin: boolean };
      sync: { running: boolean };
      lastSync: { errors: Record<string, string> };
    }>(call("GET", "/health/api/status"));
    expect(status.login).toMatchObject({ connected: false, needsLogin: true });
    expect(status.sync.running).toBe(false);
    expect(Object.keys(status.lastSync.errors)).toHaveLength(1);
    expect(state.alarm()).toBeNull();
  });

  it("starts a sync at once when asked from the page", async () => {
    const { call, state } = await connected();
    await state.state.storage.setAlarm(Date.now() + SYNC_EVERY_MS);
    const before = Date.now();
    expect(await (await call("POST", "/health/api/sync")).json()).toEqual({ started: true });
    expect(state.alarm()).toBeLessThanOrEqual(Date.now());
    expect(state.alarm()).toBeGreaterThanOrEqual(before);
  });
});
