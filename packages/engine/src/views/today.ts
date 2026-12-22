import { type Budget, budget, usualByHour } from "../activity.ts";
import type { Analysis } from "../analysis.ts";
import { goalText, weighInsIn, weighInsText, weightRate } from "../body.ts";
import {
  breathingState,
  type Headroom,
  headroom,
  hrvOut,
  hrvState,
  isShortNight,
  type Part,
  PROVISIONAL_NIGHTS,
  RHR_HIGH_BPM,
  rhrNights,
  rhrState,
  strainAlert,
  strainRun,
  type Verdict,
} from "../headroom.ts";
import { regularity, SHORTFALL_OUT_H, shortfall, sleepPlan } from "../sleep.ts";
import { addDays, clock, type IsoDate, localMinute, weekday } from "../time.ts";
import type { SessionKind } from "../types.ts";
import { hm, hoursText, RANGE_FORMING, targetHours, waitText } from "../words.ts";
import { rateLine, weightPace } from "./body.ts";
import {
  breathingRow,
  hrvRow,
  hrvWait,
  lastDates,
  type NightWait,
  nightsToGo,
  type ObsRow,
  shrWait,
  sleepingHrRow,
  sleepRow,
  tempRow,
  waitWords,
} from "./shared.ts";
import {
  limitTone,
  nightSignal,
  type Signal,
  type StateTone,
  sleepSignal,
  stepsSignal,
  type Whose,
} from "./signals.ts";
import { fortnightWait, regularityWait } from "./sleep.ts";

/** The day's signals, each with the one state every page shows. */
export interface DayStates {
  shr: Signal;
  hrv: Signal;
  sleep: Signal;
  steps: Signal;
}

export interface TodayView {
  date: IsoDate;
  isToday: boolean;
  headroom: Headroom;
  /**
   * What the day asks for, in one short sentence: the verdict applied to the day's plan, or the
   * plan alone on a day without a verdict. A day that is over says what it was for, and never
   * "today". Nothing else on a page repeats it.
   */
  action: string;
  /**
   * The one reason for the action: the biggest reason for the score, or why there is no verdict.
   * A score that waits, or is provisional, says so in words that are no reason for the action.
   */
  why: string;
  /** The bedtime target for tonight, when sleep is the weak point: "Asleep by 23:30". Null on a past day. */
  tonight: string | null;
  /** Each signal of the day with its one state. */
  states: DayStates;
  /** How many of the score's parts were counted today. */
  signals: { counted: number; of: number };
  /** For each part of the score that does not count yet, what it waits for: "5 of 14 nights". */
  waits: Partial<Record<Part["key"], string>>;
  /** The day's own arithmetic, one line per part. */
  calc: string[];
  /** The score against the day before. */
  since: Since | null;
  reasons: string[];
  plan: { kind: SessionKind; text: string; bedtime: string };
  chart: { dates: IsoDate[]; rows: ObsRow[] };
  lastNight: {
    bed: string;
    wake: string;
    asleep: string;
    asleepMin: number;
    inBed: string;
    efficiency: number;
    napMin: number;
  } | null;
  sleep: {
    needH: number;
    /** The need as a length of time: "8 h", "7 h 30". */
    need: string;
    shortfall14h: number | null;
    shortfallTone: StateTone;
    /** While there is no 14-day shortfall: the nights there are of the nights it needs. */
    shortfallWait: string | null;
    sri: number | null;
    /** While there is no regularity index: what it waits for. */
    sriWait: string | null;
  };
  day: {
    steps: number | null;
    usualByNow: number | null;
    goal: number;
    /** Steps still to go to the goal; 0 once it is reached, null without a count. */
    toGoal: number | null;
    /** Minutes of the day counted so far: up to the last reading of a day that is still running. */
    upTo: number;
    /**
     * The clock time the day is counted to ("09:13"), when the readings are half an hour or more
     * behind the clock; null for a day that is up to date and for a past day.
     */
    to: string | null;
    budget: Budget | null;
    brisk: number | null;
    longestStill: number | null;
  };
  weight: {
    trend: number | null;
    latest: number | null;
    latestDate: IsoDate | null;
    kgPerWeek: number | null;
    pctPerWeek: number | null;
    /** While there is no rate: the weigh-ins there are against the ones it needs, "7 of 14 weigh-ins". */
    weighIns: string | null;
    /** The rate in one line, in the words of the Body page: "-0.62 kg a week, inside target". */
    rate: string;
    goal: string | null;
  };
}

