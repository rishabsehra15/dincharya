import type { Analysis } from "../analysis.ts";
import type { DayMap } from "../baseline.ts";
import {
  aboveMedian,
  type Exposure,
  findPatterns,
  type Outcome,
  PATTERN_MIN_DAYS,
  type PatternResult,
} from "../patterns.ts";
import { addDays, dateRange, type IsoDate, later, weekday } from "../time.ts";

export interface PatternsView extends PatternResult {
  date: IsoDate;
  days: number;
  /** A question is tested once it has this many days with the thing and this many without. */
  minDays: number;
  /** The tested questions in one line: "10 tested, none held up." */
  summary: string;
  /**
   * The tested questions that did not hold up, counted for the control that folds them when some
   * did: "8 did not hold up". Each of those rows says for itself how sure it is.
   */
  rest: string;
}

/** How many questions were tested and how many of them held up, in one line. */
export function patternsSummary(tested: number, held: number): string {
  if (!tested) return "No question has enough days yet.";
  return `${tested} tested, ${held || "none"} held up.`;
}

/**
 * The questions the portal asks of the person's own data. A day's exposure is paired with the
 * night that follows it (lag 1: the night ending next morning) or with the same day (lag 0).
 */
export function patternsView(a: Analysis): PatternsView {
  const { ds } = a;
  const date = ds.date;
  const first = later(a.first, addDays(date, -180));
  const days = dateRange(first, addDays(date, -1));
  const flag = (fn: (d: IsoDate) => boolean | null): Map<IsoDate, boolean> => {
    const m = new Map<IsoDate, boolean>();
    for (const d of days) {
      const v = fn(d);
      if (v !== null) m.set(d, v);
    }
    return m;
  };
  const worn = (d: IsoDate) => a.steps.has(d) || a.nights.has(d);
  const sessionsOn = (d: IsoDate) => a.sessions.filter((s) => s.date === d && s.minutes >= 10);

  const exposures: Exposure[] = [
    {
      key: "late-workout",
      label: "a workout that started after 19:00",
      days: flag((d) =>
        worn(d) ? sessionsOn(d).some((s) => s.cls !== "walk" && s.startMin >= 19 * 60) : null,
      ),
    },
    {
      key: "gym",
      label: "a strength session",
      days: flag((d) => (worn(d) ? sessionsOn(d).some((s) => s.cls === "strength") : null)),
    },
    {
      key: "run",
      label: "a run",
      days: flag((d) => (worn(d) ? sessionsOn(d).some((s) => s.cls === "run") : null)),
    },
    {
      key: "free-day",
      label: "a scheduled day off",
      when: "On scheduled days off",
      days: flag((d) => !ds.profile.workdays.includes(weekday(d))),
    },
    {
      key: "late-bed",
      label: "a bedtime after 01:00",
      days: flag((d) => {
        const n = a.nights.get(d);
        return n ? n.bedMin >= 780 : null;
      }),
    },
    {
      key: "short-sleep",
      label: "under 6 hours of sleep the night before",
      days: flag((d) => {
        const n = a.nights.get(d);
        return n ? n.asleepMin + n.napMin < 360 : null;
      }),
    },
  ];
  // These two need 14 days of history; until then they are listed as questions with no days.
  const many = aboveMedian(new Map([...a.steps].filter(([d]) => d >= first && d < date)));
  exposures.push({ key: "many-steps", label: "more steps than your median", days: many ?? new Map() });
  const stillMap: DayMap = new Map();
  for (const [d, m] of a.move) if (m.still !== null && d < date) stillMap.set(d, m.still);
  exposures.push({
    key: "very-still",
    label: "more still time than your median",
    days: aboveMedian(stillMap) ?? new Map(),
  });

  const asleepH: DayMap = new Map([...a.nights].map(([d, n]) => [d, (n.asleepMin + n.napMin) / 60]));
  const bedH: DayMap = new Map([...a.nights].map(([d, n]) => [d, n.bedMin / 60]));
  const outcomes: Outcome[] = [
    {
      key: "shr-next",
      label: "sleeping heart rate that night",
      unit: "bpm",
      values: a.shr,
      lag: 1,
      digits: 1,
      better: -1,
    },
    { key: "hrv-next", label: "HRV that night", unit: "ms", values: a.hrv, lag: 1, digits: 0, better: 1 },
    {
      key: "sleep-next",
      label: "sleep that night",
      unit: "h",
      values: asleepH,
      lag: 1,
      digits: 1,
      better: 1,
      words: ["longer", "shorter"],
    },
    {
      key: "bed-next",
      label: "bedtime that night",
      unit: "h",
      values: bedH,
      lag: 1,
      digits: 1,
      better: -1,
      words: ["later", "earlier"],
    },
    {
      key: "steps-same",
      label: "steps that day",
      unit: "steps",
      values: a.steps,
      lag: 0,
      digits: 0,
      better: 1,
      plural: true,
    },
    {
      key: "shr-same",
      label: "sleeping heart rate the next night",
      unit: "bpm",
      values: a.shr,
      lag: 1,
      digits: 1,
      better: -1,
    },
  ];

  const pairs: Array<[string, string]> = [
    ["late-workout", "shr-next"],
    ["late-workout", "sleep-next"],
    ["late-workout", "bed-next"],
    ["late-workout", "hrv-next"],
    ["gym", "shr-next"],
    ["gym", "sleep-next"],
    ["gym", "hrv-next"],
    ["run", "shr-next"],
    ["run", "sleep-next"],
    ["run", "hrv-next"],
    ["many-steps", "shr-next"],
    ["many-steps", "sleep-next"],
    ["very-still", "sleep-next"],
    ["very-still", "shr-next"],
    ["free-day", "sleep-next"],
    ["free-day", "bed-next"],
    ["free-day", "steps-same"],
    ["late-bed", "steps-same"],
    ["short-sleep", "steps-same"],
    ["short-sleep", "shr-same"],
  ];
  const res = findPatterns(exposures, outcomes, pairs);
  return {
    ...res,
    date,
    days: days.filter(worn).length,
    minDays: PATTERN_MIN_DAYS,
    summary: patternsSummary(res.tested, res.findings.length),
    rest: `${res.tested - res.findings.length} did not hold up`,
  };
}
