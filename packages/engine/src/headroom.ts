import { baseline, type DayMap, rollingMean, windowValues } from "./baseline.ts";
import { mean, median, piecewise, sd } from "./stats.ts";
import { addDays, type IsoDate } from "./time.ts";

/* ---------- signal states ---------- */

export interface HrvState {
  /** 7-night mean in ms (geometric, from ln); null with fewer than HRV_MEAN_MIN_NIGHTS of them. */
  roll7: number | null;
  tonight: number | null;
  /** Band in ms: exp(mean +/- 0.5 SD) of the previous 28 nights of ln RMSSD. */
  band: [number, number] | null;
  /** (roll7 - mean) / SD, ln units. */
  z: number | null;
  nights: number;
  /** Nights still needed before the band exists. */
  forming: number;
}

const HRV_BASE_DAYS = 28;

/** The HRV range of a night needs this many of the 28 nights before it. */
export const HRV_MIN_NIGHTS = 14;
/** The 7-night HRV mean needs this many of the seven nights that end with the night. */
export const HRV_MEAN_MIN_NIGHTS = 3;
/** The sleeping heart rate range of a night needs this many of the 28 nights before it. */
export const RHR_MIN_NIGHTS = 7;
/** The breathing rate range of a night needs this many earlier nights. */
export const BREATHING_MIN_NIGHTS = 14;
/** The skin temperature range of a night needs this many of the 30 nights before it. */
export const TEMP_MIN_NIGHTS = 7;

const lnOf = (rmssd: DayMap): DayMap =>
  new Map([...rmssd].filter(([, v]) => v > 0).map(([d, v]) => [d, Math.log(v)]));

/**
 * The nights a range of `date` rests on: the ones before it, whether or not the night itself has
 * a reading. Every "5 of 14 nights" and every "Range ..., 9 nights" is one of these counts.
 */
export function hrvNights(rmssd: DayMap, date: IsoDate): number {
  return windowValues(lnOf(rmssd), date, -HRV_BASE_DAYS, -1).length;
}

/** The nights with an HRV value among the seven that end on `date`: what the 7-night mean is made from. */
export function hrvMeanNights(rmssd: DayMap, date: IsoDate): number {
  return windowValues(lnOf(rmssd), date, -6, 0).length;
}

export function rhrNights(sleepHr: DayMap, date: IsoDate): number {
  return windowValues(sleepHr, date, -28, -1).length;
}

/** The earlier nights a breathing rate range is made from: days 90 to 30 before or, while history is short, the previous 30. */
function breathingBase(br: DayMap, date: IsoDate): number[] {
  const far = windowValues(br, date, -90, -30);
  return far.length < 30 ? windowValues(br, date, -30, -1) : far;
}

export function breathingNights(br: DayMap, date: IsoDate): number {
  return breathingBase(br, date).length;
}

export function tempNights(temp: DayMap, date: IsoDate): number {
  return windowValues(temp, date, -30, -1).length;
}

export function hrvState(rmssd: DayMap, date: IsoDate): HrvState | null {
  const ln = lnOf(rmssd);
  const r = rollingMean(ln, date, 7, HRV_MEAN_MIN_NIGHTS);
  const all = windowValues(ln, date, -HRV_BASE_DAYS, 0).length;
  // The range of a night rests on the nights before it, so those are the ones counted.
  const forming = Math.max(0, HRV_MIN_NIGHTS - hrvNights(rmssd, date));
  if (r === null) {
    if (!all) return null;
    const t = ln.get(date);
    return {
      roll7: null,
      tonight: t === undefined ? null : Math.exp(t),
      band: null,
      z: null,
      nights: all,
      forming,
    };
  }
  const b = baseline(ln, date, HRV_BASE_DAYS, HRV_MIN_NIGHTS);
  const t = ln.get(date);
  return {
    roll7: Math.exp(r),
    tonight: t === undefined ? null : Math.exp(t),
    band: b ? [Math.exp(b.mean - 0.5 * b.sd), Math.exp(b.mean + 0.5 * b.sd)] : null,
    z: b && b.sd > 0 ? (r - b.mean) / b.sd : null,
    nights: all,
    forming: b ? 0 : forming,
  };
}

export interface RhrState {
  tonight: number;
  /** Median of the previous 28 nights. */
  base: number | null;
  sd: number | null;
  delta: number | null;
  /**
   * The range shown on charts: the median with RHR_HIGH_BPM to each side. Its top edge is where
   * a night starts to count as above the range, so what is drawn and what is said agree.
   */
  band: [number, number] | null;
  nights: number;
  forming: number;
}

/** Sleeping heart rate counts as above the range from this many bpm over the 28-night median (Alavi 2022). */
export const RHR_HIGH_BPM = 3;

/** Whether a night's sleeping heart rate is above the person's range; null while there is no range. */
export function rhrOut(s: RhrState | null): "high" | null {
  return s && s.delta !== null && s.delta >= RHR_HIGH_BPM ? "high" : null;
}

