import { lowerBound, reserveFraction } from "./heart.ts";
import { mean, median } from "./stats.ts";
import { addDays, DAY, dateEpoch, type IsoDate, localDate } from "./time.ts";
import type { HrMinutes, Sleep, Span, Workout } from "./types.ts";

/** Per-minute picture of one local day. Index 0 is local midnight. NaN means unknown. */
export interface DayMinutes {
  date: IsoDate;
  steps: Float64Array;
  /** True where every step span feeding the minute was 60 s or shorter (cadence is trustworthy). */
  fine: Uint8Array;
  asleep: Uint8Array;
  workout: Uint8Array;
  /** Heart rate in the minute, NaN when none. */
  hr: Float64Array;
}

function blank(date: IsoDate): DayMinutes {
  return {
    date,
    steps: new Float64Array(1440),
    fine: new Uint8Array(1440).fill(1),
    asleep: new Uint8Array(1440),
    workout: new Uint8Array(1440),
    hr: new Float64Array(1440).fill(Number.NaN),
  };
}

/** Local midnight of `date` as an instant, using the UTC offset seen that day. */
function midnight(date: IsoDate, off: number): number {
  return dateEpoch(date) - off;
}

/**
 * Builds minute arrays for each date in [first, last]. Step spans are spread evenly over the
 * minutes they cover. `off` is the person's usual UTC offset for days with no data that carries one.
 */
export function dayMinutes(
  first: IsoDate,
  last: IsoDate,
  data: {
    steps: readonly Span[];
    sleeps: readonly Sleep[];
    workouts: readonly Workout[];
    hr: HrMinutes;
  },
  offOf: (t: number) => number,
): Map<IsoDate, DayMinutes> {
  const out = new Map<IsoDate, DayMinutes>();
  for (let d = first; d <= last; d = addDays(d, 1)) out.set(d, blank(d));
  // The clock can change within a day, on a flight or in the night of summer time: the span takes
  // in both, and each minute then finds its own day.
  const edge = (d: IsoDate, pick: (...offs: number[]) => number) =>
    midnight(d, pick(offOf(dateEpoch(d) - 43_200), offOf(dateEpoch(d) + 43_200)));
  const start0 = edge(first, Math.max);
  const end0 = edge(addDays(last, 1), Math.min);

  const each = (
    start: number,
    end: number,
    fn: (dm: DayMinutes, i: number, overlapS: number, t: number) => void,
    own?: number,
  ) => {
    // What brings its own clock is not cut at the edges of the others: a minute outside has no day.
    const s = own === undefined ? Math.max(start, start0) : start;
    const e = own === undefined ? Math.min(end, end0) : end;
    for (let t = s - (((s % 60) + 60) % 60); t < e; t += 60) {
      const off = own ?? offOf(t);
      const date = localDate(t, off);
      const dm = out.get(date);
      if (!dm) continue;
      const i = Math.floor((t - midnight(date, off)) / 60);
      if (i < 0 || i >= 1440) continue;
      fn(dm, i, Math.min(e, t + 60) - Math.max(s, t), t);
    }
  };

  // On a day the clock goes back, some minutes come twice. Their steps are added, and the sum of two
  // minutes is not a pace: which moment each minute was first seen at tells the two apart.
  const twice = new Set<IsoDate>();
  for (const d of out.keys()) if (offOf(dateEpoch(d) - 43_200) > offOf(dateEpoch(d) + 129_600)) twice.add(d);
  const seen = new Map<string, number>();
  for (const sp of data.steps) {
    // A step record is filed by the clock it was made on, as the day's total is (see steps.ts).
    const dur = Math.max(1, sp.end - sp.start);
    const fine = dur <= 60;
    each(
      sp.start,
      sp.end,
      (dm, i, ov, t) => {
        dm.steps[i] = (dm.steps[i] as number) + (sp.v * ov) / dur;
        if (!fine) dm.fine[i] = 0;
        if (!twice.has(dm.date)) return;
        const name = `${dm.date}|${i}`;
        const first = seen.get(name);
        if (first === undefined) seen.set(name, t);
        else if (first !== t) dm.fine[i] = 0;
      },
      sp.off,
    );
  }
  for (const sl of data.sleeps) {
    each(sl.start, sl.end, (dm, i) => {
      dm.asleep[i] = 1;
    });
    for (const st of sl.stages) {
      if (st.type !== "AWAKE" || st.end - st.start < 60) continue;
      each(st.start, st.end, (dm, i, ov) => {
        if (ov >= 30) dm.asleep[i] = 0;
      });
    }
  }
  for (const w of data.workouts) {
    each(w.start, w.end, (dm, i) => {
      dm.workout[i] = 1;
    });
  }
  const lo = lowerBound(data.hr, start0);
  const hi = lowerBound(data.hr, end0);
  for (let k = lo; k < hi; k++) {
    const t = data.hr.t[k] as number;
    const bpm = data.hr.bpm[k] as number;
    each(t, t + 60, (dm, i) => {
      dm.hr[i] = bpm;
    });
  }
  return out;
}

export interface Movement {
  steps: number;
  /** Minutes at 100+ steps/min (moderate) and 130+ (vigorous), from fine minutes only; null when the day has none. */
  brisk: number | null;
  vigorous: number | null;
  /** Mean of the day's 30 highest step-minutes; null without fine data. */
  peak30: number | null;
  /** Waking minutes (not asleep, not in a workout) with heart rate present: the worn waking time. */
  wornWaking: number;
  /** Waking worn minutes with no steps. */
  still: number | null;
  longestStill: number | null;
  stillBouts30: number | null;
  /** Share of waking minutes with heart rate present. */
  wear: number;
}

