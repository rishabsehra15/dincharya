import {
  classify,
  type HrLimits,
  minutesIn,
  peak30s,
  trimp,
  type WorkoutClass,
  zoneMinutes,
} from "./heart.ts";
import { mean, sd } from "./stats.ts";
import { addDays, type IsoDate, localDate, localMinute, weekday, weekStart } from "./time.ts";
import {
  deviceLabel,
  type HrMinutes,
  type Profile,
  type Sample,
  type SessionKind,
  type Workout,
} from "./types.ts";

export interface Session {
  id: string;
  date: IsoDate;
  startMin: number;
  minutes: number;
  type: string;
  label: string;
  cls: WorkoutClass;
  distanceKm: number | null;
  meanHr: number | null;
  peakHr: number | null;
  /** Banister TRIMP; null for strength (separate lane) or without heart rate. */
  load: number | null;
  zones: number[] | null;
  /** Metres per minute per beat; runs of 15+ minutes and 2+ km only. */
  efficiency: number | null;
  /** The device or app that recorded the session, and whose summary the tracker columns show. */
  source: string;
  /** Minutes at 60% of heart-rate reserve or more, by the portal's rest and maximum. */
  vigorousMin: number | null;
  /** The tracker's own mean heart rate and its vigorous plus peak minutes (also 60%+ of reserve, by its limits). */
  trackerMeanHr: number | null;
  trackerVigorousMin: number | null;
}

export function sessions(
  ws: readonly Workout[],
  hr: HrMinutes,
  raw: Map<string, Sample[]>,
  lim: HrLimits | null,
  sex: Profile["sex"],
): Session[] {
  return ws.map((w) => {
    const mins = minutesIn(hr, w.start, w.end);
    const cls = classify(w);
    const minutes = (w.end - w.start) / 60;
    const meanHr = mins.length >= Math.min(5, minutes / 2) ? (mean(mins.map((m) => m.bpm)) as number) : null;
    const pk = peak30s(raw.get(w.id) ?? []);
    const dist = w.distanceM !== null ? w.distanceM / 1000 : null;
    const eff =
      cls === "run" && meanHr && dist !== null && dist >= 2 && minutes >= 15
        ? (dist * 1000) / minutes / meanHr
        : null;
    const zonesOf = lim && meanHr !== null ? zoneMinutes(mins, lim.rest, lim.max) : null;
    return {
      id: w.id,
      date: localDate(w.start, w.off),
      startMin: localMinute(w.start, w.off),
      minutes,
      type: w.type,
      label: w.label,
      cls,
      distanceKm: dist,
      meanHr,
      peakHr: pk,
      load: lim && meanHr !== null && cls !== "strength" ? trimp(mins, lim.rest, lim.max, sex) : null,
      zones: zonesOf,
      efficiency: eff,
      source: deviceLabel(w.source),
      vigorousMin: zonesOf === null ? null : zonesOf.slice(1).reduce((x, y) => x + y, 0),
      trackerMeanHr: w.tracker?.meanHr ?? null,
      trackerVigorousMin:
        w.tracker && w.tracker.vigorousMin !== null ? w.tracker.vigorousMin + (w.tracker.peakMin ?? 0) : null,
    };
  });
}

/**
 * A session's number by the portal and by the device that recorded it agree when the two whole
 * numbers the page shows are at most this far apart. One step is what rounding alone can make:
 * the portal averages per-minute medians and the device its own samples, and a minute at the edge
 * of a zone can fall on either side. From two steps on, the two really differ.
 */
export const HR_AGREE_BPM = 1;
export const VIGOROUS_AGREE_MIN = 1;

/** The device's number minus the portal's, both as whole numbers; null when one of them is missing. */
export function deviceGap(portal: number | null, device: number | null): number | null {
  return portal === null || device === null ? null : Math.round(device) - Math.round(portal);
}

export interface LoadPoint {
  load: number;
  fitness: number;
  fatigue: number;
  form: number;
}

/** Fitness is read against its own value this many days before. */
export const LOAD_LOOKBACK_DAYS = 28;

/** Two load numbers read as level when they are closer than this share of the larger one, or than one point. */
export const LOAD_LEVEL_SHARE = 0.1;

