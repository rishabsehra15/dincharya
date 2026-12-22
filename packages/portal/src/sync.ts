/**
 * Pulls data from the Google Health API into the store.
 *
 * Distance, heart rate and sleep use Google's reconciled stream, which merges devices so a phone
 * and a watch never count twice. Steps are listed raw and counted here (see steps.ts), because the
 * reconciled stream adds an app's whole-day step total on top of the measured records. HRV,
 * workouts, weights and daily summaries are listed with their source, because devices measure
 * them differently and the engine must keep them apart.
 *
 * A sync is a round: every data type is read up to one fixed moment. A round is done in ticks.
 * One tick does as many windows as its budget allows, saves where it stopped, and the next tick
 * goes on from there, so a long first sync fits a host that limits the work of one invocation.
 *
 * A sync never decides whose Google account it reads and never deletes history: the sign-in does
 * both (see account.ts and LoginFlow). A round takes the name of the sign-in in use when it
 * starts, and has a name of its own. Everything it writes goes through `Syncer.write`, which
 * checks in the same transaction that the store is still of that sign-in, that the round is
 * still the one under way, and that nobody else has written the round since this syncer last
 * saw it. After a new sign-in, once another round has taken its place, or when another syncer
 * has gone on with the same round, a syncer can write nothing. A cursor and the note of the last
 * sync never move back.
 */

import { addDays, DEFAULT_PROFILE, minuteMedians, type Profile, todayIn } from "@dincharya/engine";
import {
  DATA_TYPES,
  type DataPoint,
  type DataType,
  type HealthClient,
  randomToken,
} from "@dincharya/google-health";
import type { SampleRow, SpanRow, Store } from "@dincharya/store";
import { accountOf, ROUND, setAccount } from "./account.ts";
import { DAILY_TYPES, dailyKey, epoch, offset, platformOf } from "./parse.ts";
import { STEPS, STEPS_DAY_TOTAL, storeSteps } from "./steps.ts";

const DAY = 86_400;
/** The version of the step count the stored steps were made with. */
const STEPS_MERGE = 4;
/** Each round re-reads this much, because trackers upload late. */
export const OVERLAP_DAYS = 2;
/**
 * Once a day a round re-reads this much instead. A tracker that was away from its phone for a week
 * uploads that week when it is back, and a record deleted at Google goes here too.
 */
const LATE_DAYS = 14;
/** The same for heart rate, by far the largest stream. */
const LATE_HR_DAYS = 7;
/** The stored key of those longer reads: for each type, when the last one began (epoch seconds). */
const LATE = "lateRead";
/** A round that has not finished after this long is given up and a new one starts. */
const ROUND_MAX_S = 2 * 3600;
/** The stored key of the whole reads: for each unit, its last one (see WholeRead). */
const WHOLE = "wholeRead";

/**
 * The last read of a unit's whole first-sync period: when it began, and, while it has not come to
 * its end, the place it has reached (epoch seconds, or a date for daily totals).
 */
interface WholeRead {
  at: number;
  next?: number | string;
}

/** Notes how far the whole read of `key` in this round has come; with no place, that it is done. */
function noteWhole(store: Store, key: string, round: Round, next?: number | string): void {
  const all = store.get<Record<string, WholeRead>>(WHOLE);
  store.set(WHOLE, { ...all, [key]: next === undefined ? { at: round.now } : { at: round.now, next } });
}

/** Notes that a read of `key` that looks back further than two days began in this round. */
function noteLate(store: Store, key: string, round: Round): void {
  store.set(LATE, { ...store.get<Record<string, number>>(LATE), [key]: round.now });
}

type J = Record<string, unknown>;

interface Job {
  dt: DataType;
  method: "list" | "reconcile";
  /** Stores the readings of the window [start, end). Called inside the window's transaction. */
  handle: (store: Store, pts: DataPoint[], start: number, end: number) => void;
}