/** The share of waking minutes with heart rate that a day needs before its still time is counted. */
export const STILL_MIN_WEAR = 0.7;

/**
 * Cadence, stillness and peak-30 for one day. Stillness needs 70% heart-rate coverage while awake.
 * `upTo` limits the day to its first minutes (for a day still in progress).
 */
export function movement(dm: DayMinutes, upTo = 1440): Movement {
  let total = 0;
  let fineCount = 0;
  const fineSteps: number[] = [];
  let brisk = 0;
  let vig = 0;
  let waking = 0;
  let worn = 0;
  let still = 0;
  let run = 0;
  let longest = 0;
  let bouts30 = 0;
  let moving = 0;
  for (let i = 0; i < upTo; i++) {
    const st = dm.steps[i] as number;
    total += st;
    if (dm.fine[i] && st > 0) {
      fineCount++;
      fineSteps.push(st);
      if (st >= 100) brisk++;
      if (st >= 130) vig++;
    }
    if (dm.asleep[i]) {
      if (run >= 30) bouts30++;
      run = 0;
      continue;
    }
    waking++;
    const hasHr = !Number.isNaN(dm.hr[i] as number);
    if (!hasHr || dm.workout[i]) {
      if (run >= 30) bouts30++;
      run = 0;
      continue;
    }
    worn++;
    if (st < 1) {
      still++;
      run++;
      moving = 0;
      longest = Math.max(longest, run);
    } else if (++moving >= 2) {
      if (run >= 30) bouts30++;
      run = 0;
    }
  }
  if (run >= 30) bouts30++;
  const wear = waking ? worn / waking : 0;
  const okStill = wear >= STILL_MIN_WEAR;
  fineSteps.sort((a, b) => b - a);
  return {
    steps: total,
    brisk: fineCount ? brisk : null,
    vigorous: fineCount ? vig : null,
    peak30: fineSteps.length >= 30 ? (mean(fineSteps.slice(0, 30)) as number) : null,
    wornWaking: worn,
    still: okStill ? still : null,
    longestStill: okStill ? longest : null,
    stillBouts30: okStill ? bouts30 : null,
    wear,
  };
}

/** Steps taken by each hour of the day, cumulative: index h holds steps before (h + 1):00. */
export function cumulativeByHour(dm: DayMinutes): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m++) sum += dm.steps[h * 60 + m] as number;
    out.push(sum);
  }
  return out;
}

/** Median cumulative steps by hour over comparable earlier days (same workday or free-day class, last 28 days). */
export function usualByHour(
  days: Map<IsoDate, DayMinutes>,
  date: IsoDate,
  workdays: readonly number[],
): number[] | null {
  const cls = (d: IsoDate) => workdays.includes((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7);
  const curves: number[][] = [];
  for (let i = 1; i <= 28; i++) {
    const d = addDays(date, -i);
    const dm = days.get(d);
    if (!dm || cls(d) !== cls(date)) continue;
    const c = cumulativeByHour(dm);
    if ((c[23] as number) > 500) curves.push(c);
  }
  if (curves.length < 4) return null;
  return Array.from({ length: 24 }, (_, h) => median(curves.map((c) => c[h] as number)) as number);
}

export interface ActivityMinutes {
  moderate: number;
  vigorous: number;
}

/**
 * Moderate and vigorous minutes for a day. A minute is moderate at 100-129 steps/min or 40-59% of
 * heart-rate reserve inside a workout; vigorous at 130+ steps/min or 60%+ of reserve in a workout.
 * Each minute counts once, at its higher class.
 */
export function activityMinutes(
  dm: DayMinutes,
  rest: number | null,
  max: number | null,
  age: number,
): ActivityMinutes {
  let moderate = 0;
  let vigorous = 0;
  for (let i = 0; i < 1440; i++) {
    let cls = 0;
    const st = dm.steps[i] as number;
    if (dm.fine[i]) {
      if (st >= 130 && age < 61) cls = 2;
      else if (st >= 100) cls = 1;
    }
    const hr = dm.hr[i] as number;
    if (dm.workout[i] && rest !== null && max !== null && !Number.isNaN(hr)) {
      const r = reserveFraction(hr, rest, max);
      if (r >= 0.6) cls = 2;
      else if (r >= 0.4) cls = Math.max(cls, 1);
    }
    if (cls === 1) moderate++;
    if (cls === 2) vigorous++;
  }
  return { moderate, vigorous };
}

export interface Budget {
  asleep: number;
  workout: number;
  brisk: number;
  light: number;
  still: number;
  unknown: number;
}

/** The day as a closed 1,440-minute budget. Minutes after `upTo` (an index) are not counted yet. */
export function budget(dm: DayMinutes, upTo = 1440): Budget {
  const b: Budget = { asleep: 0, workout: 0, brisk: 0, light: 0, still: 0, unknown: 0 };
  for (let i = 0; i < upTo; i++) {
    const st = dm.steps[i] as number;
    if (dm.asleep[i]) b.asleep++;
    else if (dm.workout[i]) b.workout++;
    else if (dm.fine[i] && st >= 100) b.brisk++;
    else if (st >= 1) b.light++;
    else if (!Number.isNaN(dm.hr[i] as number)) b.still++;
    else b.unknown++;
  }
  return b;
}

export const MINUTES_PER_DAY = DAY / 60;