/** Where a load number stands against another: above it, below it, or level with it. */
export function loadAgainst(now: number, ref: number): "above" | "below" | "level" {
  const d = now - ref;
  if (Math.abs(d) < Math.max(1, LOAD_LEVEL_SHARE * Math.max(now, ref))) return "level";
  return d > 0 ? "above" : "below";
}

/**
 * How to read fitness and fatigue, from the two numbers themselves. Fitness is the usual daily
 * load of about six weeks, so it is read against its own value `LOAD_LOOKBACK_DAYS` before
 * (`before`). Fatigue is the load of the last week, so it is read against fitness. Neither has a
 * target, so neither reading is a verdict.
 */
export function loadReading(
  now: LoadPoint,
  before: LoadPoint | undefined,
): { fitness: string; fatigue: string } {
  const week = loadAgainst(now.fatigue, now.fitness);
  const was = before ? loadAgainst(now.fitness, before.fitness) : null;
  return {
    fitness:
      was === null
        ? "Four weeks of load are not on record yet"
        : was === "level"
          ? "Level over four weeks"
          : `${was === "above" ? "Up" : "Down"} from ${Math.round((before as LoadPoint).fitness)} over four weeks`,
    fatigue:
      week === "above"
        ? "Above fitness: a harder week than your usual"
        : week === "below"
          ? "Below fitness: an easier week than your usual"
          : "Level with fitness: a usual week for you",
  };
}

/** Fitness (42-day) and fatigue (7-day) exponentially weighted daily load; form = yesterday's fitness - fatigue. */
export function loadSeries(
  daily: Map<IsoDate, number>,
  first: IsoDate,
  last: IsoDate,
): Map<IsoDate, LoadPoint> {
  const out = new Map<IsoDate, LoadPoint>();
  let fit = 0;
  let fat = 0;
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const load = daily.get(d) ?? 0;
    const form = fit - fat;
    fit += (load - fit) / 42;
    fat += (load - fat) / 7;
    out.set(d, { load, fitness: fit, fatigue: fat, form });
  }
  return out;
}

/** Foster 1998 monotony (mean / SD of the 7 daily loads ending on `date`, rest days 0) and strain. */
export function monotony(
  daily: Map<IsoDate, number>,
  date: IsoDate,
): { monotony: number; strain: number } | null {
  const vs = Array.from({ length: 7 }, (_, i) => daily.get(addDays(date, -i)) ?? 0);
  const s = sd(vs) as number;
  const m = mean(vs) as number;
  if (!s || !m) return null;
  return { monotony: m / s, strain: vs.reduce((a, b) => a + b, 0) * (m / s) };
}

/** Where a day stands against the plan. Only a planned gym session or run can be done, missed or due. */
export type DayStatus = "done" | "missed" | "due" | "planned" | "rest";

/** The status in words, the same on every page. */
export const DAY_STATUS_WORD: Record<DayStatus, string> = {
  done: "Done",
  missed: "Missed",
  due: "Due today",
  planned: "Planned",
  rest: "Rest",
};

export interface PlanDay {
  date: IsoDate;
  planned: SessionKind;
  /** Every session of the day, in the order done. */
  done: WorkoutClass[];
  status: DayStatus;
  /** The status in words: "Missed". */
  word: string;
  /** The day's sessions that are not the planned one, by kind, in the order done: a walk, a run on a rest day. */
  extra: Array<{ cls: WorkoutClass; n: number }>;
  /** Set when the planned session was done on another day of the week: that day. */
  doneOn?: IsoDate;
}

export interface WeekPlan {
  week: IsoDate;
  planned: { gym: number; run: number; optionalRun: number };
  /** Planned gym sessions and runs that were done, on their day or on another day of the week; `other` counts cardio sessions that are neither. */
  done: { gym: number; run: number; other: number };
  /** Planned gym sessions and runs whose day passed and that no session of the week covers. */
  missed: { gym: number; run: number };
  days: PlanDay[];
}

/** A session counts for the plan from this many minutes. */
export const PLAN_SESSION_MIN = 10;

/** The kind of session that makes a planned day done; null for a day with nothing due. */
const DUE: Partial<Record<SessionKind, WorkoutClass>> = { gym: "strength", run: "run" };