/** From this many minutes between the last reading and the clock, a page names the time the day is counted to. */
export const STALE_DAY_MIN = 30;

/** A rest that is in the plan, as the action line names it. */
/** Up to this age a heart signal outside its range can be the menstrual cycle. */
const CYCLE_AGE_MAX = 55;

const PLANNED_REST = "Planned rest day.";

/**
 * The action for each verdict on each kind of day, as the day itself says it. A rest that the
 * signals ask for reads "Rest today."; a rest that is only in the plan reads as planned.
 */
const ACTION: Record<Verdict, Record<SessionKind, string>> = {
  go: {
    gym: "Gym as planned.",
    run: "Run as planned.",
    "optional-run": "Easy run if you want one.",
    rest: PLANNED_REST,
  },
  steady: {
    gym: "Gym, with the hard sets kept controlled.",
    run: "Run at an easy pace.",
    "optional-run": "Easy run or none.",
    rest: PLANNED_REST,
  },
  easy: {
    gym: "Keep the gym session short and light.",
    run: "Walk, or jog very easy.",
    "optional-run": "Skip the run.",
    rest: PLANNED_REST,
  },
  rest: {
    gym: "Rest today.",
    run: "Rest today.",
    "optional-run": "Rest today.",
    rest: "Rest today, as planned.",
  },
};

/**
 * The same for a day that is over: what the day was for. It gives no order and never says
 * "today", because the reader can no longer act on it.
 */
const ACTION_PAST: Record<Verdict, Record<SessionKind, string>> = {
  go: {
    gym: "A day for the gym as planned.",
    run: "A day for the run as planned.",
    "optional-run": "A day for an easy run, if wanted.",
    rest: PLANNED_REST,
  },
  steady: {
    gym: "A day for the gym, with the hard sets kept controlled.",
    run: "A day for a run at an easy pace.",
    "optional-run": "A day for an easy run or none.",
    rest: PLANNED_REST,
  },
  easy: {
    gym: "A day for a short, light gym session.",
    run: "A day for a walk or a very easy jog.",
    "optional-run": "A day without the run.",
    rest: PLANNED_REST,
  },
  rest: {
    gym: "Rest day.",
    run: "Rest day.",
    "optional-run": "Rest day.",
    rest: "Rest day, as planned.",
  },
};

/** The plan for the day alone, for a day whose score gives no verdict. */
const PLAN_ONLY: Record<SessionKind, string> = {
  gym: "Planned gym session.",
  run: "Planned run.",
  "optional-run": "Planned optional run.",
  rest: PLANNED_REST,
};

/** The action line of a day: the verdict on the day's plan, in the words of today or of a past day. */
export function actionFor(verdict: Verdict | null, kind: SessionKind, isToday: boolean): string {
  if (!verdict) return PLAN_ONLY[kind];
  return (isToday ? ACTION : ACTION_PAST)[verdict][kind];
}

const PLAN_TEXT: Record<SessionKind, string> = {
  gym: "Gym session",
  run: "Run",
  "optional-run": "Optional easy run",
  rest: "Rest day",
};

export interface Scored {
  h: Headroom;
  hrv: ReturnType<typeof hrvState>;
  rhr: ReturnType<typeof rhrState>;
  br: ReturnType<typeof breathingState>;
  alert: boolean;
  asleepMin: number | null;
  short14: number | null;
}

/** The score for one date, with the signal states it was made from. */
export function scoreFor(a: Analysis, date: IsoDate): Scored {
  const need = a.ds.profile.sleepNeedH;
  const n = a.nights.get(date) ?? null;
  const hrv = hrvState(a.hrv, date);
  const rhr = rhrState(a.shr, date);
  const br = breathingState(a.breathing, date);
  const alert = strainAlert(a.shr, date);
  const short14 = shortfall(a.nights, date, need);
  const asleepMin = n ? n.asleepMin + n.napMin : null;
  const h = headroom({
    hrv,
    rhr,
    asleepMin,
    needMin: need * 60,
    shortfall14h: short14,
    breathing: br,
    alert,
    rhrNights: rhrNights(a.shr, date),
  });
  return { h, hrv, rhr, br, alert, asleepMin, short14 };
}

