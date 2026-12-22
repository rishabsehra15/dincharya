/**
 * The portal's own count of steps from the records of several devices.
 *
 * Google's reconciled stream handles a phone and a watch well, but it also takes an app's whole-day
 * step total (WHOOP writes one record for the day into Apple Health) and spreads it into every gap
 * between the finer records, the night included. A day then counts about twice. So the portal
 * keeps the raw records and counts itself: measurements only, the most trusted device first, and
 * no moment counted twice. A whole-day total is kept apart, as that app's count for the day: the
 * day's steps are the larger of the two counts, never their sum.
 *
 * The raw records are what is synced. Everything shown comes from them through `derive`, a pure
 * function, so what is stored never depends on the windows the records were read in.
 */

import type { DataPoint } from "@dincharya/google-health";
import type { SpanRow, Store } from "@dincharya/store";
import { epoch, offset } from "./parse.ts";

type J = Record<string, unknown>;

const DAY = 86_400;
/** A record longer than this is a summary an app wrote for a day, not a measurement. */
export const SUMMARY_S = 3 * 3600;
/** Longer than this, a total covers more than one day and cannot be set against a day's records. */
export const DAY_TOTAL_MAX_S = 36 * 3600;
/**
 * The largest UTC offset a record is filed under. No zone is more than 14 hours from UTC; an
 * offset beyond this is not one, and its record is filed under UTC.
 */
const MAX_OFFSET_S = 18 * 3600;
/** Where the merged measured records are kept. The raw records are kept under the same name. */
export const STEPS = "steps";
/** Where an app's whole-day step totals are kept, apart from the measured records. */
export const STEPS_DAY_TOTAL = "steps-day-total";

/**
 * How far a source is trusted for steps, lowest first: a Google or Fitbit tracker worn all day,
 * then any other worn device (a watch), then a phone, then an app with no device behind it.
 */
export function sourceRank(p: J): number {
  const ds = (p.dataSource ?? {}) as J;
  const device = ds.device as J | undefined;
  if (ds.platform === "FITBIT") return 0;
  if (!device) return 3;
  return device.formFactor === "PHONE" ? 2 : 1;
}

/**
 * The step records of an answer as they are kept: `v` is the count and `src` the source rank. A
 * record is named by its rank, start and end. Of two with one name the larger count is kept, and
 * of two with the same count the one with the smaller offset. The records come out in a fixed
 * order. So the result does not depend on the order of the answer in any way.
 */
export function rawSteps(points: readonly DataPoint[]): SpanRow[] {
  const byName = new Map<string, SpanRow>();
  for (const p of points) {
    const body = ((p as J).steps ?? {}) as J;
    const iv = (body.interval ?? {}) as J;
    const count = Number.parseFloat(String(body.count));
    const start = epoch(iv.startTime);
    if (!Number.isFinite(start) || !Number.isFinite(count) || count < 0) continue;
    // A record with no length (Apple writes some) still stands for a moment of walking.
    const end = Math.max(iv.endTime ? epoch(iv.endTime) || start : start, start + 1);
    const zone = offset(iv.startUtcOffset);
    const off = Math.abs(zone) <= MAX_OFFSET_S ? zone : 0;
    const row = { start, end, off, v: count, src: String(sourceRank(p as J)) };
    const name = `${row.src}|${start}|${end}`;
    const have = byName.get(name);
    if (!have || row.v > have.v || (row.v === have.v && row.off < have.off)) byName.set(name, row);
  }
  return [...byName.values()].sort(inOrder);
}

/** One order for records, down to the last field: start, end, source, larger count, smaller offset. */
const inOrder = (a: SpanRow, b: SpanRow): number =>
  a.start - b.start || a.end - b.end || a.src.localeCompare(b.src) || b.v - a.v || a.off - b.off;

type Interval = [number, number];

/** The parts of [s, e) that `covered` (sorted, not overlapping) leaves free. */
function free(covered: readonly Interval[], s: number, e: number, from: number): Interval[] {
  const out: Interval[] = [];
  let at = s;
  for (let i = from; i < covered.length && (covered[i] as Interval)[0] < e; i++) {
    const [cs, ce] = covered[i] as Interval;
    if (ce <= at) continue;
    if (cs > at) out.push([at, cs]);
    at = Math.max(at, ce);
    if (at >= e) break;
  }
  if (at < e) out.push([at, e]);
  return out;
}

