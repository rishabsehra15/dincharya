import type { Analysis } from "../analysis.ts";
import { type DayMap, rollingMean } from "../baseline.ts";
import {
  BREATHING_MIN_NIGHTS,
  breathingNights,
  breathingState,
  HRV_MEAN_MIN_NIGHTS,
  HRV_MIN_NIGHTS,
  hrvMeanNights,
  hrvNights,
  hrvOut,
  hrvState,
  isShortNight,
  RHR_MIN_NIGHTS,
  rhrNights,
  rhrOut,
  rhrState,
  SHORT_NIGHT,
  TEMP_MIN_NIGHTS,
  tempNights,
  tempState,
} from "../headroom.ts";
import { addDays, type IsoDate } from "../time.ts";
import { hoursText, plural, targetHours, waitOf } from "../words.ts";

/** One column of an observation-chart row. */
export interface ObsPoint {
  date: IsoDate;
  v: number | null;
  /** The decision value for that night when it differs from v (HRV: the 7-night mean). */
  line: number | null;
  band: [number, number] | null;
  out: "low" | "high" | null;
  /** The device's own number for that night, where it has one, drawn as a ring. */
  t?: number | null;
  /** The device that gave `t`. */
  tBy?: string | null;
}

export interface ObsRow {
  key: string;
  label: string;
  unit: string;
  digits: number;
  method: string;
  /** Value on the viewed date, formatted. */
  value: string | null;
  /**
   * The line under the value, ready to show: the range with the nights it rests on ("Range 54-59
   * bpm, 28 nights"), the target ("Target 8 h; short under 6 h 48"), or the wait.
   */
  band: string | null;
  points: ObsPoint[];
  /** Nights still needed before the range exists; 0 when it exists. */
  forming: number;
  /**
   * What the range still waits for, in the one wording every page uses: "Range: 5 of 14 nights".
   * Absent when the range of the viewed day has its nights, and on a row without a range.
   */
  wait?: string;
  /** Which direction is a concern: 1 high, -1 low, 0 both. */
  concern: -1 | 0 | 1;
  /** The device's own number for the viewed date, named for what it is: "Fitbit Air resting 63". */
  tracker?: string | null;
  /** What the device's number is, for the legend: "resting heart rate". */
  trackerWhat?: string;
  /**
   * "context": a single night is not what is judged on this row, so its dots are small and grey.
   * Where the row has a 7-night mean, the warning mark sits on that line.
   */
  nights?: "context";
}

/** How many nights a range is carried across when a night has no reading of its own. */
const BRIDGE_NIGHTS = 4;

/**
 * Carries the range across short runs of nights without a reading, so the band reads as one band
 * and not as a dash under each dot. Only gaps with a range on both sides are filled.
 */
export function bridgeBands<T extends ObsPoint>(points: T[]): T[] {
  const out = points.map((p) => ({ ...p }));
  let last = -1;
  out.forEach((p, i) => {
    if (!p.band) return;
    if (last >= 0 && i - last > 1 && i - last - 1 <= BRIDGE_NIGHTS)
      for (let k = last + 1; k < i; k++) (out[k] as T).band = (out[last] as T).band;
    last = i;
  });
  return out;
}

export function lastDates(date: IsoDate, n: number): IsoDate[] {
  return Array.from({ length: n }, (_, i) => addDays(date, i - n + 1));
}

const f = (v: number, d: number) => v.toFixed(d);

/** A count that a night signal waits on before a night is judged. */
export interface NightWait {
  /** "Nothing" waits for no count: the tracker does not give the signal. */
  what: "Range" | "7-night mean" | "Nothing";
  have: number;
  need: number;
}

/** The nights still to come before a wait is over. */
export const nightsToGo = (w: NightWait): number => w.need - w.have;

/** The wait as the row and the tile say it: "Range: 5 of 14 nights". */
export const waitWords = (w: NightWait): string =>
  w.what === "Nothing" ? "Not available from this tracker" : waitOf(w.what, w.have, w.need, "nights");