const field = (p: J, name: string) => (p[name] ?? {}) as J;

function sampleRows(
  pts: DataPoint[],
  key: string,
  value: (b: J) => number | null,
  src: (p: J) => string,
): SampleRow[] {
  const out: SampleRow[] = [];
  for (const p of pts) {
    const b = field(p, key);
    const st = (b.sampleTime ?? {}) as J;
    const v = value(b);
    if (v === null || !st.physicalTime) continue;
    out.push({ t: epoch(st.physicalTime), off: offset(st.utcOffset), v, src: src(p) });
  }
  return out;
}

function spanRows(pts: DataPoint[], key: string, value: string, scale = 1): SpanRow[] {
  const out: SpanRow[] = [];
  for (const p of pts) {
    const b = field(p, key);
    const iv = (b.interval ?? {}) as J;
    const v = Number.parseFloat(String(b[value]));
    if (!Number.isFinite(v) || !iv.startTime) continue;
    out.push({
      start: epoch(iv.startTime),
      end: epoch(iv.endTime),
      off: offset(iv.startUtcOffset),
      v: v * scale,
      src: "rec",
    });
  }
  return out;
}

/**
 * The days a window of a daily type covers, as the moments they are filed at: from the date the
 * window starts on to the day after the one it ends on, all of them whole (see `buildFilter`).
 */
const datesOf = (start: number, end: number): [number, number] => {
  const midnight = (t: number) => Math.floor(t / DAY) * DAY;
  return [midnight(start), midnight(end) + 2 * DAY];
};

const n = (x: unknown) => {
  const v = typeof x === "number" ? x : Number.parseFloat(String(x));
  return Number.isFinite(v) ? v : null;
};

