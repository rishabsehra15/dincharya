/** Stand-ins shared by this package's tests. Not part of the portal: it uses Node's SQLite. */

import type { DataPoint, DataType } from "@dincharya/google-health";
import { LoginRequired, RequestLimit } from "@dincharya/google-health";
import type { Store } from "@dincharya/store";
import { Store as StoreClass } from "@dincharya/store";
import { nodeSql, openStore } from "@dincharya/store/node";
import type { Credentials, OAuthSettings, TokenStore } from "./tokens.ts";

export const DAY = 86_400;
export const iso = (t: number) => `${new Date(t * 1000).toISOString().slice(0, 19)}Z`;

export const memoryStore = (): Store => openStore(":memory:");

/** A token kept in memory. */
export function memoryTokens(initial: Credentials | null = null): TokenStore & { token: Credentials | null } {
  return {
    token: initial,
    read() {
      return this.token;
    },
    write(t) {
      this.token = t;
    },
    remove() {
      this.token = null;
    },
  };
}

export const OAUTH: OAuthSettings = {
  client: () => ({ clientId: "cid", clientSecret: "sec", redirectUris: [] }),
  redirectUri: "http://127.0.0.1:8484/oauth/callback",
};

/** A portal with no Google OAuth client set up. */
export const NO_CLIENT: OAuthSettings = {
  client: () => {
    throw new LoginRequired("OAuth client file not found");
  },
  redirectUri: OAUTH.redirectUri,
};

/**
 * A stand-in for the Google Health client: a few points per type inside the asked window. Each
 * call counts as one request, and `allow` works as the real client's does.
 */
export class FakeApi {
  /** The Google account every record names. */
  user = "111";
  calls: Array<{ type: string; start: number; end: number; method: string }> = [];
  fail: string | null = null;
  requests = 0;
  /** Requests one call to `points` uses, by type; 1 when not named. */
  cost: Record<string, number> = {};
  private left = Number.POSITIVE_INFINITY;

  allow(n: number): void {
    this.left = n;
  }

  private use(n: number, what: string): void {
    for (let i = 0; i < n; i++) {
      if (this.left <= 0) throw new RequestLimit(`request limit reached before ${what}`);
      this.left--;
      this.requests++;
    }
  }

  async *points(
    dt: DataType,
    start: number,
    end: number,
    opts: { method?: string } = {},
  ): AsyncGenerator<DataPoint> {
    this.use(this.cost[dt.name] ?? 1, dt.name);
    this.calls.push({ type: dt.name, start, end, method: opts.method ?? "list" });
    if (this.fail === dt.name) throw new Error("HTTP 403: scope missing");
    let n = 0;
    for (const p of this.records(dt, start, end)) {
      // A record carries its account in its name; a reconciled one under another field.
      const name = `users/${this.user}/dataTypes/${dt.name}/dataPoints/${start}-${n++}`;
      yield p.name || p.dataPointName
        ? p
        : opts.method === "reconcile"
          ? { dataPointName: name, ...p }
          : { name, ...p };
    }
  }

  private *records(dt: DataType, start: number, end: number): Generator<DataPoint> {
    for (let day = start - (start % DAY) + DAY; day < end; day += DAY) {
      const time = { physicalTime: iso(day + 3600), utcOffset: "0s" };
      const date = {
        year: Number(iso(day).slice(0, 4)),
        month: Number(iso(day).slice(5, 7)),
        day: Number(iso(day).slice(8, 10)),
      };
      const iv = {
        startTime: iso(day + 3600),
        endTime: iso(day + 3660),
        startUtcOffset: "0s",
        endUtcOffset: "0s",
      };
      const src = { dataSource: { platform: "FITBIT" } };
      if (dt.name === "heart-rate")
        for (const s of [0, 20, 40])
          yield {
            heartRate: {
              beatsPerMinute: String(60 + s / 20),
              sampleTime: { physicalTime: iso(day + 3600 + s), utcOffset: "0s" },
            },
          };
      else if (dt.name === "heart-rate-variability")
        yield {
          ...src,
          heartRateVariability: { rootMeanSquareOfSuccessiveDifferencesMilliseconds: 40, sampleTime: time },
        };
      else if (dt.name === "steps") yield { steps: { count: "90", interval: iv } };
      else if (dt.name === "distance") yield { distance: { millimeters: "70000", interval: iv } };
      else if (dt.name === "sleep")
        yield {
          dataPointName: `users/${this.user}/dataTypes/sleep/dataPoints/${day}`,
          sleep: { interval: { ...iv, endTime: iso(day + 7 * 3600) }, summary: { minutesAsleep: "400" } },
        };
      else if (dt.name === "exercise")
        yield {
          ...src,
          name: `users/${this.user}/dataTypes/exercise/dataPoints/${day}`,
          exercise: {
            interval: iv,
            exerciseType: "RUNNING",
            metricsSummary: { averageHeartRateBeatsPerMinute: 150 },
          },
        };
      else if (dt.name === "weight") yield { ...src, weight: { weightGrams: 74_000, sampleTime: time } };
      else if (dt.name === "body-fat") yield { ...src, bodyFat: { percentage: 25, sampleTime: time } };
      else if (dt.name === "daily-resting-heart-rate")
        yield {
          dataSource: { platform: "FITBIT", device: { displayName: "Test Band" } },
          dailyRestingHeartRate: { date, beatsPerMinute: "56" },
        };
      else if (dt.name === "daily-heart-rate-zones") {
        yield {
          ...src,
          dailyHeartRateZones: {
            date,
            heartRateZones: [{ heartRateZoneType: "VIGOROUS", minBeatsPerMinute: 134 }],
          },
        };
        yield { ...src, dailyHeartRateZones: {} };
      } else if (dt.name === "daily-vo2-max") yield { ...src, dailyVo2Max: { date, vo2Max: 42 } };
    }
  }

