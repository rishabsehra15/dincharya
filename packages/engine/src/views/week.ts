import type { Analysis } from "../analysis.ts";
import { type Pace, type Rate, rateText, weighInsText } from "../body.ts";
import { type Night, SLEEP_AVERAGE_ACT_H, SLEEP_AVERAGE_WATCH_H, sleepPlan, sri, timing } from "../sleep.ts";
import { mean } from "../stats.ts";
import { addDays, type IsoDate, weekStart } from "../time.ts";
import {
  DAY_STATUS_WORD,
  freeDays,
  sessionsLeft,
  type WeekPlan,
  weekdayName,
  weekPlan,
} from "../training.ts";
import { hoursText, plural, waitText } from "../words.ts";
import { type WeightPace, weightPace } from "./body.ts";
import type { ObsRow } from "./shared.ts";
import { nightSignal, type StateTone } from "./signals.ts";
import { type TodayView, todayView } from "./today.ts";

interface Pair {
  now: number | null;
  before: number | null;
}

/**
 * How a row is drawn, its dot and its tag alike. Orange: outside the range or target. Amber: a
 * watch. Green: a target met, and nothing else. Ink: on track. Grey: nothing is judged yet.
 */
export type CheckTone = StateTone | "caution";

export interface Check {
  key: string;
  label: string;
  /** What happened, with the numbers. */
  finding: string;
  /**
   * Where the row stands, which is also its place in the review: "act" needs a change and comes
   * first, then "watch", then "unknown" (waiting for data), then "good".
   */
  state: "good" | "watch" | "act" | "unknown";
  /** The one tone of the row. */
  tone: CheckTone;
  /** The state in a word or two, ready to show: "On track", "Missed". */
  tag: string;
  /** What to do. A row that needs a change always has one. */
  action: string | null;
}

/** A check before it has its tag and its tone; a check may name its own. */
type Draft = Omit<Check, "tag" | "tone"> & { tag?: string; tone?: CheckTone };

const STATE_WORD: Record<Check["state"], string> = {
  good: "On track",
  watch: "Watch",
  act: "Needs a change",
  unknown: "Not enough data",
};

/** The tone a state has unless the row names another: a target that was met is green. */
const STATE_TONE: Record<Check["state"], CheckTone> = {
  act: "out",
  watch: "caution",
  unknown: "mute",
  good: "ink",
};

/** The rows that need a change come first. */
const STATE_ORDER: Record<Check["state"], number> = { act: 0, watch: 1, unknown: 2, good: 3 };

/** An average of the week needs this many nights or finished days. */
const WEEK_MIN = 3;

/** A week's sleeping heart rate this far above the week before is a rise to watch. */
const RISE_BPM = 3;

export interface WeekView {
  /** The viewed date; days after it are still to come. */
  date: IsoDate;
  week: IsoDate;
  end: IsoDate;
  /** True once the viewed date is the week's Sunday or later: the averages cover the whole week. */
  complete: boolean;
  /** True when this is the week that contains the calendar day now. */
  isCurrent: boolean;
  plan: WeekPlan;
  /** `count` is what the average rests on, in words: "2 weigh-ins". */
  weight: { avg: Pair; n: number; rate: Rate | null; count: string };
  /** `wait` is set while there is no average: what there is against what it needs, "2 of 3 nights". */
  sleep: {
    avgH: Pair;
    nights: number;
    bedSd: number | null;
    sri: number | null;
    count: string;
    wait: string | null;
  };
  steps: { avg: Pair; days: number; goalDays: number; count: string; wait: string | null };
  shr: Pair & { wait: string | null };
  /** The review, the rows that need a change first. */
  checks: Check[];
}

function avg(vs: number[], min = 1): number | null {
  return vs.length >= min ? (mean(vs) as number) : null;
}

/**
 * Planned sessions of one kind, read from the plan's day statuses: the same statuses the week
 * list and the Home marks show. A missed session is outside the target; its action names `day`,
 * the free day after the viewed date it can still be done on, or says that the week has none left.
 */
