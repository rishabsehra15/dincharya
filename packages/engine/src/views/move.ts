import { activityMinutes, cumulativeByHour, STILL_MIN_WEAR, usualByHour } from "../activity.ts";
import type { Analysis } from "../analysis.ts";
import { type DayMap, rollingMean, rollingMedian, windowValues } from "../baseline.ts";
import { stepPlateau } from "../longterm.ts";
import { addDays, type IsoDate, weekStart } from "../time.ts";
import { waitText } from "../words.ts";
import { type Chart, lastDates, mapOf, pts } from "./shared.ts";
import { type Signal, type StateTone, stepsSignal } from "./signals.ts";

export interface MoveView {
  date: IsoDate;
  /** True when the viewed date is the calendar day now, so the day is still running. */
  live: boolean;
  steps: {
    today: number | null;
    /** Steps a usual comparable day has by the last counted hour, and that hour (1-24). */
    usualByNow: number | null;
    byHour: number;
    /** Steps still to go to the goal; null without a count. */
    toGoal: number | null;
    /** The day's steps against the goal, with the one state every page shows. */
    state: Signal;
    median28: number | null;
    /** While there is no usual day: the finished days there are of the days it needs. */
    usualWait: string | null;
    median90: number | null;
    goal: number;
    plateau: [number, number];
  };
  /** Cumulative steps by hour for the viewed day and for a usual comparable day. */
  shape: { hours: number[]; today: Array<number | null>; usual: number[] | null };
  /** 14 days x 24 hours: steps in each hour, and whether the hour was mostly asleep. */
  grid: Array<{ date: IsoDate; hours: number[]; asleep: boolean[] }>;
  gridMax: number;
  still: {
    hours: number | null;
    longest: number | null;
    bouts30: number | null;
    median28h: number | null;
    /** While still time cannot be counted: why, in the day's own numbers. Null when it is counted. */
    wait: string | null;
  };
  cadence: { brisk: number | null; vigorous: number | null; peak30: number | null; fineDays: number };
  week: {
    activityMin: number;
    moderate: number;
    vigorous: number;
    target: [number, number];
    /** Green once the week has reached the lower guideline. */
    tone: StateTone;
    /** Portal and tracker totals over only the days of this week that the tracker also counted. */
    shared: SharedMinutes | null;
  };
  /** Days in the last 90 that both the portal and the tracker counted, and how many the comparison needs. */
  comparableDays: number;
  compareMinDays: number;
  trackerName: string;
  charts: Chart[];
}

/** A usual day of steps, the 28-day median, needs this many finished days. */
const USUAL_DAY_MIN_DAYS = 10;

/** A portal-against-device comparison is shown only once the two have this much in common. */
export const COMPARE_MIN_DAYS = 7;
export const COMPARE_MIN_SESSIONS = 5;

/** Activity minutes on the days both the portal and the tracker counted, so the two totals cover the same days. */
export interface SharedMinutes {
  days: number;
  portal: number;
  tracker: number;
}

/** The portal's activity minutes (moderate + 2 x vigorous) for one day; null when no minute of it was read. */
export function portalActivityMin(a: Analysis, d: IsoDate): number | null {
  const m = a.minutes.get(d);
  if (!m || !(m.steps.some((v) => v > 0) || m.hr.some((v) => !Number.isNaN(v)))) return null;
  const am = activityMinutes(m, a.limits?.rest ?? null, a.limits?.max ?? null, a.age);
  return am.moderate + 2 * am.vigorous;
}

/** Totals over the dates in `days` where both sides have a value. */
export function sharedMinutes(a: Analysis, days: IsoDate[]): SharedMinutes | null {
  const out = { days: 0, portal: 0, tracker: 0 };
  for (const d of days) {
    const t = a.zoneMinutes.get(d);
    const p = portalActivityMin(a, d);
    if (t === undefined || p === null) continue;
    out.days++;
    out.portal += p;
    out.tracker += t;
  }
  return out.days ? out : null;
}

