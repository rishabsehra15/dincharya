import { mean, sd } from "./stats.ts";
import { addDays, clock, DAY, type IsoDate, localDate, localMinute, MIN } from "./time.ts";
import type { Sleep } from "./types.ts";

export interface Night {
  date: IsoDate;
  sleep: Sleep;
  asleepMin: number;
  inBedMin: number;
  efficiency: number;
  /** Bedtime as minutes after local noon, so 23:30 is 690 and 00:30 is 750. */
  bedMin: number;
  /** Wake time as minutes after local midnight. */
  wakeMin: number;
  /** Midpoint of sleep, minutes after local noon. */
  midMin: number;
  napMin: number;
}

/** A nap: flagged by the source, or under 3 hours starting between 09:00 and 20:00 local. */
export function isNap(s: Sleep): boolean {
  if (s.nap) return true;
  const start = localMinute(s.start, s.startOff);
  return s.end - s.start < 3 * 3600 && start >= 9 * 60 && start < 20 * 60;
}

export function asleepMinutes(s: Sleep): number {
  if (s.asleepMin !== null) return s.asleepMin;
  if (s.stages.length) {
    return s.stages.filter((x) => x.type !== "AWAKE").reduce((a, x) => a + (x.end - x.start) / MIN, 0);
  }
  return (s.end - s.start) / MIN;
}

/**
 * One night per wake date. When a date has several main sleeps, the one flagged main wins,
 * then the longest. Naps add to that date's nap minutes.
 */
export function nights(sleeps: readonly Sleep[]): Map<IsoDate, Night> {
  const out = new Map<IsoDate, Night>();
  const naps = new Map<IsoDate, number>();
  for (const s of sleeps) {
    const date = localDate(s.end, s.endOff);
    if (isNap(s)) {
      naps.set(date, (naps.get(date) ?? 0) + asleepMinutes(s));
      continue;
    }
    const old = out.get(date);
    const rank = (x: Sleep) => [x.main ? 1 : 0, x.end - x.start];
    const [m1, d1] = rank(s);
    const [m0, d0] = old ? rank(old.sleep) : [-1, -1];
    if (old && (m1 as number) < (m0 as number)) continue;
    if (old && m1 === m0 && (d1 as number) <= (d0 as number)) continue;
    const inBed = (s.end - s.start) / MIN;
    const asleep = asleepMinutes(s);
    const bed = (localMinute(s.start, s.startOff) - 720 + 1440) % 1440;
    out.set(date, {
      date,
      sleep: s,
      asleepMin: asleep,
      inBedMin: inBed,
      efficiency: inBed > 0 ? asleep / inBed : 0,
      bedMin: bed,
      wakeMin: localMinute(s.end, s.endOff),
      midMin: bed + inBed / 2,
      napMin: 0,
    });
  }
  for (const [date, m] of naps) {
    const n = out.get(date);
    if (n) n.napMin = m;
  }
  return out;
}

export interface SleepPlan {
  /** Minutes between the target bedtime and the target wake time. */
  windowMin: number;
  /** Minutes the window is shorter than the need; 0 when it is long enough. */
  gapMin: number;
  /** The latest time to be asleep for the full need before the wake time, "HH:MM". */
  asleepBy: string;
  /**
   * The one bedtime target, "HH:MM": the profile's bedtime or, when the window is shorter than the
   * need, the time that still gives the need. Every page judges bedtime against this time.
   */
  bedtime: string;
  /** The target as the pages word it: "Asleep by 23:30", or "Bed by 23:00" when the window holds the need. */
  text: string;
}

const clockMin = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

/** What the profile's bedtime, wake time and need allow together. */
export function sleepPlan(p: { bedtime: string; wakeTime: string; sleepNeedH: number }): SleepPlan {
  const wake = clockMin(p.wakeTime);
  const windowMin = (wake - clockMin(p.bedtime) + 1440) % 1440;
  const needMin = Math.round(p.sleepNeedH * 60);
  const gapMin = Math.max(0, needMin - windowMin);
  const asleepBy = clock(wake - needMin);
  return {
    windowMin,
    gapMin,
    asleepBy,
    bedtime: gapMin > 0 ? asleepBy : p.bedtime,
    text: gapMin > 0 ? `Asleep by ${asleepBy}` : `Bed by ${p.bedtime}`,
  };
}

/** More hours short than this over 14 days is outside the target. */
export const SHORTFALL_OUT_H = 7;

/**
 * An average night against the need: up to this many hours under it is still good, and from the
 * second number on it needs a change. Week's review and the Sleep page share the two.
 */
export const SLEEP_AVERAGE_WATCH_H = 0.5;
export const SLEEP_AVERAGE_ACT_H = 1.25;

/** Hours short of `needH` summed over the `days` nights ending on `date` (naps count). Null with under half the nights. */
export function shortfall(ns: Map<IsoDate, Night>, date: IsoDate, needH: number, days = 14): number | null {
  let total = 0;
  let seen = 0;
  for (let i = 0; i < days; i++) {
    const n = ns.get(addDays(date, -i));
    if (!n) continue;
    seen++;
    total += Math.max(0, needH * 60 - (n.asleepMin + n.napMin));
  }
  return seen >= days / 2 ? total / 60 : null;
}