export const JOBS: Job[] = [
  {
    dt: DATA_TYPES.heartRateVariability,
    method: "list",
    handle(store, pts, start, end) {
      store.replaceSamples(
        "heart-rate-variability",
        null,
        start,
        end,
        sampleRows(
          pts,
          "heartRateVariability",
          (b) => n(b.rootMeanSquareOfSuccessiveDifferencesMilliseconds),
          platformOf,
        ),
      );
    },
  },
  { dt: DATA_TYPES.steps, method: "list", handle: storeSteps },
  {
    dt: DATA_TYPES.distance,
    method: "reconcile",
    handle(store, pts, start, end) {
      store.replaceSpans("distance", start, end, spanRows(pts, "distance", "millimeters", 0.001));
    },
  },
  {
    dt: DATA_TYPES.sleep,
    method: "reconcile",
    handle(store, pts, start, end) {
      const rows = pts.map((p) => {
        const iv = field(field(p, "sleep"), "interval");
        const name = String((p as J).dataPointName ?? p.name ?? `sleep-${String(iv.startTime)}`);
        return { key: name, ts: epoch(iv.endTime), src: "rec", json: p };
      });
      store.replacePoints("sleep", start, end, rows);
    },
  },
  {
    dt: DATA_TYPES.exercise,
    method: "list",
    handle(store, pts, start, end) {
      store.replacePoints(
        "exercise",
        start,
        end,
        pts.map((p) => {
          const iv = field(field(p, "exercise"), "interval");
          return {
            key: String(p.name ?? `exercise-${String(iv.startTime)}`),
            ts: epoch(iv.startTime),
            src: platformOf(p),
            json: p,
          };
        }),
      );
    },
  },
  {
    dt: DATA_TYPES.weight,
    method: "list",
    handle(store, pts, start, end) {
      store.replaceSamples(
        "weight",
        null,
        start,
        end,
        sampleRows(pts, "weight", (b) => (n(b.weightGrams) ?? Number.NaN) / 1000 || null, platformOf),
      );
    },
  },
  {
    dt: DATA_TYPES.bodyFat,
    method: "list",
    handle(store, pts, start, end) {
      store.replaceSamples(
        "body-fat",
        null,
        start,
        end,
        sampleRows(pts, "bodyFat", (b) => n(b.percentage), platformOf),
      );
    },
  },
  ...DAILY_TYPES.map(
    (name): Job => ({
      dt: Object.values(DATA_TYPES).find((d) => d.name === name) as DataType,
      method: "list",
      handle(store, pts, start, end) {
        const rows = [];
        for (const p of pts) {
          const k = dailyKey(name, p as J);
          if (k)
            rows.push({
              key: k.key,
              ts: Date.parse(`${k.date}T00:00:00Z`) / 1000,
              src: platformOf(p as J),
              json: p,
            });
        }
        store.replacePoints(name, ...datesOf(start, end), rows);
      },
    }),
  ),
  {
    dt: DATA_TYPES.dailyHeartRateZones,
    method: "list",
    handle(store, pts, start, end) {
      const rows = [];
      for (const p of pts) {
        const d = field(field(p, "dailyHeartRateZones"), "date");
        if (!d.year) continue;
        const date = `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
        const src = platformOf(p as J);
        rows.push({ key: `${date}|${src}`, ts: Date.parse(`${date}T00:00:00Z`) / 1000, src, json: p });
      }
      store.replacePoints("daily-heart-rate-zones", ...datesOf(start, end), rows);
    },
  },
  // Heart rate is by far the largest stream, so it runs last and the rest of the portal fills first.
  {
    dt: DATA_TYPES.heartRate,
    method: "reconcile",
    handle(store, pts, start, end) {
      const rows = sampleRows(
        pts,
        "heartRate",
        (b) => n(b.beatsPerMinute),
        () => "rec",
      );
      store.replaceSamples("heart-rate", "rec", start, end, rows);
      const mins = minuteMedians(rows.map((r) => ({ t: r.t, off: r.off, v: r.v })));
      store.putMinutes(start, end, mins);
    },
  },
];

/** The interval types whose daily totals Google reconciles for the portal. */
const TOTALS: DataType[] = [DATA_TYPES.distance, DATA_TYPES.activeZoneMinutes];

/** The daily total of a rollup row, in the unit the store keeps (steps, metres, zone minutes). */
function rollupValue(type: string, r: J): number | null {
  if (type === "steps") return n(field(r, "steps").countSum);
  if (type === "distance") {
    const mm = n(field(r, "distance").millimetersSum);
    return mm === null ? null : mm / 1000;
  }
  const z = field(r, "activeZoneMinutes");
  if (!Object.keys(z).length) return null;
  const parts = [z.sumInFatBurnHeartZone, z.sumInCardioHeartZone, z.sumInPeakHeartZone].map((x) => n(x) ?? 0);
  return parts.reduce((a, b) => a + b, 0);
}

/**
 * The Google Health user id in a data point's resource name ("users/<id>/dataTypes/..."): the
 * whole path segment after "users/", whatever characters it has. Null for a name that names no
 * user. "" for a name that has "users/" and no id after it.
 */
export function accountIdOf(p: Record<string, unknown>): string | null {
  return /^users\/([^/]*)/.exec(String(p.name ?? p.dataPointName ?? ""))?.[1] ?? null;
}

/** True when the last sync started `everyMin` minutes ago or more (or never), by the wall clock. */
export function syncDue(lastStartMs: number, nowMs: number, everyMin: number): boolean {
  return nowMs - lastStartMs >= everyMin * 60_000;
}

export interface SyncProgress {
  running: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  current: string | null;
  done: Record<string, number>;
  errors: Record<string, string>;
  /** While a round runs: which of its parts is read now, and the day that part has reached. */
  step?: { n: number; of: number; name: string; upTo: string | null; share: number } | null;
}

/** What one tick may use: Google requests and wall-clock time. */
export interface SyncBudget {
  requests: number;
  ms: number;
}

/** Fits a host that allows 50 outgoing requests in one invocation, with room for retries and a token refresh. */
export const DEFAULT_BUDGET: SyncBudget = { requests: 40, ms: 20_000 };
/** Requests a tick may send above its budget before the client refuses: one window may still finish. */
const REQUEST_HEADROOM = 5;

/** The part of the Google Health client a sync uses. */
export type SyncApi = Pick<HealthClient, "points" | "dailyRollUp"> & {
  requests?: number;
  allow?: (n: number) => void;
};

export interface SyncOptions {
  /** How far back the first sync of a type reads. */
  firstDays?: number;
  /** The moment a new round reads up to, epoch seconds. A round already under way keeps its own. */
  now?: number;
  only?: string[];
  budget?: Partial<SyncBudget>;
}

export interface SyncResult extends SyncProgress {
  /** True when the round is not finished: call `run` again. */
  more: boolean;
}

export interface SyncHooks {
  /** Called when stored data may have changed: after each finished type and at the end of a tick. */
  onDone?: () => void;
  /** Wall clock in milliseconds, for the time budget and the finish time. */
  clock?: () => number;
  /**
   * False when the person has no Google login that can be used: a tick then reads nothing. A host
   * with no sign-ins leaves it out.
   */
  connected?: () => boolean;
}

/** The saved state of a round, so that any later tick, in any process, can go on with it. */
interface Round {
  /** The round's own name. A round may write only while it is the one saved in the store. */
  id: string;
  /**
   * How many times the round was written. A syncer writes the round only when this is still the
   * number it last saw, and then makes it one more: of two syncers that go on with the same
   * round, the second to write a step finds a newer number, writes nothing and stops.
   */
  rev: number;
  /** The moment every type is read up to, epoch seconds. */
  now: number;
  startedAt: number;
  /** When the round was opened, by the wall clock, epoch seconds. */
  openedAt: number;
  /** The sign-in the round reads for (see account.ts). */
  gen: string;
  firstDays: number;
  only: string[] | null;
  /** Where a unit that has started reads next: epoch seconds, or a date for daily totals. */
  cursor: Record<string, number | string>;
  /** Units that read their whole first-sync period, or the rest of it, in this round. */
  whole: string[];
  count: Record<string, number>;
  done: Record<string, number>;
  errors: Record<string, string>;
  /** Jobs and totals that are finished in this round, done or failed. */
  closed: string[];
}

const NOT_CONNECTED = "The Google login has ended: sign in again in Settings.";
const OTHER_ACCOUNT =
  "A record of another Google account came in. Nothing of that answer was stored. Sign in again in Settings.";

/**
 * This syncer may not write its round, and stops: the store is of another sign-in than the round,
 * another round has taken its place, or another syncer has written the round in the meantime.
 */
class Stale extends Error {
  override name = "Stale";
}

/** A window holds a record of another account than the records stored under this sign-in. */
class OtherAccount extends Error {
  override name = "OtherAccount";
  constructor() {
    super(OTHER_ACCOUNT);
  }
}

/**
 * The one check a sync makes on whose records it stores: the user id in their names. The first
 * id seen under a sign-in is kept, in the transaction of the window that held it. A window with a
 * record of another id, or of an id that is empty, is refused whole. One sign-in is one Google
 * account, so this cannot happen unless Google changes its ids: the check only refuses, it never
 * clears.
 */
function checkIds(store: Store, pts: readonly DataPoint[]): void {
  const account = accountOf(store);
  let id = account.recordId;
  for (const p of pts) {
    const named = accountIdOf(p as J);
    if (named === null) continue;
    if (named === "") throw new OtherAccount();
    id ??= named;
    if (named !== id) throw new OtherAccount();
  }
  if (id !== account.recordId) setAccount(store, { ...account, recordId: id });
}

/**
 * Steps stored by an older version are dropped once, and the round reads their full history
 * again: they came from Google's reconciled stream, which counted some days twice, or were merged
 * spans with no raw records behind them.
 */
function upgradeSteps(store: Store): void {
  store.resetType(STEPS);
  store.resetType(STEPS_DAY_TOTAL);
  store.set("stepsMerge", STEPS_MERGE);
}

const civil = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return { date: { year: y, month: m, day } };
};

const isoOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const dayStart = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;
const totalsKey = (dt: DataType) => `${dt.name} totals`;
const nameOf = (e: unknown) => (e as Error).name;
/** Every part of a round, in the order it is read. */
const UNITS = (): Array<{ key: string; type: string }> => [
  ...JOBS.map((j) => ({ key: j.dt.name, type: j.dt.name })),
  ...TOTALS.map((dt) => ({ key: totalsKey(dt), type: dt.name })),
];
/** How far a round has come: the part it reads, the day it has reached, and its share of the whole. */
function stepOf(round: Round): SyncProgress["step"] {
  const units = UNITS().filter((u) => wanted(round, u.type));
  const at = units.findIndex((u) => !round.closed.includes(u.key));
  const unit = units[at];
  if (!unit) return null;
  const cursor = round.cursor[unit.key];
  const reached = typeof cursor === "string" ? dayStart(cursor) : cursor;
  const start = round.now - round.firstDays * DAY;
  const within =
    reached === undefined ? 0 : Math.min(1, Math.max(0, (reached - start) / (round.now - start)));
  return {
    n: at + 1,
    of: units.length,
    name: unit.key,
    upTo: reached === undefined ? null : isoOf(Math.min(reached, round.now)),
    share: (at + within) / units.length,
  };
}
const wanted = (round: Round, name: string) => !round.only || round.only.includes(name);

export class Syncer {
  private active = false;
  private current: string | null = null;
  /** Windows finished in the tick under way. */
  private windows = 0;
  /** Requests the client had sent when the tick under way began. */
  private sentBefore = 0;
  /** The store, for reading only. */
  private readonly read: Pick<Store, "get" | "syncState" | "holds" | "holdsTotals">;
  /**
   * The only way a round writes: one transaction that first checks that the store is still of
   * the round's sign-in, that the round is the one saved in it, and that the saved round is as
   * this syncer last saw it. When not, nothing is written and Stale stops this syncer. After the
   * change the round is saved with its next number; with `last`, it is taken out of the store.
   */
  private readonly write: (round: Round, change: (store: Store) => void, last?: boolean) => void;
  /** Makes a new round the one under way, in place of any other. Its only write that is not gated by its name. */
  private readonly begin: (round: Round) => void;
  private readonly onDone: () => void;
  private readonly clock: () => number;
  private readonly connected: () => boolean;

  constructor(
    store: Store,
    private readonly api: SyncApi,
    hooks: SyncHooks = {},
  ) {
    this.read = store;
    this.write = (round, change, last = false) => {
      store.tx(() => {
        const saved = store.get<Round>(ROUND);
        if (accountOf(store).gen !== round.gen) throw new Stale("the person signed in again");
        if (saved?.id !== round.id) throw new Stale("another round took over");
        if (saved.rev !== round.rev) throw new Stale("another syncer went on with this round");
        change(store);
        if (last) store.unset(ROUND);
        else store.set(ROUND, { ...round, rev: round.rev + 1 });
      });
      // The number this syncer has seen moves on only with a write that was made.
      if (!last) round.rev++;
    };
    this.begin = (round) =>
      store.tx(() => {
        if (accountOf(store).gen !== round.gen) throw new Stale("the person signed in again");
        store.set(ROUND, round);
      });
    this.onDone = hooks.onDone ?? (() => {});
    this.clock = hooks.clock ?? Date.now;
    this.connected = hooks.connected ?? (() => true);
  }

  /** The saved round, when it is of the sign-in in use. */
  private saved(): Round | null {
    const r = this.read.get<Round>(ROUND);
    return r && r.gen === accountOf(this.read).gen ? r : null;
  }

  /** The round under way, or the last finished one. A round between two ticks counts as running. */
  get progress(): SyncProgress {
    const r = this.connected() ? this.saved() : null;
    if (r)
      return {
        running: true,
        startedAt: r.startedAt,
        finishedAt: null,
        current: this.current,
        done: r.done,
        errors: r.errors,
        step: stepOf(r),
      };
    const last = this.read.get<SyncProgress>("lastSync");
    return last ?? { running: false, startedAt: null, finishedAt: null, current: null, done: {}, errors: {} };
  }

  /** Runs ticks until the round is finished. For a host with no limit on one invocation. */
  async runAll(opts: SyncOptions = {}): Promise<SyncResult> {
    for (;;) {
      const r = await this.run(opts);
      if (!r.more || this.active) return r;
    }
  }

  /**
   * One tick: goes on with the round under way, or starts one, and stops when the round is done or
   * the budget is used. One failing job is recorded and does not stop the others.
   */
  async run(opts: SyncOptions = {}): Promise<SyncResult> {
    if (this.active) return { ...this.progress, more: true };
    this.active = true;
    const budget = { ...DEFAULT_BUDGET, ...opts.budget };
    const started = this.clock();
    this.sentBefore = this.api.requests ?? 0;
    const spent = () =>
      (this.api.requests ?? 0) - this.sentBefore >= budget.requests || this.clock() - started >= budget.ms;
    this.api.allow?.(budget.requests + REQUEST_HEADROOM);
    this.windows = 0;
    let more = true;
    try {
      more = !(await this.tick(opts, spent));
    } catch (e) {
      // The person signed in again while the round ran, or another round took its place: it
      // wrote nothing after that and is over. The next tick goes on with the round that is
      // under way then, or starts one. Any other failure is the tick's own.
      if (!(e instanceof Stale)) throw e;
    } finally {
      this.api.allow?.(Number.POSITIVE_INFINITY);
      this.active = false;
      this.current = null;
      this.onDone();
    }
    return { ...this.progress, more };
  }

  /** The work of one tick. True when its round is finished, false when the budget ran out first. */
  private async tick(opts: SyncOptions, spent: () => boolean): Promise<boolean> {
    const open = this.saved();
    if (!this.connected()) {
      // Nothing can be read. A round that was under way ends here, so that it is not shown as
      // running for ever.
      if (open) this.finish({ ...open, errors: { ...open.errors, login: NOT_CONNECTED } });
      return true;
    }
    const nowS = Math.floor(this.clock() / 1000);
    const round: Round =
      open && nowS - open.openedAt < ROUND_MAX_S
        ? open
        : {
            id: randomToken(12),
            rev: 0,
            now: opts.now ?? nowS,
            startedAt: opts.now ?? nowS,
            openedAt: nowS,
            gen: accountOf(this.read).gen,
            firstDays: opts.firstDays ?? 400,
            only: opts.only ?? null,
            cursor: {},
            whole: [],
            count: {},
            done: {},
            errors: {},
            closed: [],
          };
    if (round !== open) this.begin(round);
    if (this.read.get<number>("stepsMerge") !== STEPS_MERGE)
      this.write(round, (store) => {
        upgradeSteps(store);
        // A round that has read some of the steps already reads them from the beginning too.
        delete round.cursor[STEPS];
        round.closed = round.closed.filter((key) => key !== STEPS);
      });

    const units = [
      ...JOBS.map((job) => ({
        key: job.dt.name,
        type: job.dt.name,
        job: true,
        run: () => this.runJob(job, round, spent),
      })),
      ...TOTALS.map((dt) => ({
        key: totalsKey(dt),
        type: dt.name,
        job: false,
        run: () => this.runTotals(dt, round, spent),
      })),
    ];
    for (const unit of units) {
      if (!wanted(round, unit.type) || round.closed.includes(unit.key)) continue;
      if (spent()) return false;
      if (unit.job) this.current = unit.key;
      let failure: Error | null = null;
      try {
        if (!(await unit.run())) return false;
      } catch (e) {
        if (e instanceof Stale) throw e;
        if (this.limitHit(e)) return false;
        failure = e as Error;
      }
      this.write(round, (store) => {
        if (failure) {
          round.errors[failure instanceof OtherAccount ? "account" : unit.key] = failure.message;
          if (unit.job) store.setSyncError(unit.key, failure.message, round.now);
        } else {
          if (unit.job) round.done[unit.key] = round.count[unit.key] ?? 0;
          if (round.whole.includes(unit.key)) noteWhole(store, unit.key, round);
        }
        round.closed.push(unit.key);
        delete round.cursor[unit.key];
      });
      if (unit.job && !failure) this.onDone();
      // Without a login nothing else can be read, and after a record of another account nothing
      // else may be: the round ends at once.
      if (failure instanceof OtherAccount || failure?.name === "LoginRequired") break;
    }
    this.finish(round);
    return true;
  }

  /**
   * True when a job stopped because the tick's requests ran out, and a later tick can go on. When
   * not one window was finished in this tick, a later tick would stop at the same place, so the
   * stop counts as the job's failure instead.
   */
  private limitHit(e: unknown): boolean {
    if (nameOf(e) !== "RequestLimit") return false;
    if (this.windows > 0) return true;
    (e as Error).message = "one window needs more requests than a sync tick may send";
    return false;
  }

  private finish(round: Round): void {
    const last: SyncProgress = {
      running: false,
      startedAt: round.startedAt,
      finishedAt: Math.floor(this.clock() / 1000),
      current: null,
      done: round.done,
      errors: round.errors,
    };
    this.write(
      round,
      (store) => {
        // The note of the last sync never moves back: a round that read up to an earlier moment
        // than the noted one ends without a note of its own.
        const noted = store.get<SyncProgress>("lastSync")?.startedAt ?? 0;
        if (noted <= round.startedAt) store.set("lastSync", last);
      },
      true,
    );
  }

  /**
   * Begins a whole read of a unit when one is due, and returns its first place; null when none
   * is due. A unit reads its whole first-sync period when it has never finished a window, and
   * again once a day while it holds nothing, so that history that appears later (a new device,
   * an import) is found within a day. The attempt is noted when it begins, with the round's
   * place: so it is made once a day whatever comes of it. One that did not come to its end goes
   * on at its next daily attempt from where it stopped, not from the beginning, and whether or
   * not the unit holds records by then, until it has reached the end once.
   */
  private beginWhole<T extends number | string>(
    key: string,
    round: Round,
    synced: boolean,
    holds: () => boolean,
    first: T,
    align: (place: T) => T = (place) => place,
  ): T | null {
    const last = this.read.get<Record<string, WholeRead>>(WHOLE)?.[key];
    const reached = synced ? (last?.next as T | undefined) : undefined;
    const due = round.now - (last?.at ?? 0) >= DAY && (reached !== undefined || !holds());
    if (synced && !due) return null;
    const start = align(reached !== undefined && reached > first ? reached : first);
    this.write(round, (store) => {
      noteWhole(store, key, round, start);
      noteLate(store, key, round);
      round.whole.push(key);
      round.cursor[key] = start;
    });
    return start;
  }

  /**
   * How many days a round reads again of a type it has read up to `to`: two, and once a day more.
   * The longer read is noted when it begins, together with the round's place, so it is made once a
   * day whatever comes of it, and a round that stops before its first window goes on with it.
   */
  private lookBack(name: string, round: Round, to: number): number {
    const last = this.read.get<Record<string, number>>(LATE)?.[name] ?? 0;
    if (round.now - last < DAY) return to - OVERLAP_DAYS * DAY;
    const start = to - (name === DATA_TYPES.heartRate.name ? LATE_HR_DAYS : LATE_DAYS) * DAY;
    this.write(round, (store) => {
      noteLate(store, name, round);
      round.cursor[name] = start;
    });
    return start;
  }

  /** Reads one type window by window up to the round's moment. False when the budget ran out first. */
  private async runJob(job: Job, round: Round, spent: () => boolean): Promise<boolean> {
    const name = job.dt.name;
    let start = round.cursor[name] as number | undefined;
    if (start === undefined) {
      const to = this.read.syncState(name)?.synced_to ?? 0;
      const minute = (t: number) => t - (((t % 60) + 60) % 60);
      round.count[name] = 0;
      start =
        this.beginWhole(
          name,
          round,
          to > 0,
          () => this.read.holds(name),
          round.now - round.firstDays * DAY,
          minute,
        ) ?? this.lookBack(name, round, minute(to));
    }
    while (start < round.now) {
      if (spent()) return false;
      const from = start;
      const end = Math.min(from + job.dt.chunkDays * DAY, round.now);
      const pts: DataPoint[] = [];
      for await (const p of this.api.points(job.dt, from, end, { method: job.method })) pts.push(p);
      // The window is stored whole or not at all: its readings, its cursor and the round's place.
      this.write(round, (store) => {
        checkIds(store, pts);
        job.handle(store, pts, from, end);
        store.setSynced(name, end, round.now);
        if (round.whole.includes(name)) noteWhole(store, name, round, end);
        round.count[name] = (round.count[name] ?? 0) + pts.length;
        round.cursor[name] = end;
      });
      start = end;
      this.windows++;
    }
    return true;
  }

  /** Daily totals reconciled by Google (no device counted twice). False when the budget ran out first. */
  private async runTotals(dt: DataType, round: Round, spent: () => boolean): Promise<boolean> {
    const key = `rollup:${dt.name}`;
    const cursor = totalsKey(dt);
    let from = round.cursor[cursor] as string | undefined;
    if (from === undefined) {
      const last = this.read.get<string>(key);
      from =
        this.beginWhole(
          cursor,
          round,
          last !== null,
          () => this.read.holdsTotals(dt.name),
          isoOf(round.now - round.firstDays * DAY),
        ) ?? addDays(last as string, -LATE_DAYS);
    }
    // The day it is where the person lives is the last one asked for; the end of a range is not part
    // of it.
    const zone = this.read.get<Partial<Profile>>("profile")?.timeZone ?? DEFAULT_PROFILE.timeZone;
    const day = todayIn(zone, round.now);
    const to = addDays(day, 1);
    while (from < to) {
      if (spent()) return false;
      const stop = isoOf(Math.min(dayStart(from) + 90 * DAY, dayStart(to)));
      const rows: Array<{ date: string; v: number }> = [];
      let pageToken: string | undefined;
      do {
        const body: J = { range: { start: civil(from), end: civil(stop) }, windowSizeDays: 1, pageSize: 90 };
        if (pageToken) body.pageToken = pageToken;
        const res = (await this.api.dailyRollUp(dt, body)) as {
          rollupDataPoints?: J[];
          nextPageToken?: string;
        };
        for (const r of res.rollupDataPoints ?? []) {
          const d = field(field(r, "civilStartTime"), "date");
          const date = `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
          const v = rollupValue(dt.name, r);
          if (v !== null) rows.push({ date, v });
        }
        pageToken = res.nextPageToken || undefined;
      } while (pageToken);
      this.write(round, (store) => {
        store.replaceRollups(dt.name, from as string, addDays(stop, -1), rows);
        // The place of the totals never moves back.
        if (stop >= to && (store.get<string>(key) ?? "") < day) store.set(key, day);
        if (round.whole.includes(cursor)) noteWhole(store, cursor, round, stop);
        round.cursor[cursor] = stop;
      });
      from = stop;
      this.windows++;
    }
    return true;
  }
}