function sessionCheck(
  plan: WeekPlan,
  kind: "gym" | "run",
  words: { one: string; label: string; key: string },
  day: IsoDate | undefined,
): Draft {
  const planned = plan.days.filter((d) => d.planned === kind);
  const done = plan.done[kind];
  const missed = plan.missed[kind];
  const next = sessionsLeft(plan).find((d) => d.planned === kind);
  const nextText = next
    ? `Next is ${next.status === "due" ? "today" : weekdayName(next.date)}.`
    : "None left this week.";
  const base = { key: words.key, label: words.label, action: null };
  if (!planned.length)
    return { ...base, finding: `No ${words.one} planned.`, state: "unknown", tag: "Nothing planned" };
  if (done >= planned.length)
    return { ...base, finding: `${done} of ${planned.length} done.`, state: "good", tone: "good" };
  if (missed === 0)
    return done === 0
      ? {
          ...base,
          finding: `No ${words.one} due yet. ${nextText}`,
          state: "good",
          tone: "mute",
          tag: "Not due yet",
        }
      : { ...base, finding: `${done} of ${planned.length} done. ${nextText}`, state: "good" };
  const what = missed === 1 ? `the missed ${words.one}` : `one missed ${words.one}`;
  return {
    ...base,
    finding: `${missed} missed, ${done} of ${planned.length} done. ${nextText}`,
    state: "act",
    tag: DAY_STATUS_WORD.missed,
    action: day
      ? `Do ${what} on ${weekdayName(day)}.`
      : "No free day left this week. Plan it first next week.",
  };
}

/** Where a provisional rate stands against the target, for a sentence that then names the target. */
const AGAINST: Record<Pace["where"], string> = {
  gaining: "a gain against the target",
  slow: "slower than the target",
  "on target": "inside the target",
  "too fast": "faster than the target",
};

/**
 * The weight against its target. A change is advised from the full rate only, and only when its
 * whole interval agrees. A provisional rate is set against the target and waits for more
 * weigh-ins; a goal that is reached, or that is not a loss, has no loss target.
 */
function weightCheck(w: WeightPace, thisWeek: number, band: { min: number; max: number }): Draft {
  const base = { key: "weight", label: "Weight", action: null };
  const { rate, pace, provisional: early, target, verdict } = w;
  const full = rate ? `${rateText(rate)}, from ${rate.n} weigh-ins.` : null;
  if (w.aim === "reached" || w.aim === "gain") {
    // Both are read from the way to the goal, so there is a goal and a trend.
    const goal = (w.goal as NonNullable<WeightPace["goal"]>).text;
    const trend = `${(w.trend as number).toFixed(1)} kg`;
    if (w.aim === "reached") {
      const pacing = full ? `, ${full}` : early ? `, ${early.value}, provisional.` : ".";
      return {
        ...base,
        finding: `Goal of ${goal} reached: trend ${trend}${pacing}`,
        state: "good",
        tone: "good",
        tag: "Goal reached",
      };
    }
    return {
      ...base,
      finding: `The goal of ${goal} is above the trend of ${trend}, so there is no loss target.${full ? ` ${full}` : ""}`,
      state: "unknown",
      tag: "No loss target",
    };
  }
  if (rate && pace && full) {
    const range = `${band.min}-${band.max}% a week`;
    // A change is advised only when the whole interval agrees; otherwise the finding says it is not clear yet.
    const unsure = ` The likely range still reaches ${pace.where === "on target" ? "outside" : "into"} the target, so this is not certain yet.`;
    const row = (finding: string, state: Check["state"], action: string | null): Draft => ({
      ...base,
      finding: pace.sure ? finding : `${finding}${unsure}`,
      state: pace.sure ? state : state === "good" ? "good" : "watch",
      // Inside the target with the whole interval is a target met.
      ...(pace.sure && state === "good" ? { tone: "good" as const } : {}),
      action: pace.sure ? action : null,
    });
    if (pace.where === "gaining")
      return row(`Gaining: ${full}`, "act", "Check portions for three days before changing the plan.");
    if (pace.where === "slow")
      return row(
        `Slower than the ${range} target: ${full}`,
        "watch",
        "If this holds for two weeks, add steps first.",
      );
    if (pace.where === "on target") return row(`Inside the ${range} target: ${full}`, "good", null);
    return row(
      `Faster than the ${range} target: ${full}`,
      "act",
      "Add about 150 kcal a day and keep the gym sessions, which protect lean mass.",
    );
  }
  if (early && target && verdict) {
    return {
      ...base,
      finding: `Provisional: ${early.value}, ${AGAINST[verdict.where]} of ${target.minKg.toFixed(2)} to ${target.maxKg.toFixed(2)} kg a week.`,
      state: "unknown",
      // The row waits for the full rate: its tag is that wait, in the one wording of every page.
      tag: weighInsText(w.weighIns28),
      action: "Weigh in every morning to confirm the rate.",
    };
  }
  return {
    ...base,
    finding: `${weighInsText(w.weighIns28)} for a weekly rate; ${thisWeek} this week.`,
    state: "unknown",
    action: "Weigh in every morning, so that the trend can be read.",
  };
}