const PART_NAME = { hrv: "HRV", rhr: "Sleeping heart rate", sleep: "Sleep" } as const;
/** The same names inside a sentence. */
const IN_TEXT = { hrv: "HRV", rhr: "sleeping heart rate", sleep: "sleep" } as const;
/** The heart signals that count, as the subject of a sentence. */
const heartIn = (h: Headroom): string => {
  const heart = h.parts.filter((p) => p.key !== "sleep");
  return heart.length === 2 ? "Heart signals are" : `${PART_NAME[(heart[0] as Part).key]} is`;
};

const lowerFirst = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

/**
 * A wait as it stands beside the name of what waits: "5 of 14 nights" for a range, the wait in
 * full where it is for something else, and "Range still forming" where there is no count.
 */
function countOf(w: NightWait | null): string {
  if (!w) return RANGE_FORMING;
  return w.what === "Range" ? waitText(w.have, w.need, "nights") : waitWords(w);
}

/** The day's own arithmetic, one line per part, for the "How the score is made" note. */
function calcLines(x: Scored, needH: number, waits: TodayView["waits"]): string[] {
  const out: string[] = [];
  for (const p of x.h.parts) {
    let why = "";
    if (p.key === "rhr" && x.rhr?.delta != null)
      why =
        Math.abs(x.rhr.delta) < 0.05
          ? "at your normal"
          : `${Math.abs(x.rhr.delta).toFixed(1)} bpm ${x.rhr.delta > 0 ? "above" : "below"} your normal`;
    else if (p.key === "hrv" && x.hrv?.roll7 != null)
      why = `7-night mean ${x.hrv.roll7.toFixed(0)} ms${x.hrv.band ? `, range ${x.hrv.band[0].toFixed(0)}-${x.hrv.band[1].toFixed(0)} ms` : ""}`;
    else if (p.key === "sleep" && x.asleepMin !== null) {
      why = `${Math.round(p.base ?? p.score)} for ${hm(x.asleepMin)} of ${targetHours(needH)}`;
      if (p.penalty && x.short14 !== null)
        why += `, minus ${Math.round(p.penalty)} for ${hoursText(x.short14)} short over 14 days`;
    }
    out.push(`${PART_NAME[p.key]}: ${Math.round(p.score)} of 100 (${why}), weight ${p.weight}.`);
  }
  // A part that does not count yet: its name, then what it waits for.
  for (const f of x.h.forming) out.push(`${PART_NAME[f.key]}: ${lowerFirst(waits[f.key] as string)}.`);
  if (x.h.score !== null) {
    const w = x.h.parts.reduce((s, p) => s + p.weight, 0);
    const raw = x.h.parts.reduce((s, p) => s + p.score * p.weight, 0) / w;
    const extra = [
      x.br?.flag ? "minus 10 for breathing rate above its range" : "",
      x.alert ? "capped at 35 by the strain alert" : "",
    ].filter(Boolean);
    out.push(
      `Weighted mean of the parts counted: ${Math.round(raw)}${extra.length ? `, ${extra.join(", ")}` : ""}. Score ${x.h.score}.`,
    );
  }
  return out;
}

export interface Since {
  /** Today's score minus yesterday's. */
  delta: number;
  yesterday: number;
  /** What moved it, when that is not already the day's stated reason; or what changed in the inputs. */
  note: string | null;
}

/**
 * The score against the day before; null when there is nothing to compare, or when one of the two
 * scores is provisional. `reason` is the signal the page already names as the day's reason, so it
 * is not repeated in the note.
 */
