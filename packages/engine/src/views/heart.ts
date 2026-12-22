import type { Analysis } from "../analysis.ts";
import { rollingMedian, windowValues } from "../baseline.ts";
import { HRV_MIN_NIGHTS, hrvState, rhrNights, rhrState, STRAIN_BPM, strainRun } from "../headroom.ts";
import { zoneFloors } from "../heart.ts";
import { NOISE, VO2_LIMITS, type Vo2Bucket, vo2Bucket } from "../longterm.ts";
import { median } from "../stats.ts";
import { addDays, type IsoDate } from "../time.ts";
import { plural, waitOf, waitText } from "../words.ts";
import {
  breathingRow,
  type Chart,
  hrvRow,
  lastDates,
  type ObsPoint,
  type ObsRow,
  pts,
  sleepingHrRow,
  spo2Row,
  tempRow,
} from "./shared.ts";
import { nightSignal, type Signal } from "./signals.ts";

export interface HeartView {
  date: IsoDate;
  trackerName: string;
  /**
   * The page's one result sentence. It names a run of nights above the range when there is one,
   * and it never says less than the night's own state: a range from few nights is a range.
   */
  lead: string;
  /** The viewed night's sleeping heart rate and HRV, each with the one state every page shows. */
  states: { shr: Signal; hrv: Signal };
  resting: {
    tonight: number | null;
    median28: number | null;
    /** While there is no 28-night median: the nights there are of the nights it needs. */
    median28Wait: string | null;
    median90: number | null;
    /** The same for the 90-night median, with its name: "90-night median: 29 of 30 nights". */
    median90Wait: string | null;
    /** Change of the 28-night median against the 28 nights before, when larger than the noise threshold. */
    change: number | null;
    /** The device's own daily resting heart rate for the viewed date, and the device that gave it. */
    tracker: number | null;
    trackerBy: string | null;
    /** Nights in a row above the range, ending with the newest measured night; 0 when that night is inside. */
    runAbove: number;
  };
  hrv: { roll7: number | null; band: [number, number] | null; nights: number; forming: number };
  fitness: {
    vo2: number | null;
    band: [number, number] | null;
    bucket: Vo2Bucket | null;
    /** Whom the percentile is taken among: "your age and sex", or the nearest ages the table has. */
    among: string;
    ref: { p25: number; median: number; p75: number; p90: number } | null;
    estimated: boolean;
    mets: number | null;
    /** The day of the latest reading, and that reading. `vo2` is the median of the last 28 days. */
    asOf: IsoDate | null;
    latest: number | null;
  };
  limits: {
    rest: number;
    max: number;
    maxSource: string;
    observedMax: number | null;
    zones: number[];
  } | null;
  /**
   * The same three thresholds by the portal's limits and by the tracker's: 40, 60 and 85% of
   * reserve. `gap` is the tracker's limit minus the portal's; null when one of them is missing.
   */
  thresholds: Array<{
    label: string;
    share: number;
    portal: number | null;
    tracker: number | null;
    gap: number | null;
  }>;
  /** The three gaps are drawn on one scale, this many bpm to each side of the portal's limit. */
  thresholdSpan: number;
  /** Every night signal on shared night columns, for the last 90 nights. */
  chart: { dates: IsoDate[]; rows: ObsRow[] };
  charts: Chart[];
}

/**
 * Nights in a row above the range, ending with the newest measured night. A night without a
 * reading neither counts nor ends the run.
 */
function runAbove(points: ObsPoint[]): number {
  let run = 0;
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i] as ObsPoint;
    if (p.v === null) continue;
    if (p.out !== "high") break;
    run++;
  }
  return run;
}

const whole = (n: number) => n.toFixed(0);

/** The narrowest scale a zone limit's gap is drawn on, in bpm to each side of the portal's limit. */
const MIN_THRESHOLD_SPAN = 5;