/** Where the 7-night HRV mean sits against the person's band; null inside it or while there is no band. */
export function hrvOut(s: HrvState | null): "low" | "high" | null {
  if (!s || s.z === null) return null;
  return s.z < -0.5 ? "low" : s.z > 0.5 ? "high" : null;
}

export function rhrState(sleepHr: DayMap, date: IsoDate): RhrState | null {
  const tonight = sleepHr.get(date);
  if (tonight === undefined) return null;
  const b = baseline(sleepHr, date, 28, RHR_MIN_NIGHTS);
  const prior = rhrNights(sleepHr, date);
  return {
    tonight,
    base: b?.median ?? null,
    sd: b?.sd ?? null,
    delta: b ? tonight - b.median : null,
    band: b ? [b.median - RHR_HIGH_BPM, b.median + RHR_HIGH_BPM] : null,
    nights: prior + 1,
    forming: b ? 0 : Math.max(0, RHR_MIN_NIGHTS - prior),
  };
}

/** A night counts towards a strain alert from this many bpm over the 28-night median. */
export const STRAIN_BPM = 4;

/** Nights in a row, ending on `date`, with sleeping heart rate 4 bpm or more above the 28-night median. */
export function strainRun(sleepHr: DayMap, date: IsoDate): number {
  let run = 0;
  for (let d = date; ; d = addDays(d, -1)) {
    const v = sleepHr.get(d);
    const b = baseline(sleepHr, d, 28, RHR_MIN_NIGHTS);
    if (v === undefined || !b || v - b.median < STRAIN_BPM) return run;
    run++;
  }
}

/** Strain alert (Alavi 2022): sleeping HR +4 bpm or more above the 28-night median on two consecutive nights. */
export function strainAlert(sleepHr: DayMap, date: IsoDate): boolean {
  return strainRun(sleepHr, date) >= 2;
}

export interface RangeState {
  tonight: number;
  mean: number | null;
  band: [number, number] | null;
  z: number | null;
  flag: boolean;
  n: number;
}

/**
 * Breathing rate range (Natarajan 2021): mean +/- 2.326 SD of days 90 to 30 before; while history is
 * short, the previous 30 nights (needs 14). Flag at z >= 2.326 or +3 breaths/min.
 */
export function breathingState(br: DayMap, date: IsoDate): RangeState | null {
  const tonight = br.get(date);
  if (tonight === undefined) return null;
  const vs = breathingBase(br, date);
  if (vs.length < BREATHING_MIN_NIGHTS)
    return { tonight, mean: null, band: null, z: null, flag: false, n: vs.length };
  const m = mean(vs) as number;
  const s = sd(vs) as number;
  const z = s > 0 ? (tonight - m) / s : 0;
  return {
    tonight,
    mean: m,
    band: [m - 2.326 * s, m + 2.326 * s],
    z,
    flag: z >= 2.326 || tonight - m >= 3,
    n: vs.length,
  };
}

/** Skin temperature deviation against the median of the previous 30 nights (same device). Context only. */
export function tempState(temp: DayMap, date: IsoDate): RangeState | null {
  const tonight = temp.get(date);
  if (tonight === undefined) return null;
  const vs = windowValues(temp, date, -30, -1);
  if (vs.length < TEMP_MIN_NIGHTS)
    return { tonight, mean: null, band: null, z: null, flag: false, n: vs.length };
  const med = median(vs) as number;
  const devs = vs.map((v) => v - med);
  const sdev = sd(devs) as number;
  return {
    tonight: tonight - med,
    mean: 0,
    band: [-2 * sdev, 2 * sdev],
    z: sdev > 0 ? (tonight - med) / sdev : 0,
    flag: false,
    n: vs.length,
  };
}

/* ---------- the score ---------- */

export interface Part {
  key: "hrv" | "rhr" | "sleep";
  score: number;
  weight: number;
  /** Sleep only: points for last night's duration, and points taken off for the 14-day shortfall. */
  base?: number;
  penalty?: number;
}

/** A night under this share of the need counts as short: it raises a flag and falls below the chart's band. */
export const SHORT_NIGHT = 0.85;

/** Whether a night of `asleepMin` minutes is short against a need of `needMin` minutes. */
export function isShortNight(asleepMin: number, needMin: number): boolean {
  return asleepMin / needMin < SHORT_NIGHT;
}

/**
 * The sleeping heart rate range must rest on this many nights before the score gives a verdict.
 * With fewer the score is provisional: one unusual night moves a short baseline too far.
 */
export const PROVISIONAL_NIGHTS = 14;

export type Verdict = "go" | "steady" | "easy" | "rest";

