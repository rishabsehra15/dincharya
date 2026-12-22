import { ols, tQuantile } from "./stats.ts";
import { addDays, DAY, dateEpoch, daysBetween, type IsoDate, localDate } from "./time.ts";
import type { BodyScan, Sample } from "./types.ts";
import { waitText } from "./words.ts";

/** One weight per local date: the first weigh-in of the day (the plan weighs in on waking). */
export function dailyWeights(ws: readonly Sample[]): Map<IsoDate, number> {
  const out = new Map<IsoDate, { t: number; v: number }>();
  for (const w of ws) {
    const d = localDate(w.t, w.off);
    const old = out.get(d);
    if (!old || w.t < old.t) out.set(d, { t: w.t, v: w.v });
  }
  return new Map([...out.entries()].sort().map(([d, x]) => [d, x.v]));
}

/**
 * The weigh-ins without the ones that are a body scan's own weight. The scanner's app writes that
 * weight to the phone's health store, and from there it arrives like any weigh-in. A weigh-in on
 * the date of a scan that is in the portal, with that scan's weight (to 0.05 kg), is the scan
 * itself: clothed and at another time of day than the morning weigh-ins, so it is left out.
 */
export function withoutScanWeights(ws: readonly Sample[], scans: readonly BodyScan[]): Sample[] {
  const byDate = new Map<IsoDate, number[]>();
  for (const s of scans) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s.weightKg]);
  if (byDate.size === 0) return [...ws];
  return ws.filter((w) => !(byDate.get(localDate(w.t, w.off)) ?? []).some((kg) => Math.abs(kg - w.v) < 0.05));
}

/**
 * A chart joins the trend's points into one line only where the weigh-ins are at most this many
 * days apart. Across a longer gap nothing was measured and more than half of the trend is new
 * (0.9^7 = 0.48 is left), so a line there would draw a course that nobody saw.
 */
export const TREND_GAP_DAYS = 7;

/**
 * Exponentially weighted trend, with one value on each day that has a weigh-in. What is left of
 * the gap between the old trend and the new weigh-in is (1 - alpha) for each day since the last
 * weigh-in. With a weigh-in a day that is trend += alpha x (weight - trend); a day without one
 * still counts, so the old value fades by time and not by the number of weigh-ins.
 */
export function ewma(byDay: Map<IsoDate, number>, alpha = 0.1): Map<IsoDate, number> {
  const out = new Map<IsoDate, number>();
  let before: { date: IsoDate; trend: number } | null = null;
  for (const d of [...byDay.keys()].sort()) {
    const v = byDay.get(d) as number;
    const trend: number = before ? v + (before.trend - v) * (1 - alpha) ** daysBetween(before.date, d) : v;
    out.set(d, trend);
    before = { date: d, trend };
  }
  return out;
}

/** The full rule for a weekly rate: this many weigh-ins inside a window of this many days. */
export const RATE_MIN_WEIGH_INS = 14;
export const RATE_WINDOW_DAYS = 28;

/** "7 of 14 weigh-ins": the weigh-ins there are against the ones a weekly rate needs, in one wording for every page. */
export function weighInsText(have: number, need: number = RATE_MIN_WEIGH_INS): string {
  return waitText(have, need, "weigh-ins");
}

export interface Rate {
  /** kg per week, negative for loss. */
  kgPerWeek: number;
  lo: number;
  hi: number;
  /** Percent of the fitted current weight per week. */
  pctPerWeek: number;
  fitted: number;
  n: number;
  residualSd: number;
  windowDays: number;
}

/** Where a rate sits against a target loss, and whether its whole 95% interval agrees. */
export interface Pace {
  where: "gaining" | "slow" | "on target" | "too fast";
  /** True when both ends of the interval fall in the same place as the central estimate. */
  sure: boolean;
}

/** A weekly rate and its target are shown, and judged, to 0.01 kg. */
const shownKg = (kg: number) => Math.round(kg * 100) / 100;

/**
 * The target loss in kg a week: the target band, which is in percent of body weight a week, taken
 * from `weightKg`. The two edges are rounded as the page shows them.
 */
export function lossTargetKg(
  band: { min: number; max: number },
  weightKg: number,
): { min: number; max: number } {
  return { min: shownKg((band.min / 100) * weightKg), max: shownKg((band.max / 100) * weightKg) };
}

/**
 * Where a rate sits against a target loss in kg a week (see lossTargetKg). The loss is compared
 * as it is shown, so a rate shown as -0.40 is inside a target shown as 0.40 to 0.81.
 */
export function paceOf(rate: Rate, target: { min: number; max: number }): Pace {
  const where = (kgPerWeek: number): Pace["where"] => {
    const loss = shownKg(-kgPerWeek);
    return loss < 0 ? "gaining" : loss < target.min ? "slow" : loss <= target.max ? "on target" : "too fast";
  };
  const mid = where(rate.kgPerWeek);
  return { where: mid, sure: where(rate.hi) === mid && where(rate.lo) === mid };
}