function sinceYesterday(now: Scored, before: Scored, reason: Part["key"] | null): Since | null {
  if (now.h.score === null || before.h.score === null) return null;
  // A provisional score moves with every night, so its change is not reported.
  if (now.h.provisional || before.h.provisional) return null;
  const base = { delta: now.h.score - before.h.score, yesterday: before.h.score };
  const keys = (x: Scored) => x.h.parts.map((p) => p.key).join();
  const joined = now.h.parts.find((p) => !before.h.parts.some((q) => q.key === p.key));
  if (joined) return { ...base, note: `${PART_NAME[joined.key]} joined the score today.` };
  if (keys(now) !== keys(before)) return { ...base, note: "Yesterday's score used different signals." };
  // The part whose weighted points changed most.
  const mover = now.h.parts
    .map((p) => {
      const q = before.h.parts.find((y) => y.key === p.key) as Part;
      return { key: p.key, d: (p.score - q.score) * p.weight };
    })
    .sort((x, y) => Math.abs(y.d) - Math.abs(x.d))[0];
  let note: string | null = null;
  if (mover && Math.abs(mover.d) >= 100 && mover.key !== reason) {
    if (mover.key === "rhr" && now.rhr && before.rhr) {
      const x = now.rhr.tonight - before.rhr.tonight;
      if (Math.abs(x) >= 0.5)
        note = `Sleeping heart rate ${x > 0 ? "rose" : "fell"} ${Math.abs(x).toFixed(0)} bpm.`;
    } else if (mover.key === "sleep" && now.asleepMin !== null && before.asleepMin !== null) {
      const x = now.asleepMin - before.asleepMin;
      if (Math.abs(x) >= 10) note = `You slept ${hm(Math.abs(x))} ${x > 0 ? "longer" : "less"}.`;
    } else if (mover.key === "hrv" && now.hrv?.roll7 != null && before.hrv?.roll7 != null) {
      const x = now.hrv.roll7 - before.hrv.roll7;
      if (Math.abs(x) >= 1) note = `HRV mean ${x > 0 ? "rose" : "fell"} ${Math.abs(x).toFixed(0)} ms.`;
    }
  }
  return { ...base, note };
}

/** The one state of each signal of a day, from the same rows and numbers the pages show. */
export function dayStates(
  night: { rows: ObsRow[]; date: IsoDate; asleepMin: number | null; needH: number },
  day: { steps: number | null; goal: number; live: boolean },
  whose: Whose = "your",
): DayStates {
  const row = (key: string) => night.rows.find((r) => r.key === key);
  return {
    shr: nightSignal(row("shr"), night.date, whose),
    hrv: nightSignal(row("hrv"), night.date, whose),
    sleep: sleepSignal(night.asleepMin, night.needH),
    steps: stepsSignal(day.steps, day.goal, day.live),
  };
}

/**
 * The day of an analysis. `who` is the person's name on a page of several people: the reason then
 * names the person, where the person's own pages say "you".
 */