/** A range that waits for `need` earlier nights and has `have` of them; null when it has them all. */
const rangeWaitOf = (have: number, need: number): NightWait | null =>
  have < need ? { what: "Range", have, need } : null;

/** What the sleeping heart rate range of `date` waits for; null when it has its nights. */
export function shrWait(a: Analysis, date: IsoDate): NightWait | null {
  return rangeWaitOf(rhrNights(a.shr, date), RHR_MIN_NIGHTS);
}

/**
 * What the HRV range of `date` waits for: its earlier nights or, when it has those, the 7-night
 * mean that is judged against it. Null when it has both. A tracker that gave heart rate on all of
 * those nights and never an HRV value that can be used will not give one: nothing is waited for.
 */
export function hrvWait(a: Analysis, date: IsoDate): NightWait | null {
  if (rhrNights(a.shr, date) >= HRV_MIN_NIGHTS && ![...a.hrv.keys()].some((d) => d <= date))
    return { what: "Nothing", have: 0, need: HRV_MIN_NIGHTS };
  const range = rangeWaitOf(hrvNights(a.hrv, date), HRV_MIN_NIGHTS);
  if (range) return range;
  const have = hrvMeanNights(a.hrv, date);
  return have < HRV_MEAN_MIN_NIGHTS ? { what: "7-night mean", have, need: HRV_MEAN_MIN_NIGHTS } : null;
}

/** The fields of a row that say how its range stands: the caption, the nights to go and the wait. */
function standing(range: string | null, wait: NightWait | null): Pick<ObsRow, "band" | "forming" | "wait"> {
  if (range !== null || !wait) return { band: range, forming: 0 };
  const words = waitWords(wait);
  return { band: words, forming: wait.what === "Range" ? nightsToGo(wait) : 0, wait: words };
}

/** A range with the nights it rests on: "Range 54-59 bpm, 28 nights". */
const rangeText = (lo: string, hi: string, unit: string, nights: number, join = "-") =>
  `Range ${lo}${join}${hi} ${unit}, ${plural(nights, "night")}`;

function outOf(v: number | null, band: [number, number] | null): ObsPoint["out"] {
  if (v === null || !band) return null;
  if (v < band[0]) return "low";
  if (v > band[1]) return "high";
  return null;
}

export function sleepingHrRow(a: Analysis, dates: IsoDate[]): ObsRow {
  const points = dates.map((d) => {
    const s = rhrState(a.shr, d);
    return {
      date: d,
      v: s?.tonight ?? null,
      line: null,
      band: s?.band ?? null,
      out: rhrOut(s),
      t: a.trackerRhr.get(d) ?? null,
      tBy: a.trackerRhrBy.get(d) ?? null,
    };
  });
  const bridged = bridgeBands(points);
  const day = dates[dates.length - 1] as IsoDate;
  const last = rhrState(a.shr, day);
  const t = a.trackerRhr.get(day);
  return {
    key: "shr",
    label: "Sleeping heart rate",
    unit: "bpm",
    digits: 0,
    method: "sleepingHr",
    value: last ? `${f(last.tonight, 0)} bpm` : null,
    ...standing(
      last?.band ? rangeText(f(last.band[0], 0), f(last.band[1], 0), "bpm", rhrNights(a.shr, day)) : null,
      shrWait(a, day),
    ),
    points: bridged,
    concern: 1,
    tracker: t === undefined ? null : `${a.trackerRhrBy.get(day) ?? "Your tracker"} resting ${f(t, 0)}`,
    trackerWhat: "resting heart rate",
  };
}