/** Two sorted lists of intervals as one sorted list without overlaps. */
function union(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  const all = [...a, ...b].sort((x, y) => x[0] - y[0]);
  const out: Interval[] = [];
  for (const [s, e] of all) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

const isoOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
/** The local date a merged span belongs to: the one it starts on, and it ends there too (see `byDay`). */
export const spanDate = (s: SpanRow): string => isoOf(s.start + s.off);
/** The local date a whole-day total belongs to: the one its middle lies on. */
export const dayTotalDate = (s: SpanRow): string => isoOf(Math.floor((s.start + s.end) / 2) + s.off);

/** A span cut at each local midnight inside it, so that each day gets the steps of its own part. */
function byDay(s: SpanRow): SpanRow[] {
  const out: SpanRow[] = [];
  for (let at = s.start; at < s.end; ) {
    const midnight = (Math.floor((at + s.off) / DAY) + 1) * DAY - s.off;
    const end = Math.min(midnight, s.end);
    out.push({ ...s, start: at, end, v: (s.v * (end - at)) / (s.end - s.start) });
    at = end;
  }
  return out;
}

export interface DerivedSteps {
  /** The measured records as one stream; each keeps its own length, or its part of each day. */
  spans: SpanRow[];
  /** Whole-day totals written by an app: one span each, never spread over the day. */
  dayTotals: SpanRow[];
  /** The steps of each local date that has any, by date. */
  totals: Array<{ date: string; v: number }>;
}

/**
 * Everything the portal shows of steps, from the raw records alone.
 *
 * The measured records become one stream. Each keeps its own length, so minute-level records stay
 * minute-level. Where two records cover the same time, the more trusted source counts and the
 * other gives only the part of its time that nothing better covers.
 *
 * A day's steps are the merged measured records, or an app's own total for that day when that is
 * larger. A device misses steps only when it is not worn, so the larger count is the fuller one.
 */
export function derive(raw: readonly SpanRow[]): DerivedSteps {
  const fine = raw.filter((r) => r.end - r.start <= SUMMARY_S);
  const spans: SpanRow[] = [];
  let covered: Interval[] = [];

  for (const rank of ["0", "1", "2", "3"]) {
    const mine = fine.filter((r) => r.src === rank).sort(inOrder);
    const own: Interval[] = [];
    let from = 0;
    let ownEnd = Number.NEGATIVE_INFINITY;
    for (const r of mine) {
      // Records of one source do not count their own overlap twice either.
      const s = Math.max(r.start, Math.min(ownEnd, r.end));
      while (from < covered.length && (covered[from] as Interval)[1] <= r.start) from++;
      if (s < r.end)
        for (const [ps, pe] of free(covered, s, r.end, from)) {
          const v = (r.v * (pe - ps)) / (r.end - r.start);
          if (v > 0) spans.push(...byDay({ start: ps, end: pe, off: r.off, v, src: "merged" }));
        }
      own.push([r.start, r.end]);
      ownEnd = Math.max(ownEnd, r.end);
    }
    covered = union(covered, own);
  }
  spans.sort(inOrder);

  // An app can write its total for a day more than once, from the same moment on. One total is
  // kept for a moment, the largest; the order below leaves nothing to the order of `raw`.
  const dayTotals = raw
    .filter((r) => r.end - r.start > SUMMARY_S && r.end - r.start <= DAY_TOTAL_MAX_S)
    .sort(
      (a, b) =>
        a.start - b.start || b.v - a.v || b.end - a.end || a.src.localeCompare(b.src) || a.off - b.off,
    )
    .filter((r, i, all) => i === 0 || r.start !== all[i - 1]?.start)
    .map((r) => ({ start: r.start, end: r.end, off: r.off, v: r.v, src: "day-total" }));

  const sums = new Map<string, number>();
  for (const s of spans) sums.set(spanDate(s), (sums.get(spanDate(s)) ?? 0) + s.v);
  const apps = new Map<string, number>();
  for (const t of dayTotals) apps.set(dayTotalDate(t), Math.max(apps.get(dayTotalDate(t)) ?? 0, t.v));
  const totals = [...new Set([...sums.keys(), ...apps.keys()])]
    .sort()
    .map((date) => ({ date, v: Math.max(sums.get(date) ?? 0, apps.get(date) ?? 0) }));
  return { spans, dayTotals, totals };
}

/**
 * Stores the step records of the window [start, end) and puts right everything that comes from
 * them.
 *
 * The raw records: a window is the records that start in it, and nothing else. Those of the
 * answer that start in it are kept, and a stored one that starts in it and is not in the answer
 * goes. A record of the answer that starts outside the window is left to its own window. So the
 * stored raw records are the ones Google has, for every window that was read.
 *
 * What comes from them: a record changes rows of few local dates, none earlier than one day
 * before it starts and none later than two days after (a whole-day total is at most 36 hours
 * long, a measured record at most 3, an offset at most 18 hours). So the rows of every local date
 * from two days before the window to two days after it are made again by `derive` and replace
 * the stored ones whole. `derive` gets the raw records of two more days on each side, which is
 * every record those dates depend on.
 */
export function storeSteps(store: Store, pts: readonly DataPoint[], start: number, end: number): void {
  store.replaceRaw(STEPS, start, end, rawSteps(pts));
  const first = isoOf(start - 2 * DAY);
  const last = isoOf(end + 2 * DAY);
  const from = Date.parse(`${first}T00:00:00Z`) / 1000 - 2 * DAY;
  const to = Date.parse(`${last}T00:00:00Z`) / 1000 + 3 * DAY;
  const within = (date: string) => date >= first && date <= last;
  const made = derive(store.raw(STEPS, from, to));
  const spans = (s: SpanRow) => within(spanDate(s));
  const dayTotals = (s: SpanRow) => within(dayTotalDate(s));
  store.replaceSpans(STEPS, from, to, made.spans.filter(spans), spans);
  store.replaceSpans(STEPS_DAY_TOTAL, from, to, made.dayTotals.filter(dayTotals), dayTotals);
  store.replaceRollups(
    STEPS,
    first,
    last,
    made.totals.filter((t) => within(t.date)),
  );
}