const signedKg = (x: number) => `${x >= 0 ? "+" : "-"}${Math.abs(x).toFixed(2)}`;

/** "-0.45 kg a week": the rate, sign kept. */
export function rateValue(rate: Rate): string {
  return `${signedKg(rate.kgPerWeek)} kg a week`;
}

/** "between -0.60 and -0.30": the 95% interval of the rate, signs kept. */
export function rateInterval(rate: Rate): string {
  return `between ${signedKg(rate.lo)} and ${signedKg(rate.hi)}`;
}

/** "-0.45 kg a week (between -0.60 and -0.30)": the rate with its interval, signs kept. */
export function rateText(rate: Rate): string {
  return `${rateValue(rate)} (${rateInterval(rate)})`;
}

/** How many weigh-ins fall in the `windowDays` ending on `date`: the count the rate rule is about. */
export function weighInsIn(
  byDay: Map<IsoDate, number>,
  date: IsoDate,
  windowDays: number = RATE_WINDOW_DAYS,
): number {
  let n = 0;
  for (const d of byDay.keys()) {
    const age = daysBetween(d, date);
    if (age >= 0 && age < windowDays) n++;
  }
  return n;
}

/** Least-squares rate over the `windowDays` ending on `date` (needs 14 weigh-ins), with its 95% interval. */
export function weightRate(
  byDay: Map<IsoDate, number>,
  date: IsoDate,
  windowDays: number = RATE_WINDOW_DAYS,
  minPoints: number = RATE_MIN_WEIGH_INS,
): Rate | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [d, v] of byDay) {
    const age = (dateEpoch(date) - dateEpoch(d)) / DAY;
    if (age >= 0 && age < windowDays) {
      xs.push(-age);
      ys.push(v);
    }
  }
  if (xs.length < minPoints) return null;
  const fit = ols(xs, ys);
  if (!fit) return null;
  const q = tQuantile(0.025, fit.n - 2);
  const kg = fit.slope * 7;
  return {
    kgPerWeek: kg,
    lo: (fit.slope - q * fit.seSlope) * 7,
    hi: (fit.slope + q * fit.seSlope) * 7,
    pctPerWeek: (100 * kg) / fit.intercept,
    fitted: fit.intercept,
    n: fit.n,
    residualSd: fit.residualSd,
    windowDays,
  };
}

/**
 * What a first estimate of the rate needs while the full rule is not met. The same least-squares
 * slope is used, so the limits follow from its 95% interval, which is t x s / sqrt(Sxx):
 * - 7 weigh-ins: t falls fast with the count (4.30 at 4, 3.18 at 5, 2.57 at 7) and is then within
 *   a fifth of its value at 14 (2.18).
 * - 14 days from the first to the last: sqrt(Sxx) grows in step with the days the weigh-ins span,
 *   so half the window gives an interval twice as wide, and less says too little.
 * - An interval of at most 0.5% of body weight a week on each side: that is the low edge of the
 *   usual target, so a loss on target can still be told from no loss. A wider one is not shown.
 */
export const PROVISIONAL_RATE = { minWeighIns: 7, minSpanDays: 14, maxHalfWidthPct: 0.5 } as const;

export interface ProvisionalRate extends Rate {
  /** Days from the first to the last weigh-in the estimate rests on. */
  spanDays: number;
}

/**
 * A first estimate of the weekly rate from fewer weigh-ins than the full rule needs, or null when
 * the full rule is met, or when the weigh-ins are too few, too close together or too scattered
 * (see PROVISIONAL_RATE). It gives a rate and its interval only: no goal date is made from it.
 */
export function provisionalRate(
  byDay: Map<IsoDate, number>,
  date: IsoDate,
  windowDays: number = RATE_WINDOW_DAYS,
): ProvisionalRate | null {
  const ages: number[] = [];
  for (const d of byDay.keys()) {
    const age = daysBetween(d, date);
    if (age >= 0 && age < windowDays) ages.push(age);
  }
  if (ages.length >= RATE_MIN_WEIGH_INS || ages.length < PROVISIONAL_RATE.minWeighIns) return null;
  const spanDays = Math.max(...ages) - Math.min(...ages);
  if (spanDays < PROVISIONAL_RATE.minSpanDays) return null;
  const rate = weightRate(byDay, date, windowDays, PROVISIONAL_RATE.minWeighIns);
  if (!rate) return null;
  const halfWidthPct = (100 * (rate.hi - rate.lo)) / 2 / rate.fitted;
  if (halfWidthPct > PROVISIONAL_RATE.maxHalfWidthPct) return null;
  return { ...rate, spanDays };
}

/** "71-72 kg" for a goal range, "72 kg" for one weight. */
export function goalText(low: number, high: number): string {
  return low === high ? `${low} kg` : `${Math.min(low, high)}-${Math.max(low, high)} kg`;
}

/**
 * The way from a weight to a goal range: the edge of the range nearer to the weight, which is the
 * target, and the kilograms still to go to it (0 inside the range).
 */