export function hrvRow(a: Analysis, dates: IsoDate[]): ObsRow {
  const points = dates.map((d) => {
    const s = hrvState(a.hrv, d);
    const v = a.hrv.get(d) ?? null;
    const line = s && s.z !== null ? s.roll7 : null;
    return {
      date: d,
      v,
      line,
      band: s?.band ?? null,
      out: hrvOut(s),
    };
  });
  const day = dates[dates.length - 1] as IsoDate;
  const s = hrvState(a.hrv, day);
  return {
    key: "hrv",
    label: "HRV",
    unit: "ms",
    digits: 0,
    method: "hrv",
    // Once there is a range the 7-night mean is what is judged, so it is the number beside it.
    value:
      s?.roll7 != null && (s.band || !s.tonight)
        ? `${f(s.roll7, 0)} ms (7-night)`
        : s?.tonight
          ? `${f(s.tonight, 0)} ms`
          : null,
    ...standing(
      s?.band ? rangeText(f(s.band[0], 0), f(s.band[1], 0), "ms", hrvNights(a.hrv, day)) : null,
      hrvWait(a, day),
    ),
    points: bridgeBands(points),
    concern: 0,
    nights: "context",
  };
}

export function sleepRow(a: Analysis, dates: IsoDate[]): ObsRow {
  const need = a.ds.profile.sleepNeedH;
  // The band's lower edge is the short-night threshold, so a dot under the band is always a flagged night.
  const band: [number, number] = [need * SHORT_NIGHT, need * 1.125];
  const points = dates.map((d) => {
    const n = a.nights.get(d);
    const asleepMin = n ? n.asleepMin + n.napMin : null;
    const short = asleepMin !== null && isShortNight(asleepMin, need * 60);
    return {
      date: d,
      v: asleepMin === null ? null : asleepMin / 60,
      line: null,
      band,
      out: short ? ("low" as const) : null,
    };
  });
  const n = a.nights.get(dates[dates.length - 1] as IsoDate);
  return {
    key: "sleep",
    label: "Asleep",
    unit: "h",
    digits: 1,
    method: "sleepNeed",
    value: n ? hoursText((n.asleepMin + n.napMin) / 60) : null,
    band: `Target ${targetHours(need)}; short under ${hoursText(band[0])}`,
    points,
    forming: 0,
    concern: -1,
  };
}

export function breathingRow(a: Analysis, dates: IsoDate[]): ObsRow {
  const points = dates.map((d) => {
    const s = breathingState(a.breathing, d);
    return {
      date: d,
      v: s?.tonight ?? null,
      line: null,
      band: s?.band ?? null,
      out: s?.flag ? ("high" as const) : null,
    };
  });
  const day = dates[dates.length - 1] as IsoDate;
  const s = breathingState(a.breathing, day);
  return {
    key: "breathing",
    label: "Breathing rate",
    unit: "/min",
    digits: 1,
    method: "breathing",
    value: s ? `${f(s.tonight, 1)} /min` : null,
    ...standing(
      s?.band ? rangeText(f(s.band[0], 1), f(s.band[1], 1), "/min", s.n) : null,
      rangeWaitOf(breathingNights(a.breathing, day), BREATHING_MIN_NIGHTS),
    ),
    points: bridgeBands(points),
    concern: 1,
  };
}

export function tempRow(a: Analysis, dates: IsoDate[]): ObsRow {
  const states = dates.map((d) => tempState(a.skinTemp, d));
  // Until a range exists there is no deviation to plot, so the raw readings are drawn as context.
  const formed = states.some((s) => s && s.mean !== null);
  const points = dates.map((d, i) => {
    const s = states[i];
    const v = s && (s.mean !== null || !formed) ? s.tonight : null;
    return { date: d, v, line: null, band: s?.band ?? null, out: outOf(v, s?.band ?? null) };
  });
  const s = states[states.length - 1] ?? null;
  // A deviation that rounds to nothing has no sign.
  const sign = (x: number) => (Math.abs(x) < 0.05 ? "0.0" : `${x > 0 ? "+" : "-"}${f(Math.abs(x), 1)}`);
  return {
    key: "temp",
    label: "Skin temperature",
    unit: "C",
    digits: 1,
    method: "skinTemp",
    value: s ? (s.mean !== null ? `${sign(s.tonight)} C` : `${f(s.tonight, 1)} C`) : null,
    ...standing(
      s?.band ? rangeText(sign(s.band[0]), sign(s.band[1]), "C", s.n, " to ") : null,
      rangeWaitOf(tempNights(a.skinTemp, dates[dates.length - 1] as IsoDate), TEMP_MIN_NIGHTS),
    ),
    points: bridgeBands(points),
    concern: 0,
    ...(formed ? {} : { nights: "context" as const }),
  };
}