  async dailyRollUp(dt: DataType, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.use(this.cost[`${dt.name} totals`] ?? 1, `${dt.name} totals`);
    if (this.fail === `${dt.name} totals`) throw new Error("HTTP 403: scope missing");
    const d = (body.range as { start: { date: { day: number; month: number; year: number } } }).start.date;
    const key =
      dt.name === "steps"
        ? { steps: { countSum: "8000" } }
        : dt.name === "distance"
          ? { distance: { millimetersSum: "6000000" } }
          : { activeZoneMinutes: { sumInFatBurnHeartZone: "12", sumInCardioHeartZone: "8" } };
    // A second row without a value must be skipped, not stored as zero.
    return { rollupDataPoints: [{ civilStartTime: { date: d }, ...key }, { civilStartTime: { date: d } }] };
  }
}

/** Everything a sync stores, in one comparable value. */
export function contents(store: Store): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const t of ["heart-rate", "heart-rate-variability", "weight", "body-fat"])
    out[`samples ${t}`] = store.samples(t);
  for (const t of ["steps", "distance", "steps-day-total"]) out[`spans ${t}`] = store.spans(t);
  out.minutes = store.minutes();
  for (const t of [
    "sleep",
    "exercise",
    "daily-resting-heart-rate",
    "daily-vo2-max",
    "daily-heart-rate-zones",
  ])
    out[`points ${t}`] = store.points(t);
  for (const t of ["steps", "distance", "active-zone-minutes"]) out[`rollups ${t}`] = [...store.rollups(t)];
  return out;
}

/**
 * A Google account with a fixed set of records. Every record names its account, as the real API
 * does, and its value tells the two test accounts apart: 70 for account "111", 80 for any other.
 */
export class AccountApi {
  requests = 0;
  calls: Array<{ type: string; start: number; end: number }> = [];
  /** Called at each request, before its records are given: a test can change the world here. */
  onRequest: ((type: string) => void) | null = null;
  /** When set, every request fails with this error. */
  failWith: Error | null = null;

  constructor(
    public user: string,
    /**
     * Records by data type: a time (epoch seconds), or a time with the account the record names
     * (null for a record that names none). A plain time names the account that is signed in.
     */
    public has: Record<string, Array<number | { t: number; user: string | null }>> = {},
  ) {}

  async *points(dt: DataType, start: number, end: number): AsyncGenerator<DataPoint> {
    this.requests++;
    this.calls.push({ type: dt.name, start, end });
    this.onRequest?.(dt.name);
    if (this.failWith) throw this.failWith;
    for (const item of this.has[dt.name] ?? []) {
      const t = typeof item === "number" ? item : item.t;
      const user = typeof item === "number" ? this.user : item.user;
      if (t < start || t >= end) continue;
      const v = user === "111" ? 70 : user === null ? 75 : 80;
      const name = user === null ? undefined : `users/${user}/dataTypes/${dt.name}/dataPoints/${t}`;
      const src = { dataSource: { platform: "FITBIT" } };
      const time = { physicalTime: iso(t), utcOffset: "0s" };
      const iv = { startTime: iso(t), endTime: iso(t + 60), startUtcOffset: "0s", endUtcOffset: "0s" };
      if (dt.name === "weight") yield { name, ...src, weight: { weightGrams: v * 1000, sampleTime: time } };
      else if (dt.name === "body-fat")
        yield { name, ...src, bodyFat: { percentage: v / 4, sampleTime: time } };
      else if (dt.name === "steps") yield { name, ...src, steps: { count: String(v), interval: iv } };
      else if (dt.name === "sleep")
        yield {
          dataPointName: name,
          sleep: { interval: { ...iv, endTime: iso(t + 7 * 3600) }, summary: { minutesAsleep: "400" } },
        };
      else if (dt.name === "heart-rate")
        yield { dataPointName: name, heartRate: { beatsPerMinute: String(v), sampleTime: time } };
      else throw new Error(`the test account has no shape for ${dt.name}`);
    }
  }

  async dailyRollUp(): Promise<Record<string, unknown>> {
    this.requests++;
    if (this.failWith) throw this.failWith;
    return {};
  }
}

/** A store in memory together with a way to read everything in it, for tests that compare whole stores. */
export function memoryStoreWithDump(): { store: Store; dump: () => Record<string, unknown[]> } {
  const sql = nodeSql(":memory:");
  const store = new StoreClass(sql);
  const tables = ["series", "points", "rollups", "sync_state", "kv", "records"];
  return {
    store,
    dump: () =>
      Object.fromEntries(
        tables.map((t) => [
          t,
          sql
            .all(`SELECT * FROM ${t}`)
            .map((row) => JSON.stringify(row))
            .sort(),
        ]),
      ),
  };
}

/**
 * What the portal sends a person with Google's redirect: the Google accounts the other people
 * hold. A test that brings the redirect straight to a person stands in for the portal with it.
 */
export const taken = (subs: string[] = []): Record<string, string> => ({
  "x-dincharya-taken-accounts": encodeURIComponent(JSON.stringify(subs)),
});

/**
 * An ID token as Google's token endpoint sends it, for the account `sub`. It is not signed: the
 * portal takes it straight from Google over TLS and reads only its payload.
 */
export function idToken(sub: string | null, over: Record<string, unknown> = {}): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const payload = {
    iss: "https://accounts.google.com",
    aud: "cid",
    exp: 4_000_000_000,
    ...(sub === null ? {} : { sub }),
    ...over,
  };
  return `${part({ alg: "RS256", kid: "k" })}.${part(payload)}.c2ln`;
}
