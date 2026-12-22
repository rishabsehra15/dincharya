import { activityMinutes } from "../activity.ts";
import type { Analysis } from "../analysis.ts";
import type { DayMap } from "../baseline.ts";
import { zoneFloors } from "../heart.ts";
import { addDays, type IsoDate, weekStart } from "../time.ts";
import {
  deviceGap,
  HR_AGREE_BPM,
  LOAD_LOOKBACK_DAYS,
  type LoadPoint,
  loadReading,
  loadSeries,
  monotony,
  PLAN_SESSION_MIN,
  type Session,
  sessionsLeft,
  VIGOROUS_AGREE_MIN,
  type WeekPlan,
  weekdayName,
  weekPlan,
} from "../training.ts";
import { plural } from "../words.ts";
import { COMPARE_MIN_DAYS, COMPARE_MIN_SESSIONS, type SharedMinutes, sharedMinutes } from "./move.ts";
import { type Chart, pts } from "./shared.ts";

export interface WeekRow {
  week: IsoDate;
  zones: number[];
  cardioLoad: number;
  strengthMin: number;
  strengthSessions: number;
  runs: number;
  runKm: number;
  /** Gym sessions and runs as the plan counts them: of 10 minutes or more. The chart of the weeks draws these. */
  gymDone: number;
  runDone: number;
  /** Moderate + 2 x vigorous minutes (WHO-style). */
  activityMin: number;
  /** Portal and tracker activity minutes over only the days of the week that both counted. */
  shared: SharedMinutes | null;
}

/** One number of the sessions, by the portal and by the device that recorded each session. */
export interface Agreement {
  /** Sessions that have both numbers. */
  pairs: number;
  /** Of those, the sessions on which the two agree. */
  agree: number;
  /** The two agree when they are at most this far apart, in `unit`. */
  within: number;
  unit: string;
  /** False until enough sessions have both numbers; nothing is compared before. */
  ready: boolean;
  /**
   * Every picture of this number is drawn on one scale, this far to each side of the portal's
   * value: the largest gap among the sessions, and at least `MIN_SPAN`.
   */
  span: number;
}

export interface SessionRow extends Session {
  /**
   * The device's mean heart rate minus the portal's, in whole bpm. Set only where the two really
   * differ and the comparison has started; null where they agree or the device gave no summary.
   */
  hrGap: number | null;
  /** The same for vigorous minutes. */
  vigorousGap: number | null;
  /** A walk with no minute in zone 1 or above. The page lists these behind one control. */
  belowZones: boolean;
}

export interface TrainingView {
  date: IsoDate;
  plan: WeekPlan;
  /** The week against the plan as a verdict: "Behind plan: 1 missed, 2 still to do this week." */
  lead: string;
  /** In how many of the full weeks shown the current plan was met, and what a week is held against. */
  planMet: PlanMet | null;
  load: {
    fitness: number;
    fatigue: number;
    form: number;
    monotony: number | null;
    /** How to read each number, from the numbers themselves: "Up from 5 over four weeks". */
    fitnessText: string;
    fatigueText: string;
  } | null;
  zones: { floors: number[]; rest: number; max: number; maxSource: string } | null;
  /** Share of cardio heart-rate minutes over 28 days: easy (zones 1-2), moderate (3), hard (4-5). */
  distribution: { easy: number; moderate: number; hard: number; minutes: number } | null;
  weeks: WeekRow[];
  sessions: SessionRow[];
  /** The portal against the devices' own summaries over the listed sessions, and the one line that says it. */
  compare: { hr: Agreement; vigorous: Agreement; line: string | null };
  /**
   * The scale for the weeks' activity minutes on shared days, portal against tracker: the largest
   * gap of any week, in minutes to each side of the portal's sum, and at least `MIN_SHARED_SPAN`.
   */
  sharedSpan: number;
  /** Days across the listed weeks that both the portal and the tracker counted. */
  comparableDays: number;
  /** What a comparison needs before it is shown. */
  compareMin: { days: number; sessions: number };
  trackerName: string;
  charts: Chart[];
}

