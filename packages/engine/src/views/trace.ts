/**
 * One day as a line: heart rate through the 24 hours, against the person's own usual range at
 * that time of day, with what they were doing and how many steps they took. And the strip of days
 * the reader moves along.
 */

import { type Budget, budget, type DayMinutes } from "../activity.ts";
import type { Analysis } from "../analysis.ts";
import type { Headroom, Verdict } from "../headroom.ts";
import { median, quantile } from "../stats.ts";
import { addDays, clock, type IsoDate } from "../time.ts";
import { waitText } from "../words.ts";
import { lastDates } from "./shared.ts";
import { scoreFor } from "./today.ts";

/** Minutes in one point of the line. */
export const TRACE_BUCKET = 5;
/** The usual range is worked out for each quarter of an hour of the day. */
const SLOT = 15;
/** It looks back this many days and needs this many with a reading at that time. */
export const USUAL_DAYS = 28;
export const USUAL_MIN_DAYS = 7;

/** What most of a point's minutes were: asleep, training, brisk, light, still, or not known. */
export type TraceState = "asleep" | "training" | "brisk" | "light" | "still" | "unknown";

export interface DayTrace {
  date: IsoDate;
  isToday: boolean;
  /** Minutes in one point; index 0 starts at midnight. */
  bucket: number;
  /** The minute of the day the readings go to. */
  upTo: number;
  hr: Array<number | null>;
  /** The middle 80% of the person's own heart rate at this time of day; null while it forms. */
  usual: Array<[number, number] | null>;
  /** Runs of points above the usual range that movement does not explain: first and last index. */
  above: Array<[number, number]>;
  steps: number[];
  states: TraceState[];
  /** The minutes of the day in each state, counted minute by minute; null without readings. */
  totals: Budget | null;
  sessions: Array<{ start: number; end: number; label: string }>;
  /** Set while no part of the day has a usual range: "3 of 7 days". */
  wait: string | null;
  /** The day's result in one or two sentences. */
  lead: string;
}

function stateOf(dm: DayMinutes, from: number, to: number): TraceState {
  const n: Record<TraceState, number> = { asleep: 0, training: 0, brisk: 0, light: 0, still: 0, unknown: 0 };
  for (let i = from; i < to; i++) {
    const st = dm.steps[i] as number;
    if (dm.asleep[i]) n.asleep++;
    else if (dm.workout[i]) n.training++;
    else if (dm.fine[i] && st >= 100) n.brisk++;
    else if (st > 0) n.light++;
    else if (Number.isNaN(dm.hr[i] as number)) n.unknown++;
    else n.still++;
  }
  return (Object.entries(n) as Array<[TraceState, number]>).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

/** The median heart rate of some minutes of a day, or null without a reading. */
function hrOf(dm: DayMinutes, from: number, to: number): number | null {
  const xs: number[] = [];
  for (let i = from; i < to; i++) if (!Number.isNaN(dm.hr[i] as number)) xs.push(dm.hr[i] as number);
  return median(xs);
}

/**
 * The usual range for each quarter of an hour, from the days before `date`. Each day counts once,
 * and the quarters beside it count too, so that one late lunch does not cut a notch.
 */
function usualRange(a: Analysis, date: IsoDate): { slots: Array<[number, number] | null>; days: number } {
  const n = 1440 / SLOT;
  const days: Array<Array<number | null>> = [];
  for (const d of lastDates(addDays(date, -1), USUAL_DAYS)) {
    const dm = a.minutes.get(d);
    if (!dm) continue;
    const day = Array.from({ length: n }, (_, i) => hrOf(dm, i * SLOT, (i + 1) * SLOT));
    if (day.some((v) => v !== null)) days.push(day);
  }
  const slots = Array.from({ length: n }, (_, i): [number, number] | null => {
    const xs: number[] = [];
    let seen = 0;
    for (const day of days) {
      const near = [day[(i + n - 1) % n], day[i], day[(i + 1) % n]].filter((v): v is number => v != null);
      if (!near.length) continue;
      seen++;
      xs.push(...near);
    }
    if (seen < USUAL_MIN_DAYS) return null;
    return [quantile(xs, 0.1) as number, quantile(xs, 0.9) as number];
  });
  return { slots, days: days.length };
}

/**
 * A point is above usual from this many beats over the range on: less can be the sensor. At rest a
 * wrist sensor is 6 to 8 bpm off an ECG from second to second (Nissen 2022); the median of five
 * minutes takes a part of that away.
 */
export const ABOVE_BPM = 5;
/** A stretch above the usual range is said from this many minutes on; shorter ones are everyday. */
export const STRETCH_MIN = 30;
/** Dips back into the range this short do not end a stretch. */
const DIP_MIN = 10;

type Line = Pick<DayTrace, "hr" | "usual" | "states" | "bucket">;

/** Exercise and a brisk walk explain a high heart rate; nothing is marked there. */
const EXPLAINED = new Set<TraceState>(["training", "brisk"]);

/** The points above the usual range that movement does not explain, as runs of neighbours. */
export function abovePoints(t: Omit<Line, "bucket">): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  t.hr.forEach((v, i) => {
    const u = t.usual[i];
    if (v === null || !u || v < u[1] + ABOVE_BPM || EXPLAINED.has(t.states[i] as TraceState)) return;
    const last = out.at(-1);
    if (last && last[1] === i - 1) last[1] = i;
    else out.push([i, i]);
  });
  // One point alone is five minutes: too short to be anything.
  return out.filter(([a, b]) => b > a);
}