/** A median over a window of nights needs this many of them: 28 nights, and 90 nights. */
const MEDIAN_28_MIN_NIGHTS = 10;
const MEDIAN_90_MIN_NIGHTS = 30;

/** What the lead is made from. */
interface LeadInput {
  /** The viewed night's one state, the same as on the tile and the fact. */
  shr: Signal;
  /** Nights in a row above the range. */
  run: number;
  /** Nights in a row over the alert's stricter line (4 bpm over the normal); 0 or 1 is no alert. */
  strain: number;
  /** The nights the range of the viewed night rests on. */
  rangeNights: number;
  median28: number | null;
  /** The nights the 28-night median is made from. */
  medianNights: number;
  /** The 28 nights before those have a median too, so the two can be compared. */
  monthBefore: boolean;
  change: number | null;
}

function leadOf(x: LeadInput): string {
  // The median when there is one; until then, the nights the range rests on.
  const basis =
    x.median28 === null
      ? `The range rests on ${plural(x.rangeNights, "night")}.`
      : `28-night median ${whole(x.median28)} bpm.`;
  if (x.run >= 2) {
    // Today counts the nights of the alert's stricter line. Where that count is another one, the
    // lead gives both, so the two pages do not seem to count one thing in two ways.
    const alert =
      x.strain >= 2 && x.strain !== x.run
        ? `, ${STRAIN_BPM} bpm or more above your normal for the last ${x.strain}`
        : "";
    return `Sleeping heart rate has been above your range for ${x.run} nights running${alert}. ${basis}`;
  }
  if (x.run === 1) return `Sleeping heart rate is above your range. ${basis}`;
  if (x.median28 !== null) {
    const over = `Sleeping heart rate ${whole(x.median28)} bpm over ${plural(x.medianNights, "night")}`;
    // Only a month that is there can be compared with.
    if (!x.monthBefore) return `${over}.`;
    const against =
      x.change === null
        ? "level with"
        : `${x.change > 0 ? "+" : "-"}${whole(Math.abs(x.change))} bpm against`;
    return `${over}, ${against} the month before.`;
  }
  // No median yet: the lead says what the night's own state says.
  if (x.shr.state === "in") return `Sleeping heart rate ${x.shr.line}. ${basis}`;
  if (x.shr.state === "forming") return `Sleeping heart rate ${x.shr.value}. ${x.shr.text}.`;
  return `${x.shr.text}.`;
}

