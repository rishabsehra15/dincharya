/** One person in the portal: their store, Google login, sync and API. Runs on Node and in the cloud. */

import {
  type Analysis,
  analyse,
  bodyView,
  type Clock,
  daysView,
  heartView,
  homeView,
  type LabReport,
  localDate,
  METHODS,
  type Measurement,
  moveView,
  type Profile,
  parseInBody,
  patternsView,
  recordView,
  sleepView,
  type TogetherPart,
  todayView,
  togetherPart,
  traceView,
  trackerClock,
  trainingView,
  weekView,
} from "@dincharya/engine";
import { HealthClient, NoAccount, type postForm } from "@dincharya/google-health";
import type { Store } from "@dincharya/store";
import { Hono } from "hono";
import { z } from "zod";
import { accountOf, adoptAccount } from "./account.ts";
import { factsKnown, loadDataSet, loadProfile } from "./dataset.ts";
import { plainError } from "./errors.ts";
import {
  assertSafe,
  exportFile,
  isoDate,
  labInput,
  measurementInput,
  profileFields,
  recordSchemas,
} from "./schemas.ts";
import { type SyncApi, Syncer } from "./sync.ts";
import {
  AccountInUse,
  LoginFlow,
  LoginReplaced,
  type OAuthSettings,
  type TokenStore,
  Tokens,
} from "./tokens.ts";

export interface PersonContext {
  /** The person's id in the portal. */
  id: string;
  store: Store;
  tokens: TokenStore;
  oauth: OAuthSettings;
  /** The path the app is served under: "" at the root, or a sub-path such as "/health". Redirects start with it. */
  basePath: string;
  /** A profile to lay under what was saved in the portal (the Mac's seed file). */
  seed?: () => Partial<Profile> | null;
  /**
   * Starts a sync soon and returns at once. The host decides how: a Mac runs the round to its end,
   * the cloud sets an alarm that does it tick by tick.
   */
  requestSync?: () => void;
  /** Retries of one Google request; a host with a cap on outgoing requests uses fewer. */
  attempts?: number;
  /**
   * The signed-in user of the portal for a request, where the host has a login (the cloud). A
   * Google sign-in can then be finished only by the user who started it.
   */
  user?: (req: Request) => string | null;
  /** Stand-ins for tests. */
  api?: SyncApi;
  post?: typeof postForm;
  clock?: () => number;
}

/** What the portal knows about a person without reading their data. */
export interface PersonSummary {
  name: string;
  /** False while the person's facts are only assumed (see `factsKnown`): the web app asks for them first. */
  factsKnown: boolean;
  connected: boolean;
  /** The Google account of the person's sign-in (its `sub`); null before a sign-in has named one. */
  sub: string | null;
  /** The word for the person's sign-in, as in their status (see LoginStatus.account). */
  account: string | null;
  /** Epoch seconds when Google ends the login in use; null when it does not end or there is none. */
  loginEndsAt: number | null;
  /** Epoch seconds of the end of the last sync; null before the first. */
  syncedAt: number | null;
  /** The address the person signs in to the portal with, lower case; "" when not set. */
  email: string;
}

/** Everything a person typed in: the profile with its targets, and the records. Not the synced data. */
export interface PersonExport {
  format: "dincharya-export";
  version: 1;
  exportedAt: string;
  person: string;
  profile: Profile;
  records: Array<{ id: string; kind: string; date: string; json: unknown }>;
}

/** Every page that is made from one analysis, by the name of its request. */
export const VIEWS: Record<string, (a: Analysis) => unknown> = {
  today: (a) => todayView(a),
  sleep: sleepView,
  heart: heartView,
  training: trainingView,
  body: bodyView,
  move: moveView,
  patterns: patternsView,
  record: recordView,
  week: weekView,
  home: homeView,
  trace: traceView,
  days: daysView,
};

/** The date a page is asked for: a real day, or none (today). */
export const dateParam = isoDate.optional();

/** The request header in which a host with a login names the signed-in user, after it has checked the login. */
export const USER_HEADER = "x-dincharya-user";

/** The request header in which the portal tells a person about a shared Google account. */
export const SAME_ACCOUNT_HEADER = "x-dincharya-same-account";

/**
 * The request header in which the portal hands a person, with Google's redirect, the Google
 * accounts (`sub`) that the other people hold: a JSON list, URI-encoded. Only the portal may
 * say this: it drops the header from every request that comes from outside and sets its own. A
 * redirect that carries none did not come through the portal, and is refused.
 */