export function moveView(a: Analysis): MoveView {
  const { ds } = a;
  const date = ds.date;
  const p = ds.profile;
  const from = addDays(date, -89);
  const dm = a.minutes.get(date);
  const mv = a.move.get(date);
  const live = date === a.today;
  // A day still running is drawn up to the hour of its last reading, not up to the clock.
  const upToHour = live ? Math.floor(a.liveMinute / 60) : 24;

  const cum = dm ? cumulativeByHour(dm) : [];
  const stepDates = [...a.steps.keys()].filter((d) => d <= date).sort();

  const grid = lastDates(date, 14).map((d) => {
    const m = a.minutes.get(d);
    const hours: number[] = [];
    const asleep: boolean[] = [];
    for (let h = 0; h < 24; h++) {
      let s = 0;
      let sl = 0;
      for (let i = h * 60; i < h * 60 + 60; i++) {
        s += m ? (m.steps[i] as number) : 0;
        sl += m ? (m.asleep[i] as number) : 0;
      }
      hours.push(Math.round(s));
      asleep.push(sl >= 30);
    }
    return { date: d, hours, asleep };
  });

  const stillH: DayMap = new Map();
  const brisk: DayMap = new Map();
  const peak: DayMap = new Map();
  let fineDays = 0;
  for (const [d, m] of a.move) {
    if (m.still !== null) stillH.set(d, m.still / 60);
    if (m.brisk !== null) {
      brisk.set(d, m.brisk);
      fineDays++;
    }
    if (m.peak30 !== null) peak.set(d, m.peak30);
  }

  let moderate = 0;
  let vigorous = 0;
  for (let d = weekStart(date); d <= date; d = addDays(d, 1)) {
    const m = a.minutes.get(d);
    if (!m) continue;
    const am = activityMinutes(m, a.limits?.rest ?? null, a.limits?.max ?? null, a.age);
    moderate += am.moderate;
    vigorous += am.vigorous;
  }

  const weekDays: IsoDate[] = [];
  for (let d = weekStart(date); d <= date; d = addDays(d, 1)) weekDays.push(d);
  const usual = usualByHour(a.minutes, date, p.workdays);
  const today = cum.map((v, h) => (h < upToHour ? v : null));
  const lastHour = today.reduce((acc: number, v, i) => (v === null ? acc : i + 1), 0);
  const stepsToday = a.steps.get(date) ?? (mv && mv.steps > 0 ? mv.steps : null);
  // A day still running is not a day's steps yet, so the medians stop at the day before.
  const lastFull = live ? addDays(date, -1) : date;
  const median28 = rollingMedian(a.steps, lastFull, 28, USUAL_DAY_MIN_DAYS);

  // The portal's activity minutes for each day beside the tracker's own zone minutes.
  const portalMin: DayMap = new Map();
  for (const d of a.minutes.keys()) {
    if (d < from || d > date) continue;
    portalMin.set(d, portalActivityMin(a, d) as number);
  }
  const trackerMin: DayMap = new Map([...a.zoneMinutes].filter(([d]) => d >= from && d <= date));

  const charts: Chart[] = [
    {
      id: "steps",
      title: "Steps a day",
      unit: "steps",
      digits: 0,
      zero: true,
      series: [
        { name: "Day", kind: "bars", tone: "s1", data: pts(a.steps, from) },
        {
          name: "7-day mean",
          kind: "line",
          tone: "ink",
          data: pts(
            mapOf(
              // A day still running is not a day's steps yet, so the mean stops at yesterday.
              date === a.today ? stepDates.filter((d) => d < date) : stepDates,
              (d) => rollingMean(a.steps, d, 7, 4),
            ),
            from,
          ),
        },
      ],
      refs: [{ label: `Your goal ${p.stepGoal.toLocaleString("en-GB")}`, v: p.stepGoal }],
      method: "steps",
    },
    {
      id: "still",
      title: "Waking hours spent still",
      unit: "h",
      digits: 1,
      zero: true,
      series: [{ name: "Day", kind: "bars", tone: "s3", data: pts(stillH, from) }],
      method: "still",
    },
    {
      id: "brisk",
      title: "Brisk minutes a day",
      unit: "min",
      digits: 0,
      zero: true,
      series: [{ name: "100+ steps a minute", kind: "bars", tone: "s2", data: pts(brisk, from) }],
      method: "cadence",
    },
  ];
  const comparableDays = [...trackerMin.keys()].filter((d) => portalMin.has(d)).length;
  // One or two shared days make a chart of bars with a lone ring: wait until there is something to read.
  if (comparableDays >= COMPARE_MIN_DAYS)
    charts.push({
      id: "azm",
      title: `Activity minutes a day: Dincharya against ${a.trackerName}`,
      unit: "min",
      digits: 0,
      zero: true,
      series: [
        { name: "Dincharya", kind: "bars", tone: "s1", data: pts(portalMin) },
        { name: a.trackerName, kind: "dots", tone: "ring", data: pts(trackerMin) },
      ],
      method: "mvpa",
    });

  return {
    date,
    live,
    steps: {
      today: stepsToday,
      usualByNow: usual && lastHour > 0 ? (usual[lastHour - 1] ?? null) : null,
      byHour: lastHour,
      toGoal: stepsToday === null ? null : Math.max(0, p.stepGoal - stepsToday),
      state: stepsSignal(stepsToday, p.stepGoal, live),
      median28,
      usualWait:
        median28 === null
          ? waitText(windowValues(a.steps, lastFull, -27, 0).length, USUAL_DAY_MIN_DAYS, "days")
          : null,
      median90: rollingMedian(a.steps, lastFull, 90, 30),
      goal: p.stepGoal,
      plateau: stepPlateau(a.age),
    },
    shape: {
      hours: Array.from({ length: 24 }, (_, h) => h + 1),
      today,
      usual,
    },
    grid,
    gridMax: Math.max(1, ...grid.flatMap((g) => g.hours)),
    still: {
      hours: mv?.still !== null && mv?.still !== undefined ? mv.still / 60 : null,
      longest: mv?.longestStill ?? null,
      bouts30: mv?.stillBouts30 ?? null,
      median28h: rollingMedian(stillH, lastFull, 28, 7),
      wait:
        mv?.still !== null && mv?.still !== undefined
          ? null
          : mv && mv.wornWaking > 0
            ? `Worn for ${Math.round(mv.wear * 100)}% of the waking time; ${Math.round(STILL_MIN_WEAR * 100)}% is needed`
            : "No readings for this day",
    },
    cadence: {
      brisk: mv?.brisk ?? null,
      vigorous: mv?.vigorous ?? null,
      peak30: mv?.peak30 ?? null,
      fineDays,
    },
    week: {
      activityMin: moderate + 2 * vigorous,
      moderate,
      vigorous,
      target: [150, 300],
      tone: moderate + 2 * vigorous >= 150 ? "good" : "ink",
      shared: sharedMinutes(a, weekDays),
    },
    comparableDays,
    compareMinDays: COMPARE_MIN_DAYS,
    trackerName: a.trackerName,
    charts,
  };
}
