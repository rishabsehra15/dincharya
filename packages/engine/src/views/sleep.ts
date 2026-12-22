import type { Analysis } from "../analysis.ts";
import { rollingMean } from "../baseline.ts";
import {
  type Night,
  type Regularity,
  regularity,
  SHORTFALL_OUT_H,
  SLEEP_AVERAGE_ACT_H,
  SRI_MIN_PAIR_DAYS,
  shortfall,
  sleepPlan,
  socialJetlag,
  timing,
} from "../sleep.ts";
import { mean } from "../stats.ts";
import { addDays, clock, type IsoDate, localMinute, weekday } from "../time.ts";
import type { Sleep } from "../types.ts";
import { hm, hoursText, targetHours, waitOf, waitText } from "../words.ts";
import { type Chart, lastDates, mapOf, pts } from "./shared.ts";
import { limitTone, type Signal, type StateTone, sleepSignal } from "./signals.ts";

export interface RibbonNight {
  date: IsoDate;
  /** Minutes after 18:00 on the evening before `date`; the ribbon axis runs 18:00 to 18:00. */
  start: number;
  end: number;
  asleepMin: number;
  awake: Array<[number, number]>;
  naps: Array<[number, number]>;
  free: boolean;
}

/** One night for the card that opens the page. */
export interface LastNight {
  /** The day the night ended on. */
  date: IsoDate;
  /** True when this is an earlier night, shown because the night of the viewed day is not in yet. */
  late: boolean;
  /** Time asleep, naps included, against the need: the one state every page shows. */
  state: Signal;
  /** When the main sleep began and ended, "HH:MM". */
  bed: string;
  wake: string;
  /** Minutes awake between those two times. */
  awakeMin: number;
  napMin: number;
  /** The same night as the ribbon draws it, for the card's own picture. */
  night: RibbonNight;
}

export interface SleepView {
  date: IsoDate;
  /** True when the viewed date is the calendar day now. */
  live: boolean;
  needH: number;
  /** The need as a length of time: "8 h", "7 h 30". */
  need: string;
  /** The page's one result sentence: the 28-day average against the need, and the usual bedtime. */
  lead: string;
  /**
   * The night that ended on the viewed day. While that night is not in yet on the day itself, the
   * newest night of the ribbon, marked `late`. Null when there is none.
   */
  lastNight: LastNight | null;
  /**
   * The target window on the clock, from the sleep plan's bedtime to the wake time, in minutes
   * after 18:00. The same bedtime is the reference line of the timing chart and what the bedtime
   * drift is measured against.
   */
  target: { bed: number; wake: number; bedText: string; wakeText: string };
  ribbon: RibbonNight[];
  summary: {
    asleep7: number | null;
    /** While a number of this summary is not there: the nights there are of the nights it needs. */
    asleep7Wait: string | null;
    /** Orange when the average is as far under the need as needs a change on Week; green when it reaches the need. */
    asleep7Tone: StateTone;
    asleep28: number | null;
    shortfall14h: number | null;
    /** Orange when the 14-day shortfall is outside the target. */
    shortfallTone: StateTone;
    shortfallWait: string | null;
    sri: number | null;
    /** While there is no index: the days in a row it has of the days it needs. */
    sriWait: string | null;
    bedMean: string | null;
    wakeMean: string | null;
    /** The wait of the usual bedtime and the usual wake time, which come together. */
    timingWait: string | null;
    bedSd: number | null;
    wakeSd: number | null;
    socialJetlagMin: number | null;
    /** Mean bedtime later (+) or earlier (-) than the sleep plan's bedtime, minutes. */
    bedVsTarget: number | null;
    efficiency28: number | null;
    nights: number;
  };
  byWeekday: Array<{ day: number; asleepH: number | null; bed: string | null; n: number }>;
  charts: Chart[];
}

/** Awake spans shorter than this are not drawn: brief awakenings are normal and below what a wrist can time. */
const AWAKE_MIN_S = 300;

/** The 7-night mean of time asleep needs this many nights, and the 28-night mean this many. */
const WEEK_MEAN_MIN_NIGHTS = 4;
const MONTH_MEAN_MIN_NIGHTS = 14;

/**
 * The numbers made over 14 days (hours short, usual bedtime and wake time) need this many nights
 * of the 14. It is the rule of `shortfall` and of `timing`; the tests hold the two together.
 */
const FORTNIGHT_MIN_NIGHTS = 7;

/**
 * While there is no regularity index: the days it has of the days it needs. The index compares
 * each minute with the same minute a day later, so only days in a row count, and a gap between
 * nights breaks them.
 */