export function todayView(a: Analysis, who?: string): TodayView {
  const { ds } = a;
  const date = ds.date;
  const isToday = date === a.today;
  const needH = ds.profile.sleepNeedH;
  const needMin = needH * 60;
  const need = targetHours(needH);
  const n = a.nights.get(date) ?? null;
  const now = scoreFor(a, date);
  const { h, hrv, rhr, br, alert, short14 } = now;

  const dates = lastDates(date, 14);
  const rows = [
    sleepingHrRow(a, dates),
    hrvRow(a, dates),
    sleepRow(a, dates),
    breathingRow(a, dates),
    tempRow(a, dates),
  ];
  const dm = a.minutes.get(date);
  const mv = a.move.get(date);
  const stepsNow = a.steps.get(date) ?? (mv && mv.steps > 0 ? mv.steps : null);
  const states = dayStates(
    { rows, date, asleepMin: now.asleepMin, needH },
    { steps: stepsNow, goal: ds.profile.stepGoal, live: isToday },
  );

  const shr = shrWait(a, date);
  const hv = hrvWait(a, date);
  // Only the two heart parts can wait. A part whose night left no reading says so, in the words
  // of that signal's own state.
  const waits: TodayView["waits"] = {};
  for (const f of h.forming)
    waits[f.key] = f.key === "hrv" ? countOf(hv) : rhr ? countOf(shr) : states.shr.text;

  const reasons: string[] = [];
  if (alert)
    reasons.push("Sleeping heart rate has been 4 bpm or more above your normal for two nights running.");
  if (rhr?.delta !== null && rhr?.delta !== undefined) {
    const d = rhr.delta;
    reasons.push(
      Math.abs(d) < 1
        ? `Sleeping heart rate ${rhr.tonight.toFixed(0)} bpm, at your normal.`
        : `Sleeping heart rate ${rhr.tonight.toFixed(0)} bpm, ${Math.abs(d).toFixed(1)} ${d > 0 ? "above" : "below"} your normal.`,
    );
  } else if (rhr)
    // A reading without a range: the range has not got its nights, so it has a wait.
    reasons.push(`Sleeping heart rate ${rhr.tonight.toFixed(0)} bpm. ${waitWords(shr as NightWait)}.`);
  if (hrv?.z != null && hrv.roll7 !== null && hrv.band) {
    const out = hrvOut(hrv);
    const where = out === "low" ? "below" : out === "high" ? "above" : "inside";
    reasons.push(
      `HRV 7-night mean ${hrv.roll7.toFixed(0)} ms, ${where} your range (${hrv.band[0].toFixed(0)}-${hrv.band[1].toFixed(0)} ms).`,
    );
  } else reasons.push(`HRV: ${lowerFirst(countOf(hv))}.`);
  if (n) reasons.push(`${hm(n.asleepMin + n.napMin)} asleep against a need of ${need}.`);
  if (br?.flag) reasons.push(`Breathing rate ${br.tonight.toFixed(1)} /min, above its range.`);

  const kind = ds.profile.weekly[weekday(date)] ?? "rest";
  const action = actionFor(h.verdict, kind, isToday);
  // The reason is a signal that is outside its range when there is one, because that is what holds
  // the verdict back. Otherwise it is the part that costs the most, once it costs enough to say.
  const byScore = [...h.parts].sort((x, y) => x.score - y.score);
  const flagged = byScore.find((p) => h.flags.some((f) => f.startsWith(`${p.key}-`)));
  const low = byScore.find((p) => p.score < 90);
  const worst = flagged ?? (br?.flag ? undefined : low);
  // The reader on their own pages; the person by name on a page of several people.
  const voice = who
    ? { slept: `${who} slept`, need: "needed", whose: `${who}'s` }
    : { slept: "You slept", need: "you need", whose: "your" };
  // Only the signals that count are spoken of: a night can leave one or two of the three.
  const counted = h.parts.map((p, i) => (i ? IN_TEXT[p.key] : PART_NAME[p.key]));
  let why =
    counted.length === 3
      ? `Every signal is inside ${voice.whose} normal range.`
      : counted.length === 2
        ? `${counted.join(" and ")} are inside ${voice.whose} normal range.`
        : `${counted[0]} is inside ${voice.whose} normal range. No other signal counts for this night.`;
  // The signal the reason names, when it names one.
  let reason: Part["key"] | null = null;
  if (h.score === null && n === null) {
    // The score is made from the night. With no night there is nothing to count, however much
    // history there is.
    why = isToday ? "Last night is not in yet." : "No night was recorded for this day.";
  } else if (h.score === null) {
    // The night is in and no heart signal can be judged. A sleeping heart rate range that has its
    // nights would have judged a reading, so the reading is what is missing. Otherwise the score
    // comes with the first range that gets its nights.
    why = shr
      ? `Score: ${countOf(hv && nightsToGo(hv) < nightsToGo(shr) ? hv : shr)}.`
      : "No sleeping heart rate was recorded for this night.";
  } else if (h.provisional) {
    // The range exists and the night is judged against it: only the score is held back.
    why = `Score is provisional: heart rate range has ${waitText(h.provisional.nights, PROVISIONAL_NIGHTS, "nights")}.`;
  } else if (alert && rhr?.delta != null)
    why = `Sleeping heart rate is ${rhr.delta.toFixed(1)} bpm above normal, 4 bpm or more for ${strainRun(a.shr, date)} nights running.`;
  else if (worst) {
    reason = worst.key;
    if (worst.key === "rhr" && rhr?.delta != null)
      why = `Sleeping heart rate is ${rhr.delta.toFixed(1)} bpm above ${voice.whose} normal.`;
    else if (worst.key === "hrv" && hrv?.band)
      why = `HRV is ${(hrv.z ?? 0) < 0 ? "below" : "above"} ${voice.whose} range.`;
    else if (worst.key === "sleep" && n)
      why = `${h.verdict === "go" ? `${heartIn(h)} in range. ` : ""}${voice.slept} ${hm(n.asleepMin + n.napMin)} of the ${need} ${voice.need}.`;
  } else if (br?.flag) why = `Breathing rate is above ${voice.whose} range.`;
  // Resting heart rate runs about 3 bpm higher, and HRV lower, in the second half of a cycle
  // (Heneghan 2026). That alone can cross both lines, so her own page says so.
  const heartOut =
    alert ||
    (reason === "rhr" && (rhr?.delta ?? 0) >= RHR_HIGH_BPM) ||
    (reason === "hrv" && (hrv?.z ?? 0) < 0);
  if (!who && heartOut && ds.profile.sex === "female" && a.age < CYCLE_AGE_MAX)
    why += " The second half of a menstrual cycle can do this too.";
  const shortNight = n !== null && isShortNight(n.asleepMin + n.napMin, needMin);
  const shortOver14 = short14 !== null && short14 > SHORTFALL_OUT_H;
  const plan = sleepPlan(ds.profile);
  // A bedtime for tonight is advice for the day itself; a day that is over has none.
  const tonight = isToday && (shortNight || shortOver14) ? plan.text : null;
  const since = sinceYesterday(now, scoreFor(a, addDays(date, -1)), reason);
  const calc = calcLines(now, needH, waits);
  if (since) calc.push(`Yesterday ${since.yesterday}.${since.note ? ` ${since.note}` : ""}`);

  const upTo = isToday ? a.liveMinute : 1440;
  const behind = isToday ? Math.floor(localMinute(ds.now, a.offOf(ds.now))) - upTo : 0;
  let usualByNow: number | null = null;
  if (dm) {
    const usual = usualByHour(a.minutes, date, ds.profile.workdays);
    const hIdx = Math.max(0, Math.floor(upTo / 60) - 1);
    usualByNow = usual ? (usual[hIdx] as number) : null;
  }
  const rate = weightRate(a.weight, date);
  const wDates = [...a.weight.keys()].filter((d) => d <= date).sort();
  const lastW = wDates[wDates.length - 1] ?? null;
  const goal = ds.profile.goal;
  const reg = regularity(ds.sleeps, date);

  return {
    date,
    isToday,
    headroom: h,
    signals: { counted: h.parts.length, of: 3 },
    calc,
    since,
    action,
    why,
    tonight,
    states,
    waits,
    reasons,
    plan: { kind, text: PLAN_TEXT[kind], bedtime: plan.bedtime },
    chart: { dates, rows },
    lastNight: n
      ? {
          bed: clock(n.bedMin + 720),
          wake: clock(n.wakeMin),
          asleep: hm(n.asleepMin + n.napMin),
          asleepMin: n.asleepMin + n.napMin,
          inBed: hm(n.inBedMin),
          efficiency: n.efficiency,
          napMin: n.napMin,
        }
      : null,
    sleep: {
      needH,
      need,
      shortfall14h: short14,
      shortfallTone: limitTone(shortOver14),
      shortfallWait: short14 === null ? fortnightWait(a, date) : null,
      sri: reg.index,
      sriWait: reg.index === null ? regularityWait(reg) : null,
    },
    day: {
      steps: stepsNow,
      usualByNow,
      goal: ds.profile.stepGoal,
      toGoal: stepsNow === null ? null : Math.max(0, ds.profile.stepGoal - stepsNow),
      upTo,
      to: upTo > 0 && behind >= STALE_DAY_MIN ? clock(upTo) : null,
      budget: dm ? budget(dm, upTo) : null,
      brisk: mv?.brisk ?? null,
      longestStill: mv?.longestStill ?? null,
    },
    weight: {
      trend: lastW ? (a.weightTrend.get(lastW) ?? null) : null,
      latest: lastW ? (a.weight.get(lastW) ?? null) : null,
      latestDate: lastW,
      kgPerWeek: rate?.kgPerWeek ?? null,
      pctPerWeek: rate?.pctPerWeek ?? null,
      weighIns: rate ? null : weighInsText(weighInsIn(a.weight, date)),
      rate: rateLine(weightPace(a)),
      goal: goal ? goalText(goal.weightLowKg, goal.weightHighKg) : null,
    },
  };
}