/**
 * The night whose state the Home tile shows: the viewed date's or, on the day itself while its
 * reading is not in, the newest night before it in the row.
 */
function shownNight(row: ObsRow, today: TodayView): IsoDate | null {
  if (row.points.some((p) => p.date === today.date && p.v !== null)) return today.date;
  if (!today.isToday) return null;
  return row.points.filter((p) => p.date < today.date && p.v !== null).at(-1)?.date ?? null;
}

/** The week's sleeping heart rate against the week before, in words, and whether it is a rise to watch. */
function weekOnWeek(shr: Pair, complete: boolean): { text: string; rise: boolean } | null {
  if (shr.now === null || shr.before === null) return null;
  const d = shr.now - shr.before;
  const change =
    Math.abs(d) < 1 ? "level with" : `${Math.abs(d).toFixed(1)} bpm ${d > 0 ? "above" : "below"}`;
  return {
    text: `${shr.now.toFixed(0)} bpm on average, ${change} ${complete ? "last week" : "the same days last week"}.`,
    rise: d >= RISE_BPM,
  };
}

/**
 * The sleeping heart rate. Its state on the viewed date is the one Home, Today and Heart show,
 * from the same row: a night above the range is orange with the same words, and when the day's
 * answer is to rest, the row needs a change and gives Today's own action. The week's average
 * against the week before can only add a watch, with what the rise suggests. Null when there is
 * neither.
 */
function shrCheck(today: TodayView, shr: Pair, complete: boolean): Draft | null {
  const row = today.chart.rows.find((r) => r.key === "shr");
  const night = row ? shownNight(row, today) : null;
  const s = night ? nightSignal(row, night) : null;
  const base = { key: "shr", label: "Sleeping heart rate" };
  const week = weekOnWeek(shr, complete);
  if (night && s?.state === "out") {
    const also = week ? ` This week: ${week.text}` : "";
    return today.headroom.verdict === "rest"
      ? { ...base, finding: `${today.why}${also}`, state: "act", tag: s.text, action: today.action }
      : {
          ...base,
          finding: `${weekdayName(night)}: ${s.line}.${also}`,
          state: "watch",
          tone: "out",
          tag: s.text,
          action: null,
        };
  }
  if (!week) return null;
  // What a rise suggests is part of the finding: it is a reading, not something to do.
  if (week.rise)
    return {
      ...base,
      finding: `${week.text} A rise of ${RISE_BPM} bpm or more over a week suggests the load or the deficit is costing recovery.`,
      state: "watch",
      action: null,
    };
  if (s?.state === "forming")
    return { ...base, finding: week.text, state: "unknown", tag: s.text, action: null };
  return {
    ...base,
    finding: week.text,
    state: "good",
    ...(s?.state === "in" ? { tag: s.text } : {}),
    action: null,
  };
}