/**
 * One day against the plan by its own sessions, as it stood on `date`. A planned gym session or
 * run is done when a session of that kind is among the day's sessions; once its day has passed
 * without one it is missed, whatever else was done that day (weekPlan then looks at the rest of
 * the week). An optional run and a rest day are never due.
 */
export function dayStatus(
  planned: SessionKind,
  done: readonly WorkoutClass[],
  day: IsoDate,
  date: IsoDate,
): DayStatus {
  const want = DUE[planned];
  if (!want) return "rest";
  if (done.includes(want)) return "done";
  return day < date ? "missed" : day === date ? "due" : "planned";
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Planned against done for the week (Monday start) containing `date`, as it stood on `date`.
 *
 * A planned session is done by a session of its kind on its own day. People also move sessions:
 * a session of the kind done on another day of the week (a day that does not need it for itself)
 * covers the earliest planned day of that kind that has none. That day is then done, and says on
 * which day. A planned day that no session of the week covers is missed once it has passed.
 */
export function weekPlan(profile: Profile, ss: readonly Session[], date: IsoDate): WeekPlan {
  const week = weekStart(date);
  const days: PlanDay[] = [];
  const planned = { gym: 0, run: 0, optionalRun: 0 };
  const done = { gym: 0, run: 0, other: 0 };
  const missed = { gym: 0, run: 0 };
  for (let i = 0; i < 7; i++) {
    const d = addDays(week, i);
    const kind = profile.weekly[i] ?? "rest";
    if (kind === "gym") planned.gym++;
    if (kind === "run") planned.run++;
    if (kind === "optional-run") planned.optionalRun++;
    const classes = ss
      .filter((s) => s.date === d && s.date <= date && s.minutes >= PLAN_SESSION_MIN)
      .map((s) => s.cls);
    const status = dayStatus(kind, classes, d, date);
    done.other += classes.filter((c) => c === "cardio").length;
    const extra = new Map<WorkoutClass, number>();
    for (const c of classes) if (c !== DUE[kind]) extra.set(c, (extra.get(c) ?? 0) + 1);
    days.push({
      date: d,
      planned: kind,
      done: classes,
      status,
      word: DAY_STATUS_WORD[status],
      extra: [...extra].map(([cls, n]) => ({ cls, n })),
    });
  }
  for (const kind of ["gym", "run"] as const) {
    const cls = DUE[kind] as WorkoutClass;
    // Sessions of this kind that their own day does not need: every one on another day, and
    // every one after the first on a day that has this kind in the plan. A run on an optional-run
    // day is that optional run, and stands in for no other.
    const spare: number[] = [];
    days.forEach((day, i) => {
      if (kind === "run" && day.planned === "optional-run") return;
      const n = day.done.filter((c) => c === cls).length;
      for (let k = day.planned === kind ? 1 : 0; k < n; k++) spare.push(i);
    });
    for (const day of days) {
      if (day.planned !== kind) continue;
      if (day.status !== "done" && spare.length > 0) {
        const on = spare.shift() as number;
        day.status = "done";
        day.doneOn = (days[on] as PlanDay).date;
        day.word = `${DAY_STATUS_WORD.done} on ${WEEKDAY_SHORT[on]}`;
      }
      if (day.status === "done") done[kind]++;
      if (day.status === "missed") missed[kind]++;
    }
  }
  return { week, planned, done, missed, days };
}

/** The planned gym sessions and runs still to come: the one due on the viewed date, then the later ones. */
export function sessionsLeft(plan: WeekPlan): PlanDay[] {
  return plan.days.filter((d) => d.status === "due" || d.status === "planned");
}

/**
 * The days of the plan's week, from `from` on, with no gym session or run to do: a rest day, an
 * optional-run day, and a planned day that a session on another day already covers. A missed
 * session can still be done on one of them.
 */
export function freeDays(plan: WeekPlan, from: IsoDate): IsoDate[] {
  return plan.days
    .filter((d) => d.date >= from && (d.status === "rest" || d.doneOn !== undefined))
    .map((d) => d.date);
}

const WEEKDAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** A day of the week in words, as the plan's pages name it: "Thursday". */
export function weekdayName(day: IsoDate): string {
  return WEEKDAY_LONG[weekday(day)] as string;
}