export interface Headroom {
  score: number | null;
  verdict: Verdict | null;
  flags: string[];
  parts: Part[];
  /** Parts that could not be scored yet, with nights to go. */
  forming: { key: Part["key"]; nights: number }[];
  alert: boolean;
  /**
   * Set while the sleeping heart rate range rests on fewer than PROVISIONAL_NIGHTS nights:
   * `nights` is how many it rests on and `needed` how many are still to come. A provisional score
   * has no verdict. A score that only lacks HRV is not provisional.
   */
  provisional: { nights: number; needed: number } | null;
}

const WEIGHTS = { hrv: 40, rhr: 35, sleep: 25 } as const;

export function hrvPoints(z: number): number {
  if (z >= -0.5 && z <= 0.5) return 100;
  if (z < 0)
    return piecewise(z, [
      [-3, 0],
      [-2, 25],
      [-1.5, 45],
      [-1, 70],
      [-0.5, 100],
    ]);
  return piecewise(z, [
    [0.5, 100],
    [1, 90],
    [2, 70],
    [3, 50],
  ]);
}

export function rhrPoints(delta: number): number {
  return piecewise(delta, [
    [1, 100],
    [2, 85],
    [3, 65],
    [4, 45],
    [6, 20],
    [8, 0],
  ]);
}

export function sleepPoints(ratio: number): number {
  return piecewise(ratio, [
    [0.5, 0],
    [0.6, 25],
    [0.7, 45],
    [0.8, 65],
    [0.9, 85],
    [1, 100],
  ]);
}

export interface HeadroomInput {
  hrv: HrvState | null;
  rhr: RhrState | null;
  /** Asleep minutes last night (main sleep plus naps) and the need in minutes. */
  asleepMin: number | null;
  needMin: number;
  shortfall14h: number | null;
  breathing: RangeState | null;
  alert: boolean;
  /** The earlier nights the sleeping heart rate range rests on, whether or not this night has a reading. */
  rhrNights: number;
}

/** Headroom: weighted parts, penalties, and a verdict from flags. See METHODS.headroom. */
export function headroom(x: HeadroomInput): Headroom {
  const parts: Part[] = [];
  const forming: Headroom["forming"] = [];
  const flags: string[] = [];

  if (x.hrv?.z !== null && x.hrv?.z !== undefined) {
    parts.push({ key: "hrv", score: hrvPoints(x.hrv.z), weight: WEIGHTS.hrv });
    const out = hrvOut(x.hrv);
    if (out) flags.push(`hrv-${out}`);
  } else forming.push({ key: "hrv", nights: x.hrv?.forming ?? HRV_MIN_NIGHTS });

  if (x.rhr?.delta !== null && x.rhr?.delta !== undefined) {
    parts.push({ key: "rhr", score: rhrPoints(x.rhr.delta), weight: WEIGHTS.rhr });
    if (rhrOut(x.rhr)) flags.push("rhr-high");
  } else forming.push({ key: "rhr", nights: x.rhr?.forming ?? RHR_MIN_NIGHTS });

  if (x.asleepMin !== null) {
    const base = sleepPoints(x.asleepMin / x.needMin);
    const penalty =
      x.shortfall14h !== null && x.shortfall14h > 4 ? Math.min(15, (x.shortfall14h - 4) * 3, base) : 0;
    parts.push({ key: "sleep", score: base - penalty, weight: WEIGHTS.sleep, base, penalty });
    if (isShortNight(x.asleepMin, x.needMin)) flags.push("sleep-short");
  }
  if (x.breathing?.flag) flags.push("breathing-high");
  if (x.alert) flags.push("strain-alert");

  const w = parts.reduce((a, p) => a + p.weight, 0);
  // The score is about one night. HRV is judged on a 7-night mean, which exists without a reading
  // from this night, so a night that left no reading at all gets no score.
  const seen = x.rhr !== null || (x.hrv?.tonight ?? null) !== null || x.asleepMin !== null;
  let score: number | null = null;
  if (seen && w > 0 && parts.some((p) => p.key !== "sleep")) {
    score = parts.reduce((a, p) => a + p.score * p.weight, 0) / w;
    if (x.breathing?.flag) score -= 10;
    if (x.alert) score = Math.min(score, 35);
    score = Math.round(Math.max(0, Math.min(100, score)));
  }

  const provisional =
    score !== null && x.rhrNights < PROVISIONAL_NIGHTS
      ? { nights: x.rhrNights, needed: PROVISIONAL_NIGHTS - x.rhrNights }
      : null;

  let verdict: Verdict | null = null;
  if (score !== null && !provisional) {
    const counted = flags.filter((f) => f !== "hrv-high");
    if (x.alert) verdict = "rest";
    else if (flags.includes("hrv-low") || counted.length >= 2) verdict = "easy";
    else if (counted.length === 1 || flags.includes("hrv-high")) verdict = "steady";
    else verdict = "go";
  }
  return { score, verdict, flags, parts, forming, alert: x.alert, provisional };
}
