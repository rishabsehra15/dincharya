import { mean, median, sd } from "./stats.ts";
import { addDays, type IsoDate } from "./time.ts";

export type DayMap = Map<IsoDate, number>;

/** Values for the dates date+from ... date+to (both inclusive, offsets in days). */
export function windowValues(map: DayMap, date: IsoDate, from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i <= to; i++) {
    const v = map.get(addDays(date, i));
    if (v !== undefined && Number.isFinite(v)) out.push(v);
  }
  return out;
}

export interface Baseline {
  mean: number;
  sd: number;
  median: number;
  n: number;
}

/** Baseline from the `days` dates before `date` (the date itself excluded). Null with fewer than `minN` values. */
export function baseline(map: DayMap, date: IsoDate, days: number, minN: number): Baseline | null {
  const vs = windowValues(map, date, -days, -1);
  if (vs.length < Math.max(2, minN)) return null;
  return { mean: mean(vs) as number, sd: sd(vs) as number, median: median(vs) as number, n: vs.length };
}

/** Mean of the `days` dates ending on `date`, with at least `minN` values. */
export function rollingMean(map: DayMap, date: IsoDate, days = 7, minN = 3): number | null {
  const vs = windowValues(map, date, -(days - 1), 0);
  return vs.length >= minN ? (mean(vs) as number) : null;
}

/** Median of the `days` dates ending on `date`, with at least `minN` values. */
export function rollingMedian(map: DayMap, date: IsoDate, days: number, minN: number): number | null {
  const vs = windowValues(map, date, -(days - 1), 0);
  return vs.length >= minN ? (median(vs) as number) : null;
}

/** Series of a rolling statistic for every date in `dates`. */
export function series(dates: readonly IsoDate[], fn: (d: IsoDate) => number | null): DayMap {
  const out: DayMap = new Map();
  for (const d of dates) {
    const v = fn(d);
    if (v !== null && Number.isFinite(v)) out.set(d, v);
  }
  return out;
}

/** Dates with a value, sorted. */
export function datesOf(map: DayMap): IsoDate[] {
  return [...map.keys()].sort();
}