export function goalDistance(kg: number, low: number, high: number): { edge: number; kg: number } {
  const lo = Math.min(low, high);
  const hi = Math.max(low, high);
  if (kg > hi) return { edge: hi, kg: kg - hi };
  if (kg < lo) return { edge: lo, kg: lo - kg };
  return { edge: kg - lo < hi - kg ? lo : hi, kg: 0 };
}

/**
 * The smallest span of kilograms the weight chart's axis shows. The axis is fitted to the
 * weigh-ins and the goal's near edge; under this span the change from one morning to the next
 * would fill the chart and read as a large move.
 */
export const WEIGHT_AXIS_MIN_KG = 2;

export interface Projection {
  /** Expected date the goal's nearest edge is reached at the central rate, and at the fast and slow ends of the interval. */
  central: IsoDate | null;
  fast: IsoDate | null;
  slow: IsoDate | null;
}

/**
 * Goal dates from a rate; a side whose rate does not lead to the goal gives null (unknown).
 * `fromKg` is the weight the way starts at: the trend, as for the kilograms still to go, so that
 * the two agree. Inside the goal the date is the day itself.
 */
export function project(
  rate: Rate,
  goal: { low: number; high: number },
  date: IsoDate,
  fromKg: number,
): Projection {
  const { edge, kg } = goalDistance(fromKg, goal.low, goal.high);
  if (kg === 0) return { central: date, fast: date, slow: date };
  const way = edge - fromKg;
  const when = (kgPerWeek: number) => {
    const weeks = way / kgPerWeek;
    return weeks > 0 && weeks <= 260 ? addDays(date, Math.round(weeks * 7)) : null;
  };
  const [fast, slow] = way < 0 ? [rate.lo, rate.hi] : [rate.hi, rate.lo];
  return { central: when(rate.kgPerWeek), fast: when(fast), slow: when(slow) };
}

export interface Maintenance {
  kcal: number;
  lo: number;
  hi: number;
}

/** Rough maintenance: planned intake + 7,700 kcal per kg lost per day, with the rate's interval. */
export function maintenance(rate: Rate, plannedKcal: number): Maintenance {
  const k = 7700 / 7;
  return {
    kcal: plannedKcal - rate.kgPerWeek * k,
    lo: plannedKcal - rate.hi * k,
    hi: plannedKcal - rate.lo * k,
  };
}

/**
 * Body-mass index and NICE band (lower cut-offs for the listed ethnic groups), with the healthy
 * range of the bands in use: from its first value up to, and not including, its second.
 */
export function bmi(
  kg: number,
  heightCm: number,
  bands: "standard" | "lower",
): { value: number; band: string; healthy: [number, number] } {
  const v = kg / (heightCm / 100) ** 2;
  const cut: [number, number, number] = bands === "lower" ? [18.5, 23, 27.5] : [18.5, 25, 30];
  const band = v < cut[0] ? "underweight" : v < cut[1] ? "healthy" : v < cut[2] ? "overweight" : "obesity";
  return { value: v, band, healthy: [cut[0], cut[1]] };
}

/** Waist-to-height ratio and NICE band. */
export function whtr(
  waistCm: number,
  heightCm: number,
): { value: number; band: "healthy" | "increased" | "high" | "low" } {
  const v = waistCm / heightCm;
  return { value: v, band: v < 0.4 ? "low" : v < 0.5 ? "healthy" : v < 0.6 ? "increased" : "high" };
}

/** Fat-free mass index, and Kouri's height-normalised form. */
export function ffmi(
  weightKg: number,
  fatKg: number,
  heightCm: number,
): { value: number; normalised: number } {
  const h = heightCm / 100;
  const v = (weightKg - fatKg) / h ** 2;
  return { value: v, normalised: v + 6.3 * (1.8 - h) };
}

/** Median fat-free mass index of adults aged 18 to 34, by sex (Schutz 2002). */
export const FFMI_MEDIAN = { male: 18.9, female: 15.4 } as const;

/** Smallest change two InBody scans can show beyond the device's own noise (McLester 2020). */
export const SCAN_MDC = { fatPct: 2.8, fatKg: 2.5, leanKg: 2.5 } as const;

export interface ScanChange {
  from: BodyScan;
  to: BodyScan;
  fatPct: { delta: number; real: boolean } | null;
  fatKg: { delta: number; real: boolean } | null;
  leanKg: { delta: number; real: boolean } | null;
}

export function scanChange(from: BodyScan, to: BodyScan): ScanChange {
  const pair = (a: number | null, b: number | null, mdc: number) =>
    a === null || b === null ? null : { delta: b - a, real: Math.abs(b - a) >= mdc };
  const lean = (s: BodyScan) => (s.fatKg === null ? null : s.weightKg - s.fatKg);
  return {
    from,
    to,
    fatPct: pair(from.fatPct, to.fatPct, SCAN_MDC.fatPct),
    fatKg: pair(from.fatKg, to.fatKg, SCAN_MDC.fatKg),
    leanKg: pair(lean(from), lean(to), SCAN_MDC.leanKg),
  };
}