/** The narrowest scale a gap is drawn on, to each side of the portal's value. */
const MIN_SPAN = 5;

/** The same for a week's activity minutes, which are sums of several days. */
const MIN_SHARED_SPAN = 10;

function agreement(gaps: Array<number | null>, within: number, unit: string): Agreement {
  const known = gaps.filter((g): g is number => g !== null);
  return {
    pairs: known.length,
    agree: known.filter((g) => Math.abs(g) <= within).length,
    within,
    unit,
    ready: known.length >= COMPARE_MIN_SESSIONS,
    span: Math.max(MIN_SPAN, ...known.map(Math.abs)),
  };
}

/** The gap to draw: only one that is past the agreement, and only once the comparison has started. */
const drawn = (gap: number | null, a: Agreement): number | null =>
  a.ready && gap !== null && Math.abs(gap) > a.within ? gap : null;

/** The whole comparison in one line, or when it starts. Null without sessions. */
function compareLine(hr: Agreement, vigorous: Agreement, sessions: number): string | null {
  if (!sessions) return null;
  const on = (a: Agreement) => `within ${a.within} ${a.unit} on ${a.agree} of ${a.pairs}`;
  if (hr.ready)
    return `Mean heart rate agrees with the tracker ${on(hr)} sessions${
      vigorous.ready ? `, vigorous minutes ${on(vigorous)}` : ""
    }.`;
  if (vigorous.ready) return `Vigorous minutes agree with the tracker ${on(vigorous)} sessions.`;
  const n = Math.max(hr.pairs, vigorous.pairs);
  return `The tracker's own summary is on ${n} ${n === 1 ? "session" : "sessions"}. The comparison with Dincharya starts at ${COMPARE_MIN_SESSIONS}.`;
}

/** The day's load numbers, each with the line that says how to read it. */
function loadOf(
  now: LoadPoint,
  before: LoadPoint | undefined,
  monotonyNow: number | null,
): NonNullable<TrainingView["load"]> {
  const reading = loadReading(now, before);
  return {
    fitness: now.fitness,
    fatigue: now.fatigue,
    form: now.form,
    monotony: monotonyNow,
    fitnessText: reading.fitness,
    fatigueText: reading.fatigue,
  };
}

/**
 * The week against the plan as a verdict, from the plan's own day statuses: behind plan when a
 * session was missed, on plan while some are still to come, plan met when every one is done. A
 * kind of session that is not in the plan is not named.
 */
export function weekLead(plan: WeekPlan): string {
  const kinds = [
    { planned: plan.planned.gym, done: plan.done.gym, one: "gym session" },
    { planned: plan.planned.run, done: plan.done.run, one: "run" },
  ].filter((k) => k.planned > 0);
  if (!kinds.length) return "No sessions planned this week.";
  const missed = plan.missed.gym + plan.missed.run;
  const left = sessionsLeft(plan);
  if (missed > 0)
    return `Behind plan: ${missed} missed, ${left.length ? `${left.length} still to do` : "none left"} this week.`;
  const next = left[0];
  if (next) {
    const counts = kinds.map((k) => `${k.done} of ${plural(k.planned, k.one)}`).join(", ");
    return `On plan: ${counts} done, next is ${next.status === "due" ? "today" : weekdayName(next.date)}.`;
  }
  return `Plan met: ${kinds.map((k) => plural(k.done, k.one)).join(", ")}.`;
}

export interface PlanMet {
  /** The full weeks in which the plan was met, and how many full weeks were counted. */
  met: number;
  weeks: number;
  /** "Plan met in 2 of the last 11 weeks." */
  line: string;
  /** What each of those weeks is held against: "... your plan as it is now: 3 gym sessions and 1 run a week." */
  note: string;
}

/**
 * In how many of the full weeks shown the plan was met. A week counts when its gym sessions and
 * its runs each reach the plan's number; the plan is the one in force now, because the plan of a
 * past week is not kept. The week still running (`current`, its Monday) is not counted, and
 * neither is a week from before the record began (`first`). Null without a plan or a full week.
 */
