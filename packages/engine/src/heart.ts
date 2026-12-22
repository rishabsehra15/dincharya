import { mean, median } from "./stats.ts";
import type { HrMinutes, MinuteHr, Sample, Sex, Sleep, Workout } from "./types.ts";

/** Per-minute medians of raw heart-rate samples; the median drops short optical spikes. */
export function minuteMedians(samples: readonly Sample[]): MinuteHr[] {
  const buckets = new Map<number, { off: number; vs: number[] }>();
  for (const s of samples) {
    const m = s.t - (((s.t % 60) + 60) % 60);
    const b = buckets.get(m);
    if (b) b.vs.push(s.v);
    else buckets.set(m, { off: s.off, vs: [s.v] });
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, b]) => ({ t, off: b.off, bpm: median(b.vs) as number, n: b.vs.length }));
}

/** Index of the first minute at or after t. */
export function lowerBound(minutes: HrMinutes, t: number): number {
  let lo = 0;
  let hi = minutes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((minutes.t[mid] as number) < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The minutes in [start, end), one object each: for a night or a workout, not for a history. */
export function minutesIn(minutes: HrMinutes, start: number, end: number): MinuteHr[] {
  const out: MinuteHr[] = [];
  const hi = lowerBound(minutes, end);
  for (let i = lowerBound(minutes, start); i < hi; i++)
    out.push({
      t: minutes.t[i] as number,
      off: minutes.off[i] as number,
      bpm: minutes.bpm[i] as number,
      n: minutes.n[i] as number,
    });
  return out;
}

/** Lowest mean of any window of `windowS` seconds that holds at least `minPoints` values and ends inside [start, end). */
export function lowestWindow(
  pts: readonly MinuteHr[],
  windowS: number,
  end: number,
  minPoints: number,
): number | null {
  let low: number | null = null;
  let j = 0;
  let run = 0;
  for (let i = 0; i < pts.length; i++) {
    const t0 = (pts[i] as MinuteHr).t;
    while (j < pts.length && (pts[j] as MinuteHr).t < t0 + windowS) {
      run += (pts[j] as MinuteHr).bpm;
      j++;
    }
    if (t0 + windowS <= end && j - i >= minPoints) {
      const m = run / (j - i);
      low = low === null ? m : Math.min(low, m);
    }
    run -= (pts[i] as MinuteHr).bpm;
  }
  return low;
}

export interface SleepingHr {
  mean: number;
  low30: number | null;
  low2h: number | null;
  n: number;
}

/**
 * Heart rate across a sleep session. Windows are measured in time, not samples, because some
 * sources record one value every few minutes. Needs 12 minutes with data.
 */
export function sleepingHr(minutes: HrMinutes, sleep: Sleep): SleepingHr | null {
  const pts = minutesIn(minutes, sleep.start, sleep.end);
  if (pts.length < 12) return null;
  return {
    mean: mean(pts.map((p) => p.bpm)) as number,
    low30: lowestWindow(pts, 1800, sleep.end, 5),
    low2h: lowestWindow(pts, 7200, sleep.end, 20),
    n: pts.length,
  };
}

/** Banister constants by sex. */
export function banisterK(sex: Sex): { k: number; c: number } {
  return sex === "female" ? { k: 0.86, c: 1.67 } : { k: 0.64, c: 1.92 };
}

export function reserveFraction(bpm: number, rest: number, max: number): number {
  return Math.min(1, Math.max(0, (bpm - rest) / (max - rest)));
}

/** Banister TRIMP over minute heart rates: sum of HRr x k x e^(c x HRr), one term per minute. */
export function trimp(minutes: readonly { bpm: number }[], rest: number, max: number, sex: Sex): number {
  const { k, c } = banisterK(sex);
  let total = 0;
  for (const m of minutes) {
    const r = reserveFraction(m.bpm, rest, max);
    total += r * k * Math.exp(c * r);
  }
  return total;
}

export const ZONE_EDGES = [0.5, 0.6, 0.7, 0.8, 0.9] as const;

/** Minutes in zones 1-5 of heart-rate reserve; below zone 1 is not counted. */
export function zoneMinutes(minutes: readonly { bpm: number }[], rest: number, max: number): number[] {
  const out = [0, 0, 0, 0, 0];
  for (const m of minutes) {
    const r = reserveFraction(m.bpm, rest, max);
    for (let z = 4; z >= 0; z--) {
      if (r >= (ZONE_EDGES[z] as number)) {
        out[z] = (out[z] as number) + 1;
        break;
      }
    }
  }
  return out;
}

export function zoneFloors(rest: number, max: number): number[] {
  return ZONE_EDGES.map((e) => Math.round(rest + e * (max - rest)));
}

/** Tanaka 2001: 208 - 0.7 x age. */
export function tanakaMax(age: number): number {
  return Math.round(208 - 0.7 * age);
}

/**
 * Highest 30-second rolling mean of raw samples inside one workout, after removing optical
 * spikes: a sample that differs by more than 25 bpm from the median of its 10 neighbours is dropped.
 */
export function peak30s(samples: readonly Sample[]): number | null {
  if (samples.length < 5) return null;
  const s = [...samples].sort((a, b) => a.t - b.t);
  const clean: Sample[] = [];
  for (let i = 0; i < s.length; i++) {
    const nb = s
      .slice(Math.max(0, i - 5), i)
      .concat(s.slice(i + 1, i + 6))
      .map((x) => x.v);
    const m = median(nb);
    if (m === null || Math.abs((s[i] as Sample).v - m) <= 25) clean.push(s[i] as Sample);
  }
  let best: number | null = null;
  let j = 0;
  let run = 0;
  for (let i = 0; i < clean.length; i++) {
    const t0 = (clean[i] as Sample).t;
    while (j < clean.length && (clean[j] as Sample).t < t0 + 30) {
      run += (clean[j] as Sample).v;
      j++;
    }
    if (j - i >= 5) {
      const m = run / (j - i);
      best = best === null ? m : Math.max(best, m);
    }
    run -= (clean[i] as Sample).v;
  }
  return best;
}

export interface HrLimits {
  rest: number;
  max: number;
  maxSource: "setting" | "observed" | "formula";
  observedMax: number | null;
}

/**
 * Resting and maximum heart rate for zones. Rest: median of the last 7 nightly lowest 2-hour
 * means. Max: setting, else the highest workout peak confirmed by another within 3 bpm, else Tanaka;
 * an observed maximum below the formula is not trusted to be maximal, so the formula wins then.
 */
export function hrLimits(
  nightlyLow2h: readonly number[],
  workoutPeaks: readonly number[],
  age: number,
  override: number | null,
): HrLimits | null {
  const rest = median(nightlyLow2h.slice(-7));
  if (rest === null) return null;
  const peaks = [...workoutPeaks].sort((a, b) => b - a);
  let observed: number | null = null;
  for (let i = 0; i + 1 < peaks.length; i++) {
    if ((peaks[i] as number) - (peaks[i + 1] as number) <= 3) {
      observed = Math.round(peaks[i] as number);
      break;
    }
  }
  if (override) return { rest, max: override, maxSource: "setting", observedMax: observed };
  const formula = tanakaMax(age);
  if (observed !== null && observed > formula)
    return { rest, max: observed, maxSource: "observed", observedMax: observed };
  return { rest, max: formula, maxSource: "formula", observedMax: observed };
}

const STRENGTH = new Set([
  "STRENGTH_TRAINING",
  "WEIGHTLIFTING",
  "WEIGHTS",
  "FREE_WEIGHTS",
  "WEIGHT_MACHINES",
  "POWERLIFTING",
  "FUNCTIONAL_STRENGTH_TRAINING",
  "CROSSFIT",
  "CIRCUIT_TRAINING",
  "CALISTHENICS",
  "BODY_WEIGHT",
  "RESISTANCE_BANDS",
  "CORE_TRAINING",
  "TRX",
  "WORKOUT",
]);
const RUN = new Set(["RUNNING", "TRAIL_RUN", "INCLINE_RUN", "TRACK_AND_FIELD"]);
const WALK = new Set([
  "WALKING",
  "HIKING",
  "TREADMILL_WALK",
  "INCLINE_WALK",
  "POWER_WALKING",
  "NORDIC_WALKING",
  "STROLLER_WALK",
  "WALK_WITH_WEIGHTS",
  "RUCKING",
]);

export type WorkoutClass = "strength" | "run" | "walk" | "cardio";

export function classify(w: Workout): WorkoutClass {
  if (STRENGTH.has(w.type)) return "strength";
  if (RUN.has(w.type)) return "run";
  if (WALK.has(w.type)) return "walk";
  return "cardio";
}

/**
 * Workouts recorded by two devices (a watch and a treadmill, say) count once: a workout that
 * overlaps an earlier kept one by more than half of the shorter is dropped, keeping the one with distance.
 */
export function dedupeWorkouts(ws: readonly Workout[]): Workout[] {
  const sorted = [...ws].sort((a, b) => a.start - b.start);
  const kept: Workout[] = [];
  for (const w of sorted) {
    const prev = kept[kept.length - 1];
    if (prev) {
      const overlap = Math.min(prev.end, w.end) - Math.max(prev.start, w.start);
      const shorter = Math.min(prev.end - prev.start, w.end - w.start);
      if (shorter > 0 && overlap > shorter / 2) {
        if (prev.distanceM === null && w.distanceM !== null) kept[kept.length - 1] = w;
        continue;
      }
    }
    kept.push(w);
  }
  return kept;
}