/** The week (Monday start) containing the viewed date, against the same days of the week before, with plain decisions. */
export function weekView(a: Analysis): WeekView {
  const { ds } = a;
  const p = ds.profile;
  const week = weekStart(ds.date);
  const end = addDays(week, 6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter((d) => d <= ds.date);
  // The week before is cut to the same weekdays, so a part week is never set against a whole one.
  const back = (ds2: IsoDate[]) => ds2.map((d) => addDays(d, -7));
  const pick = <T>(m: Map<IsoDate, T>, ds2: IsoDate[]) =>
    ds2.map((d) => m.get(d)).filter((v): v is T => v !== undefined);

  const weighIns = pick(a.weight, days);
  const w = { now: avg(weighIns), before: avg(pick(a.weight, back(days))) };
  const asleep = (ns: Night[]) => ns.map((n) => (n.asleepMin + n.napMin) / 60);
  const nightsNow = pick(a.nights, days);
  const sl = {
    now: avg(asleep(nightsNow), WEEK_MIN),
    before: avg(asleep(pick(a.nights, back(days))), WEEK_MIN),
  };
  // A day still running is not a day's steps yet.
  const stepDays = days.filter((d) => d < a.today);
  const stepsNow = pick(a.steps, stepDays);
  const st = { now: avg(stepsNow, WEEK_MIN), before: avg(pick(a.steps, back(stepDays)), WEEK_MIN) };
  const shrNow = pick(a.shr, days);
  const shr = { now: avg(shrNow, WEEK_MIN), before: avg(pick(a.shr, back(days)), WEEK_MIN) };
  const plan = weekPlan(p, a.sessions, ds.date);
  const weight = weightPace(a);
  const t = timing(a.nights, ds.date);
  const reg = sri(ds.sleeps, ds.date);
  const goalDays = stepsNow.filter((v) => v >= p.stepGoal).length;
  // The day's one answer, and the row every page takes the sleeping heart rate from.
  const today = todayView(a);

  const checks: Draft[] = [];
  if (p.goal) checks.push(weightCheck(weight, weighIns.length, p.lossRatePct));
  // A missed session can still be done on a later day with nothing else to do; each missed kind
  // gets a day of its own. The viewed date is never named: what to do on it is the day's one
  // answer, on Today and Home.
  const free = freeDays(plan, addDays(ds.date, 1));
  checks.push(
    sessionCheck(plan, "gym", { key: "gym", label: "Strength sessions", one: "gym session" }, free[0]),
  );
  if (plan.planned.run + plan.planned.optionalRun > 0) {
    const run = sessionCheck(
      plan,
      "run",
      { key: "run", label: "Runs", one: "run" },
      free[plan.missed.gym > 0 ? 1 : 0],
    );
    checks.push(
      plan.planned.optionalRun > 0
        ? {
            ...run,
            finding: `${run.finding} ${plural(plan.planned.optionalRun, "optional run")} on the plan.`,
          }
        : run,
    );
  }
  if (sl.now !== null) {
    const short = p.sleepNeedH - sl.now;
    const sp = sleepPlan(p);
    const need = Number.isInteger(p.sleepNeedH) ? `${p.sleepNeedH} h` : hoursText(p.sleepNeedH);
    checks.push({
      key: "sleep",
      label: "Sleep",
      finding: `${hoursText(sl.now)} a night on average against a need of ${need}${t ? `; bedtime varies by ${Math.round(t.bedSd)} min` : ""}.`,
      state: short <= SLEEP_AVERAGE_WATCH_H ? "good" : short <= SLEEP_AVERAGE_ACT_H ? "watch" : "act",
      // Only an average that reaches the need is a target met.
      ...(short <= 0 ? { tone: "good" as const } : {}),
      action: short > SLEEP_AVERAGE_WATCH_H ? `${sp.text}.` : null,
    });
  }
  if (st.now !== null) {
    const state = st.now >= p.stepGoal ? "good" : st.now >= 0.8 * p.stepGoal ? "watch" : "act";
    const gap = Math.max(100, Math.round((p.stepGoal - st.now) / 100) * 100);
    checks.push({
      key: "steps",
      label: "Steps",
      finding: `${Math.round(st.now).toLocaleString("en-GB")} a day on average; ${goalDays} of ${stepsNow.length} days reached ${p.stepGoal.toLocaleString("en-GB")}.`,
      state,
      ...(state === "good" ? { tone: "good" as const } : {}),
      action: state === "act" ? `Add about ${gap.toLocaleString("en-GB")} steps a day.` : null,
    });
  }
  const heart = shrCheck(today, shr, ds.date >= end);
  if (heart) checks.push(heart);

  return {
    date: ds.date,
    week,
    end,
    complete: ds.date >= end,
    isCurrent: weekStart(a.today) === week,
    plan,
    weight: { avg: w, n: weighIns.length, rate: weight.rate, count: plural(weighIns.length, "weigh-in") },
    sleep: {
      avgH: sl,
      nights: nightsNow.length,
      bedSd: t?.bedSd ?? null,
      sri: reg,
      count: plural(nightsNow.length, "night"),
      wait: sl.now === null ? waitText(nightsNow.length, WEEK_MIN, "nights") : null,
    },
    steps: {
      avg: st,
      days: stepsNow.length,
      goalDays,
      count: plural(stepsNow.length, "finished day"),
      wait: st.now === null ? waitText(stepsNow.length, WEEK_MIN, "finished days") : null,
    },
    shr: { ...shr, wait: shr.now === null ? waitText(shrNow.length, WEEK_MIN, "nights") : null },
    checks: checks
      .map((c) => ({ ...c, tag: c.tag ?? STATE_WORD[c.state], tone: c.tone ?? STATE_TONE[c.state] }))
      .sort((x, y) => STATE_ORDER[x.state] - STATE_ORDER[y.state]),
  };
}