/** The longest stretch above usual, over short dips, as minutes of the day; null when none is long. */
export function aboveUsual(t: Line): { from: number; to: number } | null {
  let best: [number, number] | null = null;
  let now: [number, number] | null = null;
  for (const [from, to] of abovePoints(t)) {
    now = now && (from - now[1] - 1) * t.bucket <= DIP_MIN ? [now[0], to] : [from, to];
    if (!best || now[1] - now[0] > best[1] - best[0]) best = now;
  }
  if (!best || (best[1] - best[0] + 1) * t.bucket < STRETCH_MIN) return null;
  return { from: best[0] * t.bucket, to: (best[1] + 1) * t.bucket };
}

const STATE_WORD: Partial<Record<TraceState, string>> = { asleep: "asleep", training: "in training" };

export function traceView(a: Analysis): DayTrace {
  const date = a.ds.date;
  const isToday = date === a.today;
  const upTo = isToday ? a.liveMinute : 1440;
  const n = 1440 / TRACE_BUCKET;
  const dm = a.minutes.get(date);
  const { slots, days } = usualRange(a, date);
  const hr: DayTrace["hr"] = [];
  const steps: number[] = [];
  const states: TraceState[] = [];
  for (let i = 0; i < n; i++) {
    const from = i * TRACE_BUCKET;
    const to = Math.min(from + TRACE_BUCKET, upTo);
    if (!dm || to <= from) {
      hr.push(null);
      steps.push(0);
      states.push("unknown");
      continue;
    }
    const v = hrOf(dm, from, to);
    hr.push(v === null ? null : Math.round(v));
    let s = 0;
    for (let k = from; k < to; k++) s += dm.steps[k] as number;
    steps.push(Math.round(s));
    states.push(stateOf(dm, from, to));
  }
  const usual = hr.map((_, i): [number, number] | null => {
    const s = slots[Math.floor((i * TRACE_BUCKET) / SLOT)];
    return s ? [Math.round(s[0]), Math.round(s[1])] : null;
  });
  const formed = usual.some((u) => u !== null);

  const at = (i: number) => clock(i * TRACE_BUCKET);
  const word = (i: number) => {
    const w = STATE_WORD[states[i] as TraceState];
    return w ? ` ${w}` : "";
  };
  const above = aboveUsual({ hr, usual, states, bucket: TRACE_BUCKET });
  let lead = isToday ? "No readings yet today." : "No readings on this day.";
  let hi = -1;
  let lo = -1;
  hr.forEach((v, i) => {
    if (v === null) return;
    if (hi < 0 || v > (hr[hi] as number)) hi = i;
    if (lo < 0 || v < (hr[lo] as number)) lo = i;
  });
  if (hi >= 0)
    lead = `Highest ${hr[hi]} bpm at ${at(hi)}${word(hi)}, lowest ${hr[lo]} at ${at(lo)}${word(lo)}.`;
  // What was unusual comes first: it is what the chart is for.
  if (above) lead = `Above usual from ${clock(above.from)} to ${clock(above.to)} without exercise. ${lead}`;

  return {
    date,
    isToday,
    bucket: TRACE_BUCKET,
    upTo,
    hr,
    usual,
    above: abovePoints({ hr, usual, states }),
    steps,
    states,
    totals: dm && upTo > 0 ? budget(dm, upTo) : null,
    sessions: a.sessions
      .filter((s) => s.date === date)
      .map((s) => ({ start: s.startMin, end: Math.min(1440, s.startMin + s.minutes), label: s.label })),
    wait: formed ? null : waitText(days, USUAL_MIN_DAYS, "days"),
    lead,
  };
}

/** One day of the strip. */
export interface StripDay {
  date: IsoDate;
  score: number | null;
  verdict: Verdict | null;
  provisional: boolean;
}

/** The days the reader can move along: the last eight weeks, the newest last. */
export function daysView(a: Analysis): { days: StripDay[] } {
  return {
    days: lastDates(a.ds.date, 56).map((date) => {
      const h: Headroom = scoreFor(a, date).h;
      return { date, score: h.score, verdict: h.verdict, provisional: h.provisional !== null };
    }),
  };
}