export function regularityWait(r: Regularity): string {
  return waitText(r.pairDays, SRI_MIN_PAIR_DAYS, "days in a row");
}

/** How many of the `days` nights that end on `date` were recorded. */
function nightsIn(a: Analysis, date: IsoDate, days: number): number {
  return lastDates(date, days).filter((d) => a.nights.has(d)).length;
}

/** While a number made over 14 days is not there: the nights there are of the nights it needs. */
export function fortnightWait(a: Analysis, date: IsoDate): string {
  return waitText(nightsIn(a, date, 14), FORTNIGHT_MIN_NIGHTS, "nights");
}

const hhmm = (s: string): number => {
  const [h, m] = s.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

/** Spans without exact repeats, so each can key a list item. */
function dedupe(spans: Array<[number, number]>): Array<[number, number]> {
  const seen = new Set<string>();
  return spans.filter(([a, b]) => {
    const k = `${a}-${b}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Minutes after 18:00 for a clock time given as minutes after midnight. */
export const after18 = (minOfDay: number) => (minOfDay - 18 * 60 + 1440) % 1440;

/**
 * A sleep on the clock of its night: `start` in minutes after 18:00, and where a later moment of it
 * stands. When the clock changes in the night, the end is still the time the person woke at, and
 * the hour is shared out over the night: no record says when it came.
 */
export function onClock(s: Pick<Sleep, "start" | "end" | "startOff" | "endOff">): {
  start: number;
  end: number;
  at: (t: number) => number;
} {
  const start = after18(localMinute(s.start, s.startOff));
  const run = (s.end - s.start) / 60;
  const shown = run + (s.endOff - s.startOff) / 60;
  // A flight can turn the clock further than the sleep is long: such a night keeps its own length.
  const scale = run > 0 && shown > 0 ? shown / run : 1;
  const at = (t: number) => start + ((t - s.start) / 60) * scale;
  return { start, end: at(s.end), at };
}

export function sleepView(a: Analysis): SleepView {
  const { ds } = a;
  const date = ds.date;
  const p = ds.profile;
  const dates = lastDates(date, 28);
  const ribbon: RibbonNight[] = [];
  for (const d of dates) {
    const n = a.nights.get(d);
    if (!n) continue;
    const s = n.sleep;
    const on = onClock(s);
    const naps: Array<[number, number]> = [];
    for (const x of ds.sleeps) {
      if (x === s) continue;
      const day = new Date((x.end + x.endOff) * 1000).toISOString().slice(0, 10);
      if (day !== d) continue;
      const nap = onClock(x);
      naps.push([nap.start, nap.end]);
    }
    ribbon.push({
      date: d,
      start: on.start,
      end: on.end,
      asleepMin: n.asleepMin,
      awake: dedupe(
        s.stages
          .filter((x) => x.type === "AWAKE" && x.end - x.start >= AWAKE_MIN_S)
          .map((x) => [on.at(x.start), on.at(x.end)]),
      ),
      naps,
      free: !p.workdays.includes(weekday(d)),
    });
  }

  const asleepH = mapOf(
    [...a.nights.keys()],
    (d) => ((a.nights.get(d) as Night).asleepMin + (a.nights.get(d) as Night).napMin) / 60,
  );
  const t = timing(a.nights, date);
  const reg = regularity(ds.sleeps, date);
  const s = reg.index;
  const last28 = dates.map((d) => a.nights.get(d)).filter((n): n is Night => Boolean(n));
  // One bedtime target on every page: the sleep plan's.
  const bedtime = sleepPlan(p).bedtime;
  const targetBed = (hhmm(bedtime) - 720 + 1440) % 1440;
  const short14 = shortfall(a.nights, date, p.sleepNeedH);

  const byWeekday = Array.from({ length: 7 }, (_, day) => {
    const ns = [...a.nights.values()].filter(
      (n) => weekday(n.date) === day && n.date > addDays(date, -84) && n.date <= date,
    );
    return {
      day,
      asleepH: ns.length ? (mean(ns.map((n) => (n.asleepMin + n.napMin) / 60)) as number) : null,
      bed: ns.length ? clock((mean(ns.map((n) => n.bedMin)) as number) + 720) : null,
      n: ns.length,
    };
  });

  const asleep7 = rollingMean(asleepH, date, 7, WEEK_MEAN_MIN_NIGHTS);
  const asleep28 = rollingMean(asleepH, date, 28, MONTH_MEAN_MIN_NIGHTS);
  const bedMean = t ? clock(t.bedMean + 720) : null;
  const bedVsTarget = t ? t.bedMean - targetBed : null;
  const fortnight = fortnightWait(a, date);
  let lead = `${waitOf("28-day average", nightsIn(a, date, 28), MONTH_MEAN_MIN_NIGHTS, "nights")}.`;
  if (asleep28 !== null) {
    const short = p.sleepNeedH - asleep28;
    lead = `${hoursText(asleep28)} a night over 28 days${short > 0.25 ? `, ${hoursText(short)} under your need` : ""}.`;
    // One bedtime target on every page: the sleep plan's time, named here.
    if (bedVsTarget !== null)
      lead += ` Usual bedtime ${bedMean}, ${hm(Math.abs(bedVsTarget))} ${bedVsTarget > 0 ? "after" : "before"} the ${bedtime} target.`;
  }

  const live = date === a.today;
  const shown = ribbon.find((r) => r.date === date) ?? (live ? ribbon.at(-1) : undefined);
  const night = shown ? a.nights.get(shown.date) : undefined;
  const lastNight: LastNight | null =
    shown && night
      ? {
          date: shown.date,
          late: shown.date !== date,
          state: sleepSignal(night.asleepMin + night.napMin, p.sleepNeedH),
          bed: clock(night.bedMin + 720),
          wake: clock(night.wakeMin),
          awakeMin: Math.max(0, night.inBedMin - night.asleepMin),
          napMin: night.napMin,
          night: shown,
        }
      : null;

  const from = addDays(date, -89);
  const trend: Chart = {
    id: "asleep",
    title: "Time asleep",
    unit: "h",
    digits: 1,
    zero: true,
    series: [
      { name: "Night", kind: "bars", tone: "s3", data: pts(asleepH, from) },
      {
        name: "7-night mean",
        kind: "line",
        tone: "ink",
        data: pts(
          mapOf([...asleepH.keys()], (d) => rollingMean(asleepH, d, 7, 4)),
          from,
        ),
      },
    ],
    refs: [{ label: `Need ${targetHours(p.sleepNeedH)}`, v: p.sleepNeedH }],
    method: "sleepNeed",
  };
  const bedMap = mapOf([...a.nights.keys()], (d) => (a.nights.get(d) as Night).bedMin / 60);
  const wakeMap = mapOf([...a.nights.keys()], (d) => (a.nights.get(d) as Night).wakeMin / 60 + 12);
  const timingChart: Chart = {
    id: "timing",
    title: "Bedtime and wake time",
    unit: "",
    digits: 2,
    fmt: "clock",
    series: [
      { name: "Wake time", kind: "line", tone: "s2", data: pts(wakeMap, from) },
      { name: "Bedtime", kind: "line", tone: "s3", data: pts(bedMap, from) },
    ],
    refs: [
      { label: `Target bed ${bedtime}`, v: targetBed / 60 },
      { label: `Target wake ${p.wakeTime}`, v: hhmm(p.wakeTime) / 60 + 12 },
    ],
    method: "sleepTiming",
  };

  return {
    date,
    live,
    needH: p.sleepNeedH,
    need: targetHours(p.sleepNeedH),
    lead,
    lastNight,
    target: {
      bed: after18(hhmm(bedtime)),
      wake: after18(hhmm(p.wakeTime)),
      bedText: bedtime,
      wakeText: p.wakeTime,
    },
    ribbon,
    summary: {
      asleep7,
      asleep7Wait: asleep7 === null ? waitText(nightsIn(a, date, 7), WEEK_MEAN_MIN_NIGHTS, "nights") : null,
      asleep7Tone:
        asleep7 === null
          ? "ink"
          : p.sleepNeedH - asleep7 > SLEEP_AVERAGE_ACT_H
            ? "out"
            : p.sleepNeedH - asleep7 <= 0
              ? "good"
              : "ink",
      asleep28,
      shortfall14h: short14,
      shortfallTone: limitTone(short14 !== null && short14 > SHORTFALL_OUT_H),
      shortfallWait: short14 === null ? fortnight : null,
      sri: s,
      sriWait: s === null ? regularityWait(reg) : null,
      bedMean,
      wakeMean: t ? clock(t.wakeMean) : null,
      timingWait: t ? null : fortnight,
      bedSd: t?.bedSd ?? null,
      wakeSd: t?.wakeSd ?? null,
      socialJetlagMin: socialJetlag(a.nights, date, p.workdays),
      bedVsTarget,
      efficiency28: last28.length >= 7 ? (mean(last28.map((n) => n.efficiency)) as number) : null,
      nights: last28.length,
    },
    byWeekday,
    charts: [trend, timingChart],
  };
}