export function planMet(
  weeks: ReadonlyArray<Pick<WeekRow, "week" | "gymDone" | "runDone">>,
  planned: { gym: number; run: number },
  current: IsoDate,
  first: IsoDate,
): PlanMet | null {
  const kinds = [
    planned.gym > 0 ? plural(planned.gym, "gym session") : null,
    planned.run > 0 ? plural(planned.run, "run") : null,
  ].filter((k) => k !== null);
  if (!kinds.length) return null;
  const full = weeks.filter((w) => w.week < current && w.week >= first);
  if (!full.length) return null;
  const met = full.filter((w) => w.gymDone >= planned.gym && w.runDone >= planned.run).length;
  const line =
    full.length === 1
      ? `Plan ${met ? "met" : "not met"} in the last full week.`
      : `Plan met in ${met} of the last ${full.length} weeks.`;
  return {
    met,
    weeks: full.length,
    line,
    note: `Each past week is held against your plan as it is now: ${kinds.join(" and ")} a week.`,
  };
}

export function trainingView(a: Analysis): TrainingView {
  const date = a.ds.date;
  const p = a.ds.profile;
  const first = [...a.cardioLoad.keys(), date].sort()[0] as IsoDate;
  const ls = loadSeries(a.cardioLoad, first, date);
  const today = ls.get(date);
  const mono = monotony(a.cardioLoad, date);

  const weeks = new Map<IsoDate, WeekRow>();
  const row = (w: IsoDate): WeekRow => {
    let r = weeks.get(w);
    if (!r) {
      r = {
        week: w,
        zones: [0, 0, 0, 0, 0],
        cardioLoad: 0,
        strengthMin: 0,
        strengthSessions: 0,
        runs: 0,
        runKm: 0,
        gymDone: 0,
        runDone: 0,
        activityMin: 0,
        shared: null,
      };
      weeks.set(w, r);
    }
    return r;
  };
  const start = weekStart(addDays(date, -7 * 11));
  for (let w = start; w <= date; w = addDays(w, 7)) row(w);
  for (const s of a.sessions) {
    if (s.date < start || s.date > date) continue;
    const r = row(weekStart(s.date));
    if (s.zones && s.cls !== "strength") r.zones = r.zones.map((z, i) => z + ((s.zones as number[])[i] ?? 0));
    if (s.load !== null) r.cardioLoad += s.load;
    if (s.cls === "strength") {
      r.strengthMin += s.minutes;
      r.strengthSessions++;
      if (s.minutes >= PLAN_SESSION_MIN) r.gymDone++;
    }
    if (s.cls === "run") {
      r.runs++;
      r.runKm += s.distanceKm ?? 0;
      if (s.minutes >= PLAN_SESSION_MIN) r.runDone++;
    }
  }
  for (const [d, dm] of a.minutes) {
    if (d < start) continue;
    const am = activityMinutes(dm, a.limits?.rest ?? null, a.limits?.max ?? null, a.age);
    row(weekStart(d)).activityMin += am.moderate + 2 * am.vigorous;
  }

  for (const r of weeks.values()) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(r.week, i)).filter((d) => d <= date);
    r.shared = sharedMinutes(a, days);
  }

  const since = addDays(date, -27);
  const z = [0, 0, 0, 0, 0];
  for (const s of a.sessions) {
    if (s.date < since || s.date > date || s.cls === "strength" || !s.zones) continue;
    s.zones.forEach((m, i) => {
      z[i] = (z[i] as number) + m;
    });
  }
  const total = z.reduce((x, y) => x + y, 0);

  const from = addDays(date, -89);
  const fit: DayMap = new Map([...ls].map(([d, v]) => [d, v.fitness]));
  const fat: DayMap = new Map([...ls].map(([d, v]) => [d, v.fatigue]));
  const eff: DayMap = new Map(
    a.sessions.filter((s) => s.efficiency !== null).map((s) => [s.date, s.efficiency as number]),
  );

  const charts: Chart[] = [
    {
      id: "load",
      title: "Fitness and fatigue",
      unit: "TRIMP",
      axisUnit: "load",
      digits: 0,
      zero: true,
      series: [
        { name: "Fitness (42-day)", kind: "line", tone: "s1", data: pts(fit, from) },
        { name: "Fatigue (7-day)", kind: "line", tone: "s2", data: pts(fat, from) },
      ],
      method: "trainingLoad",
    },
    {
      // On a scale of its own: one long session is many times the two averages.
      id: "sessionLoad",
      title: "Load of each day",
      unit: "TRIMP",
      axisUnit: "load",
      digits: 0,
      zero: true,
      series: [{ name: "Cardio load", kind: "bars", tone: "s1", data: pts(a.cardioLoad, from) }],
      method: "trainingLoad",
      note: "Strength sessions are not in it: heart rate undercounts lifting.",
    },
    {
      id: "efficiency",
      title: "Run efficiency",
      unit: "m/min per beat",
      // Metres a minute over beats a minute is metres a beat.
      axisUnit: "m/beat",
      better: "Higher is better",
      digits: 3,
      series: [{ name: "Run", kind: "dots", tone: "ink", data: pts(eff, addDays(date, -179)) }],
      method: "runEfficiency",
    },
  ];

  // Each listed session with the gap between the device's two numbers and the portal's.
  const listed = a.sessions
    .filter((s) => s.date > addDays(date, -60) && s.date <= date)
    .sort((x, y) => y.date.localeCompare(x.date) || y.startMin - x.startMin)
    .map((s) => ({
      s,
      hr: deviceGap(s.meanHr, s.trackerMeanHr),
      vigorous: deviceGap(s.vigorousMin, s.trackerVigorousMin),
    }));
  const hr = agreement(
    listed.map((x) => x.hr),
    HR_AGREE_BPM,
    "bpm",
  );
  const vigorous = agreement(
    listed.map((x) => x.vigorous),
    VIGOROUS_AGREE_MIN,
    "min",
  );

  const plan = weekPlan(p, a.sessions, date);
  const rows = [...weeks.values()].sort((x, y) => x.week.localeCompare(y.week));
  return {
    date,
    plan,
    lead: weekLead(plan),
    planMet: planMet(rows, plan.planned, plan.week, a.first),
    load: today ? loadOf(today, ls.get(addDays(date, -LOAD_LOOKBACK_DAYS)), mono?.monotony ?? null) : null,
    zones: a.limits
      ? {
          floors: zoneFloors(a.limits.rest, a.limits.max),
          rest: a.limits.rest,
          max: a.limits.max,
          maxSource: a.limits.maxSource,
        }
      : null,
    distribution:
      total >= 30
        ? {
            easy: ((z[0] as number) + (z[1] as number)) / total,
            moderate: (z[2] as number) / total,
            hard: ((z[3] as number) + (z[4] as number)) / total,
            minutes: total,
          }
        : null,
    weeks: rows,
    sessions: listed.map((x) => ({
      ...x.s,
      hrGap: drawn(x.hr, hr),
      vigorousGap: drawn(x.vigorous, vigorous),
      belowZones: x.s.cls === "walk" && !x.s.zones?.some((m) => m > 0),
    })),
    compare: { hr, vigorous, line: compareLine(hr, vigorous, listed.length) },
    sharedSpan: Math.max(
      MIN_SHARED_SPAN,
      ...[...weeks.values()].map((w) =>
        Math.abs(deviceGap(w.shared?.portal ?? null, w.shared?.tracker ?? null) ?? 0),
      ),
    ),
    comparableDays: [...weeks.values()].reduce((n, w) => n + (w.shared?.days ?? 0), 0),
    compareMin: { days: COMPARE_MIN_DAYS, sessions: COMPARE_MIN_SESSIONS },
    trackerName: a.trackerName,
    charts,
  };
}