export function heartView(a: Analysis): HeartView {
  const date = a.ds.date;
  const rhr = rhrState(a.shr, date);
  const m28 = rollingMedian(a.shr, date, 28, MEDIAN_28_MIN_NIGHTS);
  const m90 = rollingMedian(a.shr, date, 90, MEDIAN_90_MIN_NIGHTS);
  const prev28 = rollingMedian(a.shr, addDays(date, -28), 28, MEDIAN_28_MIN_NIGHTS);
  // The nights each median is made from: the ones of its window, the viewed night included.
  const nights28 = windowValues(a.shr, date, -27, 0).length;
  const nights90 = windowValues(a.shr, date, -89, 0).length;
  const change = m28 !== null && prev28 !== null && Math.abs(m28 - prev28) >= NOISE.rhr ? m28 - prev28 : null;
  const h = hrvState(a.hrv, date);

  const dates = lastDates(date, 90);
  const shrRow = sleepingHrRow(a, dates);
  const hrvNights = hrvRow(a, dates);
  const rows = [shrRow, hrvNights, breathingRow(a, dates), tempRow(a, dates), spo2Row(a, dates)];

  const vDates = [...a.vo2.keys()].filter((d) => d <= date).sort();
  const recent = vDates.filter((d) => d > addDays(date, -28)).map((d) => (a.vo2.get(d) as { v: number }).v);
  const vo2 = median(recent);
  const lastV = vDates[vDates.length - 1];
  const latest = lastV ? ((a.vo2.get(lastV) as { v: number }).v ?? null) : null;
  const bucket = vo2 === null ? null : vo2Bucket(vo2, a.ds.profile.sex, a.age);
  const among = bucket?.ages ? `ages ${bucket.ages[0]} to ${bucket.ages[1]}, your sex` : "your age and sex";
  const vo2Chart: Chart = {
    id: "vo2",
    title: "Cardio fitness (VO2 max estimate)",
    unit: "ml/kg/min",
    digits: 1,
    series: [
      {
        name: "Estimate",
        kind: "line",
        tone: "ink",
        data: pts(new Map(vDates.map((d) => [d, (a.vo2.get(d) as { v: number }).v])), addDays(date, -179)),
      },
    ],
    ...(bucket ? { refBand: { label: `Middle half for ${among}`, lo: bucket.p25, hi: bucket.p75 } } : {}),
    method: "vo2max",
  };

  const tz = [...a.ds.trackerZones]
    .filter((z) => z.date <= date)
    .sort((x, y) => y.date.localeCompare(x.date))[0];
  const at = (share: number) =>
    a.limits ? Math.round(a.limits.rest + share * (a.limits.max - a.limits.rest)) : null;
  const run = runAbove(shrRow.points);
  const states = { shr: nightSignal(shrRow, date), hrv: nightSignal(hrvNights, date) };
  const thresholds = [
    { label: "Moderate starts", share: 0.4, tracker: tz?.moderate ?? null },
    { label: "Vigorous starts", share: 0.6, tracker: tz?.vigorous ?? null },
    { label: "Peak starts", share: 0.85, tracker: tz?.peak ?? null },
  ].map((t) => {
    const portal = at(t.share);
    return { ...t, portal, gap: portal === null || t.tracker === null ? null : t.tracker - portal };
  });

  return {
    date,
    trackerName: a.trackerName,
    lead: leadOf({
      shr: states.shr,
      run,
      strain: strainRun(a.shr, date),
      rangeNights: rhrNights(a.shr, date),
      median28: m28,
      medianNights: nights28,
      monthBefore: prev28 !== null,
      change,
    }),
    states,
    resting: {
      tonight: rhr?.tonight ?? null,
      median28: m28,
      median28Wait: m28 === null ? waitText(nights28, MEDIAN_28_MIN_NIGHTS, "nights") : null,
      median90: m90,
      median90Wait: m90 === null ? waitOf("90-night median", nights90, MEDIAN_90_MIN_NIGHTS, "nights") : null,
      change,
      tracker: a.trackerRhr.get(date) ?? null,
      trackerBy: a.trackerRhrBy.get(date) ?? null,
      runAbove: run,
    },
    hrv: {
      roll7: h?.z !== null && h?.z !== undefined ? h.roll7 : null,
      band: h?.band ?? null,
      nights: h?.nights ?? 0,
      forming: h?.band ? 0 : (h?.forming ?? HRV_MIN_NIGHTS),
    },
    fitness: {
      vo2,
      band: vo2 === null ? null : [vo2 - VO2_LIMITS, vo2 + VO2_LIMITS],
      bucket: bucket?.bucket ?? null,
      among,
      ref: bucket ? { p25: bucket.p25, median: bucket.median, p75: bucket.p75, p90: bucket.p90 } : null,
      estimated: lastV ? Boolean(a.vo2.get(lastV)?.estimated) : false,
      mets: vo2 === null ? null : vo2 / 3.5,
      asOf: lastV ?? null,
      latest,
    },
    limits: a.limits
      ? {
          rest: a.limits.rest,
          max: a.limits.max,
          maxSource: a.limits.maxSource,
          observedMax: a.limits.observedMax,
          zones: zoneFloors(a.limits.rest, a.limits.max),
        }
      : null,
    thresholds,
    thresholdSpan: Math.max(MIN_THRESHOLD_SPAN, ...thresholds.map((t) => Math.abs(t.gap ?? 0))),
    chart: { dates, rows },
    charts: [vo2Chart],
  };
}