/**
 * The regularity index needs this many days of minute pairs. A pair is the same minute on two
 * days in a row, with a known state on both.
 */
export const SRI_MIN_PAIR_DAYS = 5;

export interface Regularity {
  /** The Sleep Regularity Index; null while the pairs are fewer than SRI_MIN_PAIR_DAYS days. */
  index: number | null;
  /**
   * The whole days of minute pairs there are: what the index is judged by. Two days in a row
   * that each have a night give one day of pairs, but the minutes before the first sleep and
   * after the last wake time are unknown. So seven nights in a row give the five days, and a
   * night that is missing takes away the days on both sides of it.
   */
  pairDays: number;
}

/**
 * Sleep Regularity Index (Phillips 2017) over the `days` local days ending on `date`:
 * 200 x (share of minute pairs 24 h apart in the same state - 0.5). Minutes outside the
 * first-to-last session span are missing. Needs SRI_MIN_PAIR_DAYS days of pairs. Naps count as sleep.
 */
export function sri(sleeps: readonly Sleep[], date: IsoDate, days = 14): number | null {
  return regularity(sleeps, date, days).index;
}

/** The index of `sri`, with the count of pair days that it rests on or still waits for. */
export function regularity(sleeps: readonly Sleep[], date: IsoDate, days = 14): Regularity {
  const first = addDays(date, -(days - 1));
  const off =
    sleeps.find((s) => localDate(s.end, s.endOff) === date)?.endOff ?? sleeps[sleeps.length - 1]?.endOff ?? 0;
  const t0 = Date.parse(`${first}T00:00:00Z`) / 1000 - off;
  const n = days * 1440;
  const state = new Int8Array(n).fill(-1);
  let covered = 0;
  for (const s of sleeps) {
    if (s.end <= t0 || s.start >= t0 + days * DAY) continue;
    for (let t = Math.max(s.start, t0); t < Math.min(s.end, t0 + days * DAY); t += 60) {
      const i = Math.floor((t - t0) / 60);
      const awake = s.stages.some((x) => x.type === "AWAKE" && x.start <= t && t < x.end);
      state[i] = awake ? 0 : 1;
      covered++;
    }
  }
  if (!covered) return { index: null, pairDays: 0 };
  // Minutes between recorded sessions are awake. Minutes before the first session or after the
  // last one are unknown, and so is a whole day that has no session ending on it.
  const inWindow = sleeps.filter((s) => s.end > t0 && s.start < t0 + days * DAY);
  const spanStart = Math.floor((Math.min(...inWindow.map((s) => s.start)) - t0) / 60);
  const spanEnd = Math.floor((Math.max(...inWindow.map((s) => s.end)) - t0) / 60);
  for (let d = 0; d < days; d++) {
    const day = addDays(first, d);
    const has = sleeps.some((s) => localDate(s.end, s.endOff) === day);
    for (let m = 0; m < 1440; m++) {
      const i = d * 1440 + m;
      if (state[i] === -1) state[i] = has && i >= spanStart && i < spanEnd ? 0 : -1;
    }
  }
  let same = 0;
  let pairs = 0;
  for (let i = 0; i + 1440 < n; i++) {
    const a = state[i] as number;
    const b = state[i + 1440] as number;
    if (a < 0 || b < 0) continue;
    pairs++;
    if (a === b) same++;
  }
  const pairDays = Math.floor(pairs / 1440);
  return { index: pairDays < SRI_MIN_PAIR_DAYS ? null : 200 * (same / pairs - 0.5), pairDays };
}

export interface Timing {
  bedSd: number;
  wakeSd: number;
  bedMean: number;
  wakeMean: number;
  n: number;
}

/** Spread of bedtime and wake time over the `days` nights ending on `date` (needs 7). */
export function timing(ns: Map<IsoDate, Night>, date: IsoDate, days = 14): Timing | null {
  const win: Night[] = [];
  for (let i = 0; i < days; i++) {
    const n = ns.get(addDays(date, -i));
    if (n) win.push(n);
  }
  if (win.length < 7) return null;
  return {
    bedSd: sd(win.map((n) => n.bedMin)) as number,
    wakeSd: sd(win.map((n) => n.wakeMin)) as number,
    bedMean: mean(win.map((n) => n.bedMin)) as number,
    wakeMean: mean(win.map((n) => n.wakeMin)) as number,
    n: win.length,
  };
}

/**
 * Social jetlag (Wittmann 2006): |midsleep on free days - midsleep on workdays|, in minutes,
 * over the last 28 nights. A night belongs to the day it ends on; a free night precedes a free day.
 */
export function socialJetlag(
  ns: Map<IsoDate, Night>,
  date: IsoDate,
  workdays: readonly number[],
  days = 28,
): number | null {
  const work: number[] = [];
  const free: number[] = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(date, -i);
    const n = ns.get(d);
    if (!n) continue;
    const wd = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
    (workdays.includes(wd) ? work : free).push(n.midMin);
  }
  if (work.length < 4 || free.length < 2) return null;
  return Math.abs((mean(free) as number) - (mean(work) as number));
}