export function spo2Row(a: Analysis, dates: IsoDate[]): ObsRow {
  const points = dates.map((d) => ({ date: d, v: a.spo2.get(d) ?? null, line: null, band: null, out: null }));
  const v = a.spo2.get(dates[dates.length - 1] as IsoDate);
  return {
    key: "spo2",
    label: "Blood oxygen",
    unit: "%",
    digits: 1,
    method: "spo2",
    value: v === undefined ? null : `${f(v, 1)}%`,
    band: "Trend only, no range",
    points,
    forming: 0,
    concern: -1,
    nights: "context",
  };
}

/** A 7-day rolling mean as a series. */
export function rolling7(map: DayMap, dates: IsoDate[]): Array<{ date: IsoDate; v: number | null }> {
  return dates.map((d) => ({ date: d, v: rollingMean(map, d, 7, 4) }));
}

/* ---------- generic trend charts ---------- */

/** "ring" is the tracker's own number: an open grey ring, the same mark on every chart. */
/** Orange is not a tone on purpose: it means "outside your range or target" and is never a series. */
export type Tone = "ink" | "s1" | "s2" | "s3" | "mute" | "band" | "ring" | PersonTone;

/** A person's own colour on charts that show several people: the first blue, the second pink. */
export type PersonTone = "p1" | "p2" | "p3" | "p4";

/** The portal holds at most this many people, so that no two share a colour. */
export const MAX_PEOPLE = 4;

/** The colour of the person at this place in the portal's list of people. */
export function personTone(index: number): PersonTone {
  return (["p1", "p2", "p3", "p4"] as const)[index % MAX_PEOPLE] as PersonTone;
}

export interface Series {
  name: string;
  kind: "line" | "dots" | "bars" | "band";
  tone: Tone;
  /** [date, value] or, for a band, [date, low, high]. */
  data: Array<[IsoDate, number] | [IsoDate, number, number]>;
  /** Draw the line across days without a value (irregular series such as weigh-ins). */
  connect?: boolean;
}

export interface Chart {
  id: string;
  title: string;
  unit: string;
  /**
   * The unit as the y axis says it, once, on its top tick: a short plain word where `unit` is a
   * term or too long for the margin ("load" for TRIMP). Absent: the axis says `unit`.
   */
  axisUnit?: string;
  /**
   * Which way is better, in one short line at the top of the y axis, for a number that has no
   * target and whose direction the reader cannot know: "Higher is better".
   */
  better?: string;
  digits: number;
  zero?: boolean;
  /** The whole axis of a number with fixed ends, such as a score from 0 to 100. */
  domain?: [number, number];
  fmt?: "clock" | "hm";
  series: Series[];
  /** Horizontal reference lines and one reference band, in the chart's unit. */
  refs?: Array<{ label: string; v: number }>;
  refBand?: { label: string; lo: number; hi: number };
  method?: string;
  note?: string;
}

export function pts(map: DayMap, from?: IsoDate): Array<[IsoDate, number]> {
  return [...map.entries()].filter(([d]) => !from || d >= from).sort((a, b) => a[0].localeCompare(b[0]));
}

export function bandPts(
  map: Map<IsoDate, [number, number] | null>,
  from?: IsoDate,
): Array<[IsoDate, number, number]> {
  const out: Array<[IsoDate, number, number]> = [];
  for (const [d, b] of [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (b && (!from || d >= from)) out.push([d, b[0], b[1]]);
  }
  return out;
}

export function mapOf(dates: IsoDate[], fn: (d: IsoDate) => number | null): DayMap {
  const out: DayMap = new Map();
  for (const d of dates) {
    const v = fn(d);
    if (v !== null && Number.isFinite(v)) out.set(d, v);
  }
  return out;
}