export const TAKEN_ACCOUNTS_HEADER = "x-dincharya-taken-accounts";

/** The profile fields of a request that are valid and known; anything else in a known field is refused. */
function cleanProfile(body: unknown): Partial<Profile> {
  return profileFields.parse(body) as Partial<Profile>;
}

/** A file of one person was sent to another. */
class WrongPerson extends Error {
  override name = "WrongPerson";
}

/** How many days of readings say which clock the tracker is on. */
const CLOCK_DAYS = 8;

/** Analyses kept in memory for one person. Each holds a year of minutes, so the number stays small. */
const CACHED_ANALYSES = 2;

export function createPersonApp(ctx: PersonContext) {
  const app = new Hono();
  const clock = ctx.clock ?? Date.now;
  // A store from before sign-ins named their Google account gets its account record here, once.
  adoptAccount(ctx.store);
  const tokens = new Tokens(ctx.tokens, ctx.oauth, () => accountOf(ctx.store).gen, ctx.post);
  const login = new LoginFlow(ctx.id, ctx.store, ctx.tokens, ctx.oauth, ctx.post, clock);
  const api: SyncApi =
    ctx.api ??
    new HealthClient({
      token: () => tokens.accessToken(),
      ...(ctx.attempts === undefined ? {} : { attempts: ctx.attempts }),
    });
  let version = 0;
  /** Analyses by sign-in and date. One made under another sign-in is never served, and is dropped. */
  const cache = new Map<string, { v: number; a: Analysis }>();
  const changed = () => {
    version++;
    cache.clear();
  };
  const syncer = new Syncer(ctx.store, api, {
    onDone: changed,
    clock,
    connected: () => tokens.status(Math.floor(clock() / 1000)).connected,
  });
  const userOf = (req: Request): string | null => ctx.user?.(req)?.trim().toLowerCase() || null;
  const requestSync = ctx.requestSync ?? (() => void syncer.runAll().catch(() => {}));

  const profile = (): Profile => loadProfile(ctx.store, ctx.seed?.());
  /** The clock the tracker is on now, from its last days; read again when the data changes. */
  let nowClock: { v: number; zone: string; at: Clock } | null = null;
  const offsetNow = (p: Profile): number => {
    const now = Math.floor(clock() / 1000);
    if (nowClock?.v !== version || nowClock.zone !== p.timeZone)
      nowClock = {
        v: version,
        zone: p.timeZone,
        at: trackerClock(ctx.store.minuteColumns(now - CLOCK_DAYS * 86_400, now), p.timeZone),
      };
    return nowClock.at(now);
  };
  /** The day it is for the person, wherever they are. */
  const today = (p: Profile) => localDate(Math.floor(clock() / 1000), offsetNow(p));
  const analysisFor = (date?: string): Analysis => {
    const p = profile();
    const d = date ?? today(p);
    // A key names the sign-in the data was read under. Only analyses of one sign-in are kept.
    const keyOf = (gen: string) => `${gen} ${d}`;
    const keepOnly = (gen: string) => {
      for (const k of [...cache.keys()]) if (!k.startsWith(`${gen} `)) cache.delete(k);
    };
    const seen = accountOf(ctx.store).gen;
    keepOnly(seen);
    const hit = cache.get(keyOf(seen));
    if (hit && hit.v === version) {
      // The newest use goes last, so the one dropped below is the one not used for longest.
      cache.delete(keyOf(seen));
      cache.set(keyOf(seen), hit);
      return hit.a;
    }
    // Room is made before the new one is built, not after: an analysis holds a year of data, and
    // with the one being built there must never be more alive than may be kept.
    cache.delete(keyOf(seen));
    while (cache.size >= CACHED_ANALYSES) cache.delete(cache.keys().next().value as string);
    // The sign-in and the whole data set are read in one transaction of the store, so they are
    // of one moment: a sign-in or a sync that another process commits meanwhile is in all of
    // what is read here or in none of it. The key is made from the sign-in read there.
    const { gen, ds } = ctx.store.tx(() => ({
      gen: accountOf(ctx.store).gen,
      ds: loadDataSet(ctx.store, p, d, Math.floor(clock() / 1000)),
    }));
    keepOnly(gen);
    const a = analyse(ds);
    cache.set(keyOf(gen), { v: version, a });
    return a;
  };

  const summary = (): PersonSummary => {
    const p = profile();
    const login = tokens.status(Math.floor(clock() / 1000));
    return {
      name: p.name,
      factsKnown: factsKnown(ctx.store, ctx.seed?.()),
      connected: login.connected,
      loginEndsAt: login.refreshExpiresAt,
      syncedAt: ctx.store.get<{ finishedAt: number | null }>("lastSync")?.finishedAt ?? null,
      sub: accountOf(ctx.store).sub,
      account: login.account,
      email: (p.email ?? "").trim().toLowerCase(),
    };
  };

  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cross-Origin-Opener-Policy", "same-origin");
    if (c.req.path.startsWith("/api/")) c.header("Cache-Control", "no-store");
  });

  app.onError((err, c) => {
    const status =
      err.name === "LoginRequired"
        ? 401
        : err.name === "ZodError" ||
            err.name === "WrongPerson" ||
            err.name === "UnsafeTarget" ||
            err.message.startsWith("not an InBody export")
          ? 400
          : 500;
    return c.json({ error: plainError(err), kind: err.name }, status);
  });

  app.get("/api/status", (c) => {
    const p = profile();
    const same = c.req.header(SAME_ACCOUNT_HEADER);
    return c.json({
      person: ctx.id,
      profile: { name: p.name, timeZone: p.timeZone, offset: offsetNow(p), today: today(p) },
      login: {
        ...tokens.status(Math.floor(clock() / 1000)),
        sameAccountAs: same ? decodeURIComponent(same) : null,
      },
      sync: syncer.progress,
      lastSync: ctx.store.get("lastSync"),
      types: ctx.store.allSyncState(),
      version,
    });
  });

  app.post("/api/sync", (c) => {
    requestSync();
    return c.json({ started: true });
  });

  for (const [name, fn] of Object.entries(VIEWS)) {
    app.get(`/api/${name}`, (c) => c.json(fn(analysisFor(dateParam.parse(c.req.query("date"))))));
  }

  app.get("/api/methods", (c) => c.json(METHODS));

  app.post("/api/records/inbody", async (c) => {
    const { text } = z.object({ text: z.string().min(10).max(2_000_000) }).parse(await c.req.json());
    // The scans of the file are checked as any other record is, all of them before one is stored.
    const scans = parseInBody(text).map((scan) => recordSchemas.scan.parse(scan));
    ctx.store.tx(() => {
      for (const s of scans) ctx.store.putRecord(s.id, "scan", s.date, s);
    });
    changed();
    return c.json({ imported: scans.length });
  });
  app.post("/api/records/measurement", async (c) => {
    const m = measurementInput.parse(await c.req.json());
    const rec: Measurement = { id: `m-${m.date}-${m.site}`, source: "entered by hand", ...m };
    ctx.store.putRecord(rec.id, "measurement", rec.date, rec);
    changed();
    return c.json(rec);
  });
  // A blood test typed in. Results added later for the same day join it; the same test again
  // replaces the one there.
  app.post("/api/records/lab", async (c) => {
    const sent = labInput.parse(await c.req.json());
    const id = `lab-${sent.date}-typed`;
    const rec = ctx.store.tx(() => {
      const before = ctx.store.records<LabReport>("lab").find((r) => r.id === id);
      const again = new Set(sent.results.map((r) => r.test.toLowerCase()));
      const lab: LabReport = {
        id,
        date: sent.date,
        source: sent.source || before?.source || "entered by hand",
        results: [
          ...(before?.results.filter((r) => !again.has(r.test.toLowerCase())) ?? []),
          ...sent.results.map((r) => ({ ...r, panel: "Results" })),
        ],
        comments: before?.comments ?? {},
        notTested: before?.notTested ?? [],
        questions: before?.questions ?? [],
      };
      ctx.store.putRecord(id, "lab", lab.date, lab);
      return lab;
    });
    changed();
    return c.json({ id: rec.id, results: rec.results.length });
  });
  app.delete("/api/records/:id", (c) => {
    const ok = ctx.store.deleteRecord(c.req.param("id"));
    changed();
    return c.json({ deleted: ok });
  });

  app.get("/api/profile", (c) => c.json(profile()));
  app.put("/api/profile", async (c) => {
    const clean = cleanProfile(await c.req.json());
    assertSafe({ ...profile(), ...clean });
    ctx.store.set("profile", { ...(ctx.store.get<Partial<Profile>>("profile") ?? {}), ...clean });
    cache.clear();
    return c.json(profile());
  });

  // Everything this person typed in, as one file: the way to move a person to another portal.
  app.get("/api/export", (c) => {
    const out: PersonExport = {
      format: "dincharya-export",
      version: 1,
      exportedAt: new Date(clock()).toISOString(),
      person: ctx.id,
      profile: profile(),
      records: ctx.store.allRecords(),
    };
    c.header("Content-Disposition", `attachment; filename="dincharya-${ctx.id}.json"`);
    return c.json(out);
  });
  // Taking the same file twice changes nothing: a record is kept by its id. The whole file is
  // checked before any of it is stored, and it must be this person's own file: another person's
  // is taken only when the request names this person as where it goes (`?into=<this id>`).
  app.post("/api/import", async (c) => {
    const body = exportFile.parse(await c.req.json());
    if (body.person !== ctx.id && c.req.query("into") !== ctx.id)
      throw new WrongPerson(
        `This file is of the person "${body.person}", and it was sent to "${ctx.id}". To load it into "${ctx.id}" all the same, send it with ?into=${ctx.id}.`,
      );
    const fields = body.profile ?? {};
    // Two copies of Dincharya both call their first person "me". A file that carries another name
    // than the person here is asked about too, once this person has given their own facts.
    const here = profile().name;
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    if (
      fields.name !== undefined &&
      !same(fields.name, here) &&
      factsKnown(ctx.store, ctx.seed?.()) &&
      c.req.query("into") !== ctx.id
    )
      throw new WrongPerson(
        `This file is of ${fields.name}, and it was sent to ${here}. To load it all the same, send it with ?into=${ctx.id}.`,
      );
    if (Object.keys(fields).length) assertSafe({ ...profile(), ...fields } as Profile);
    ctx.store.tx(() => {
      if (Object.keys(fields).length)
        ctx.store.set("profile", { ...(ctx.store.get<Partial<Profile>>("profile") ?? {}), ...fields });
      for (const r of body.records ?? []) ctx.store.putRecord(r.id, r.kind, r.date, r.json);
    });
    changed();
    return c.json({ profileFields: Object.keys(fields).length, records: body.records?.length ?? 0 });
  });

  app.post("/api/login", async (c) => c.json({ url: await login.start(userOf(c.req.raw)) }));
  // Undoes a Google sign-in: the account, its credentials and everything synced from it go; what
  // the person typed in stays. The same answer when nothing was connected.
  app.post("/api/disconnect", (c) => {
    login.disconnect();
    changed();
    return c.json({ disconnected: true });
  });
  app.get("/oauth/callback", async (c) => {
    // First whose redirect this is: it must carry the state of the sign-in under way, and come
    // from the portal user who started it. Only then is anything in it used, an error included.
    const state = c.req.query("state");
    if (!state || !login.matches(state))
      return c.text("This login link has expired. Start again from Settings.", 400);
    const user = userOf(c.req.raw);
    if (!login.startedBy(user)) return c.text("This Google sign-in was started by another user.", 403);
    const back = `${ctx.basePath}/settings?person=${encodeURIComponent(ctx.id)}&login=`;
    const err = c.req.query("error");
    if (err) return c.redirect(`${back}${encodeURIComponent(err)}`);
    const code = c.req.query("code");
    if (!code) return c.text("This login link has expired. Start again from Settings.", 400);
    // One Google account belongs to one person: the portal says which accounts the others hold.
    const sent = c.req.header(TAKEN_ACCOUNTS_HEADER);
    if (sent === undefined)
      return c.text("This login link did not come through Dincharya. Start again from Settings.", 400);
    const taken = z.array(z.string()).parse(JSON.parse(decodeURIComponent(sent)));
    // The sign-in decides whose Google account this person's history is (see LoginFlow).
    try {
      await login.finish(code, state, user, taken);
    } catch (e) {
      // A newer sign-in has replaced this one: its link is as good as expired.
      if (e instanceof LoginReplaced)
        return c.text("This login link has expired. Start again from Settings.", 400);
      // Google did not say which account signed in: nothing was stored.
      if (e instanceof NoAccount) return c.redirect(`${back}no_account`);
      // The account is another person's: nothing was changed.
      if (e instanceof AccountInUse) return c.redirect(`${back}account_in_use`);
      throw e;
    } finally {
      // Whatever came of it: nothing that was worked out before a sign-in is shown after it.
      changed();
    }
    requestSync();
    return c.redirect(`${back}ok`);
  });

  return {
    id: ctx.id,
    store: ctx.store,
    app,
    syncer,
    login,
    tokens,
    profile,
    analysisFor,
    summary,
    togetherPart: (date?: string): TogetherPart =>
      togetherPart({ id: ctx.id, name: profile().name, a: analysisFor(date) }),
    /** How many analyses are held in memory now. */
    cached: () => cache.size,
  };
}

export type PersonApp = ReturnType<typeof createPersonApp>;
