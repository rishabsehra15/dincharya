/**
 * One full view for each page, of invented people. A test changes the part it is about. The types
 * are the engine's own, so a view that gains or loses a field is seen here first.
 */

import type {
  BodyView,
  Chart,
  DayTrace,
  HeartView,
  Home,
  HomeTile,
  MoveView,
  ObsRow,
  PatternsView,
  Profile,
  QuestionResult,
  RecordView,
  SessionRow,
  Signal,
  SleepView,
  TogetherView,
  TrainingView,
  WeekPlan,
  WeekRow,
  WeekView,
} from "@dincharya/engine";
import { DATE } from "./testing.ts";

export const DATES = ["2026-11-30", "2026-12-01", DATE];

export const signal = (
  state: Signal["state"],
  tone: Signal["tone"],
  value: string | null,
  text: string,
): Signal => ({ state, tone, value, text, line: value === null ? text : `${value}, ${text.toLowerCase()}` });

export const shrRow: ObsRow = {
  key: "shr",
  label: "Sleeping heart rate",
  unit: "bpm",
  digits: 0,
  method: "sleepingHr",
  value: "57 bpm",
  band: "Range 54-60 bpm, 25 nights",
  forming: 0,
  concern: 1,
  points: DATES.map((date) => ({ date, v: 57, line: null, band: [54, 60], out: null })),
};

/** A chart of one line. */
export const chart = (id: string, title: string, over: Partial<Chart> = {}): Chart => ({
  id,
  title,
  unit: "",
  digits: 1,
  series: [
    {
      name: title,
      kind: "line",
      tone: "s1",
      data: [
        ["2026-11-30", 2],
        ["2026-12-01", 3],
        [DATE, 4],
      ],
    },
  ],
  ...over,
});

export const sleepView = (over: Partial<SleepView> = {}): SleepView => ({
  date: DATE,
  live: true,
  needH: 8,
  need: "8 h",
  lead: "6 h 18 a night over 28 days, 1 h 42 under your need. Usual bedtime 01:14, 1 h 44 after the 23:30 target.",
  lastNight: {
    date: DATE,
    late: false,
    state: signal("out", "out", "6 h 02", "1 h 58 under need"),
    bed: "01:50",
    wake: "08:04",
    awakeMin: 12,
    napMin: 0,
    night: {
      date: DATE,
      start: 470,
      end: 844,
      asleepMin: 362,
      awake: [[600, 612]],
      naps: [],
      free: false,
    },
  },
  target: { bed: 330, wake: 810, bedText: "23:30", wakeText: "07:30" },
  ribbon: [
    { date: "2026-12-01", start: 340, end: 800, asleepMin: 445, awake: [], naps: [[1260, 1285]], free: true },
    { date: DATE, start: 470, end: 844, asleepMin: 362, awake: [[600, 612]], naps: [], free: false },
  ],
  summary: {
    asleep7: 6.7,
    asleep7Wait: null,
    asleep7Tone: "ink",
    asleep28: 6.3,
    shortfall14h: 20.8,
    shortfallTone: "out",
    shortfallWait: null,
    sri: 78,
    sriWait: null,
    bedMean: "01:14",
    wakeMean: "07:59",
    timingWait: null,
    bedSd: 53,
    wakeSd: 59,
    socialJetlagMin: 43,
    bedVsTarget: 104.4,
    efficiency28: 0.95,
    nights: 25,
  },
  byWeekday: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    asleepH: day === 6 ? null : 6.5,
    bed: day === 6 ? null : "00:40",
    n: day === 6 ? 0 : 11,
  })),
  charts: [chart("asleep", "Time asleep", { unit: "h", fmt: "hm" })],
  ...over,
});

export const heartView = (over: Partial<HeartView> = {}): HeartView => ({
  date: DATE,
  trackerName: "Test Band",
  lead: "Sleeping heart rate 57 bpm over 28 nights, level with the month before.",
  states: {
    shr: signal("in", "ink", "57 bpm", "In your range"),
    hrv: signal("in", "ink", "44 ms", "In your range"),
  },
  resting: {
    tonight: 57,
    median28: 57,
    median28Wait: null,
    median90: 58,
    median90Wait: null,
    change: null,
    tracker: null,
    trackerBy: null,
    runAbove: 0,
  },
  hrv: { roll7: 44.2, band: [40, 50], nights: 28, forming: 0 },
  fitness: {
    vo2: null,
    band: null,
    bucket: null,
    among: "your age and sex",
    ref: null,
    estimated: false,
    mets: null,
    asOf: null,
    latest: null,
  },
  limits: null,
  thresholds: [],
  thresholdSpan: 5,
  chart: { dates: DATES, rows: [shrRow] },
  charts: [],
  ...over,
});

/** The hours of a day: "by 1:00" to "by 24:00". */
export const HOURS = Array.from({ length: 24 }, (_, h) => h + 1);

export const moveView = (over: Partial<MoveView> = {}): MoveView => ({
  date: DATE,
  live: true,
  steps: {
    today: 4284,
    usualByNow: 4000,
    byHour: 14,
    toGoal: 5716,
    state: signal("in", "ink", "4,284", "5,716 to goal"),
    median28: 8000,
    usualWait: null,
    median90: null,
    goal: 10_000,
    plateau: [7000, 9000],
  },
  // A day counted up to 14:00, and a usual day of 500 steps an hour from 07:00.
  shape: {
    hours: HOURS,
    today: HOURS.map((h) => (h <= 14 ? Math.max(0, h - 7) * 612 : null)),
    usual: HOURS.map((h) => Math.max(0, h - 6) * 500),
  },
  grid: [
    {
      date: DATE,
      hours: HOURS.map((h) => (h === 9 ? 1200 : h === 10 ? 1 : 0)),
      asleep: HOURS.map((h) => h <= 7),
    },
  ],
  gridMax: 1200,
  still: { hours: 9.2, longest: 60, bouts30: 4, median28h: null, wait: null },
  cadence: { brisk: 12, vigorous: 0, peak30: null, fineDays: 3 },
  week: { activityMin: 139, moderate: 107, vigorous: 16, target: [150, 300], tone: "ink", shared: null },
  comparableDays: 0,
  compareMinDays: 7,
  trackerName: "Test Band",
  charts: [],
  ...over,
});

/** A week whose Tuesday gym session was missed: three walks were done that day. */
export const plan: WeekPlan = {
  week: "2026-11-30",
  planned: { gym: 3, run: 1, optionalRun: 0 },
  done: { gym: 1, run: 0, other: 0 },
  missed: { gym: 1, run: 0 },
  days: [
    { date: "2026-11-30", planned: "gym", done: ["strength"], status: "done", word: "Done", extra: [] },
    {
      date: "2026-12-01",
      planned: "gym",
      done: ["walk", "walk", "walk"],
      status: "missed",
      word: "Missed",
      extra: [{ cls: "walk", n: 3 }],
    },
    { date: DATE, planned: "run", done: [], status: "due", word: "Due today", extra: [] },
    { date: "2026-12-03", planned: "gym", done: [], status: "planned", word: "Planned", extra: [] },
    {
      date: "2026-12-04",
      planned: "rest",
      done: ["run"],
      status: "rest",
      word: "Rest",
      extra: [{ cls: "run", n: 1 }],
    },
  ],
};

export const session = (id: string, over: Partial<SessionRow> = {}): SessionRow => ({
  id,
  date: "2026-12-01",
  startMin: 600,
  minutes: 30,
  type: "RUNNING",
  label: "run",
  cls: "run",
  distanceKm: 5,
  meanHr: 150,
  peakHr: 170,
  load: 40,
  zones: [0, 10, 10, 5, 0],
  efficiency: null,
  source: "Test Band",
  vigorousMin: 25,
  trackerMeanHr: 150,
  trackerVigorousMin: 25,
  hrGap: null,
  vigorousGap: null,
  belowZones: false,
  ...over,
});

export const walk = (id: string, over: Partial<SessionRow> = {}) =>
  session(id, { cls: "walk", belowZones: true, zones: [0, 0, 0, 0, 0], ...over });

export const weekRow = (week: string, over: Partial<WeekRow> = {}): WeekRow => ({
  week,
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
  ...over,
});

export const trainingView = (over: Partial<TrainingView> = {}): TrainingView => ({
  date: DATE,
  lead: "Behind plan: 1 missed, 2 still to do this week.",
  plan,
  planMet: {
    met: 1,
    weeks: 11,
    line: "Plan met in 1 of the last 11 weeks.",
    note: "Each past week is held against your plan as it is now: 3 gym sessions and 1 run a week.",
  },
  load: {
    fitness: 6.7,
    fatigue: 15.5,
    form: -8,
    monotony: null,
    fitnessText: "Up from 5 over four weeks",
    fatigueText: "Above fitness: a harder week than your usual",
  },
  zones: null,
  distribution: null,
  weeks: [weekRow("2026-11-23", { gymDone: 3, runDone: 1 }), weekRow("2026-11-30", { gymDone: 1 })],
  sessions: [session("run")],
  compare: {
    hr: { pairs: 2, agree: 1, within: 1, unit: "bpm", ready: true, span: 5 },
    vigorous: { pairs: 2, agree: 2, within: 1, unit: "min", ready: true, span: 5 },
    line: null,
  },
  sharedSpan: 10,
  comparableDays: 0,
  compareMin: { days: 7, sessions: 5 },
  trackerName: "Test Band",
  charts: [],
  ...over,
});

const scan = (date: string): BodyView["scans"][number] => ({
  id: `scan-${date}`,
  date,
  device: "InBody 380",
  weightKg: 81.6,
  fatPct: 22.9,
  fatKg: 18.7,
  leanKg: 62.9,
  muscleKg: 36.2,
  visceral: 6,
  bmrKcal: null,
  ecwRatio: null,
  phaseAngle: null,
});

/** The weight of a person 7 weigh-ins into a cut: a provisional rate, and a goal 9.1 kg away. */
const weight: BodyView["weight"] = {
  trend: 81.13,
  latest: 80.25,
  latestDate: "2026-12-01",
  weighIns28: 7,
  rate: null,
  rateText: null,
  full: null,
  provisional: {
    rate: {
      kgPerWeek: -0.5,
      lo: -0.81,
      hi: -0.19,
      pctPerWeek: -0.62,
      fitted: 80.4,
      n: 7,
      residualSd: 0.3,
      windowDays: 28,
      spanDays: 16,
    },
    value: "-0.50 kg a week",
    interval: "Between -0.81 and -0.19",
  },
  goal: {
    low: 71,
    high: 72,
    label: "",
    text: "71-72 kg",
    way: { edge: 72, kg: 9.1, text: "9.1 kg to go", tone: "ink" },
  },
  aim: "lose",
  target: { minKg: 0.41, maxKg: 0.81, text: "Target 0.41 to 0.81 kg a week" },
  pace: null,
  verdict: { where: "on target", text: "inside target", tone: "mute" },
  paceNote: "Between -0.81 and -0.19. Target 0.41 to 0.81 kg a week, inside target.",
  lead: "Losing 0.50 kg a week, inside your target. Provisional: 7 of 14 weigh-ins so far.",
  state: signal("forming", "mute", null, "-0.50 kg a week, provisional"),
  projection: null,
  maintenance: null,
  plannedIntake: 2100,
  chart: { gapDays: 7, minSpanKg: 2 },
};

/** Weigh-ins with 64 days between the first and the second, and the trend that starts again there. */
const weightChart: Chart = {
  id: "weight",
  title: "Weight",
  unit: "kg",
  digits: 1,
  series: [
    {
      name: "Weigh-in",
      kind: "dots",
      tone: "mute",
      data: [
        ["2026-09-12", 81.3],
        ["2026-11-15", 81.5],
        ["2026-11-21", 81.4],
        ["2026-11-26", 81],
        ["2026-12-01", 80.25],
      ],
    },
    {
      name: "Trend",
      kind: "line",
      tone: "ink",
      connect: true,
      data: [
        ["2026-09-12", 81.3],
        ["2026-11-15", 81.5],
        ["2026-11-21", 81.49],
        ["2026-11-26", 81.44],
        ["2026-12-01", 81.13],
      ],
    },
  ],
  refs: [{ label: "Goal 71-72 kg", v: 72 }],
};

const fatChart: Chart = {
  id: "fat",
  title: "Body fat from scans",
  unit: "%",
  digits: 1,
  series: [
    {
      name: "Scan",
      kind: "dots",
      tone: "ink",
      data: [
        ["2026-09-14", 21.5],
        ["2026-11-18", 22.9],
      ],
    },
  ],
};

export const bodyView = (
  over: Partial<Omit<BodyView, "weight">> & { weight?: Partial<BodyView["weight"]> } = {},
): BodyView => ({
  date: DATE,
  bmi: { value: 24.61, band: "overweight", healthy: [18.5, 23] },
  waist: null,
  waistOther: [],
  ffmi: null,
  scans: ["2026-11-18", "2026-09-14", "2026-09-02", "2026-08-19", "2026-08-05"].map(scan),
  scanChange: null,
  measurements: [],
  phases: [],
  charts: [weightChart, fatChart],
  ...over,
  weight: { ...weight, ...over.weight },
});

/** The weight once the full rule is met: a rate that is judged, a goal date and the energy that holds it. */
export const fullRate: Partial<BodyView["weight"]> = {
  weighIns28: 28,
  rate: {
    kgPerWeek: -0.62,
    lo: -0.67,
    hi: -0.57,
    pctPerWeek: -0.9,
    fitted: 78,
    n: 28,
    residualSd: 0.3,
    windowDays: 28,
  },
  rateText: "-0.62 kg a week (between -0.67 and -0.57)",
  full: { value: "-0.62 kg a week", interval: "Between -0.67 and -0.57" },
  provisional: null,
  pace: { where: "on target", sure: true },
  verdict: { where: "on target", text: "inside target", tone: "good" },
  paceNote: "Between -0.67 and -0.57, from 28 weigh-ins. Target 0.35 to 0.71 kg a week, inside target.",
  lead: "Losing 0.62 kg a week, inside your target.",
  state: signal("in", "good", null, "Inside target"),
  projection: { central: "2027-03-14", fast: "2027-03-01", slow: "2027-04-02" },
  maintenance: { kcal: 2630, lo: 2580, hi: 2690 },
};

export const question = (exposure: string, over: Partial<QuestionResult> = {}): QuestionResult => ({
  exposure,
  outcome: "sleep that night",
  status: "none",
  effect: "+16 min (-24 min to 56 min)",
  interval: { diff: 0.27, lo: -0.4, hi: 0.93, span: 2 },
  sure: "No clear difference",
  tone: null,
  nYes: 20,
  nNo: 40,
  ...over,
});

export const patternsView = (
  results: QuestionResult[] = [question("a run"), question("a late bed")],
  over: Partial<PatternsView> = {},
): PatternsView => ({
  date: DATE,
  days: 96,
  minDays: 8,
  findings: [],
  watching: [],
  tested: results.filter((r) => r.status !== "waiting").length,
  results,
  summary: "2 tested, none held up.",
  rest: "2 did not hold up",
  ...over,
});

const ferritin = {
  test: "Ferritin",
  value: 18,
  unit: "ug/L",
  low: 30,
  high: 300,
  panel: "Iron",
  flag: "low",
  position: -0.04,
} as const;
const sodium = {
  test: "Sodium",
  value: 145,
  unit: "mmol/L",
  low: 133,
  high: 146,
  panel: "Salts",
  flag: "near high",
  position: 0.92,
} as const;
const potassium = {
  test: "Potassium",
  value: 4.2,
  unit: "mmol/L",
  low: 3.5,
  high: 5.3,
  panel: "Salts",
  flag: "in range",
  position: 0.39,
} as const;

/** A blood test of three results: one below its range, one near an edge, one in range. */
export const lab: RecordView["labs"][number] = {
  id: "lab-2026-10-03-typed",
  date: "2026-10-03",
  source: "Test clinic",
  comments: { Iron: "Iron stores are low." },
  notTested: ["Vitamin D"],
  questions: ["Is an iron supplement right for me?"],
  panels: [
    { panel: "Iron", comment: "Iron stores are low.", rows: [ferritin] },
    { panel: "Salts", comment: null, rows: [sodium, potassium] },
  ],
  outside: 1,
  near: 1,
  inside: 1,
  unjudged: 0,
  total: 3,
  flagged: [
    { ...ferritin, comment: "Iron stores are low." },
    { ...sodium, comment: null },
  ],
};

export const recordView = (over: Partial<RecordView> = {}): RecordView => ({
  date: DATE,
  labs: [lab],
  scans: [scan("2026-11-18")],
  measurements: [
    { id: "m1", date: "2026-11-28", site: "waist-mid", cm: 88, source: "entered by hand" },
    { id: "m2", date: "2026-10-03", site: "waist-mid", cm: 90.5, source: "entered by hand" },
    { id: "m3", date: "2026-10-03", site: "hip", cm: 99, source: "3D body scan" },
  ],
  coverage: [
    { label: "Sleep", first: "2026-09-01", last: DATE, days: 90 },
    { label: "Blood tests", first: null, last: null, days: 0 },
  ],
  ...over,
});

export const weekView = (over: Partial<WeekView> = {}): WeekView => ({
  date: DATE,
  week: "2026-11-30",
  end: "2026-12-06",
  complete: false,
  isCurrent: true,
  plan,
  weight: { avg: { now: 80.5, before: null }, n: 1, rate: null, count: "1 weigh-in" },
  sleep: {
    avgH: { now: 6.54, before: 6.09 },
    nights: 3,
    bedSd: 53,
    sri: 78,
    count: "3 nights",
    wait: null,
  },
  steps: {
    avg: { now: null, before: null },
    days: 1,
    goalDays: 0,
    count: "1 finished day",
    wait: "1 of 3 finished days so far",
  },
  shr: { now: null, before: null, wait: "2 of 3 nights so far" },
  checks: [],
  ...over,
});

/** A day with one reading, asleep, at midnight. */
export const trace: DayTrace = {
  date: DATE,
  isToday: true,
  bucket: 5,
  upTo: 5,
  hr: [58, ...Array<null>(287).fill(null)],
  usual: Array<null>(288).fill(null),
  above: [],
  steps: Array<number>(288).fill(0),
  states: ["asleep", ...Array<"unknown">(287).fill("unknown")],
  totals: null,
  sessions: [],
  wait: "2 of 7 days so far",
  lead: "Highest 58 bpm at 00:00 asleep, lowest 58 at 00:00 asleep.",
};

export const tile = (key: HomeTile["key"], label: string, over: Partial<HomeTile> = {}): HomeTile => ({
  key,
  label,
  to: `/${key}`,
  value: "1",
  unit: null,
  state: "In your range",
  tone: "ink",
  note: null,
  picture: null,
  ...over,
});

/** The first screen's view: a planned rest day with a provisional score. */
export const homeView = (over: Partial<Home> = {}): Home => ({
  date: DATE,
  isToday: true,
  score: {
    value: 87,
    verdict: null,
    provisional: { nights: 9, needed: 5 },
    action: "Planned rest day.",
    why: "Score is provisional: heart rate range has 9 of 14 nights so far.",
    meta: "1 of 2 signals",
    calc: ["Sleeping heart rate 57 bpm in a range of 54-60: 100.", "Score 87."],
    parts: [
      { key: "hrv", label: "HRV", score: null, low: false, wait: "5 of 14 nights so far" },
      { key: "rhr", label: "Sleeping HR", score: 100, low: false, wait: null },
      { key: "sleep", label: "Sleep", score: 41, low: true, wait: null },
    ],
  },
  outside: null,
  tiles: [tile("sleep", "Sleep", { value: "7 h 30", state: "of 8 h" })],
  nights: { dates: DATES, rows: [] },
  together: null,
  day: null,
  ...over,
});

const person = (
  id: string,
  name: string,
  tone: "p1" | "p2",
  today: Partial<TogetherView["people"][number]["today"]>,
  tiles: HomeTile[],
): TogetherView["people"][number] => ({
  id,
  name,
  tone,
  today: { score: null, verdict: null, provisional: null, action: "Planned rest day.", why: "", ...today },
  tiles,
  trace,
});

export const togetherView = (over: Partial<TogetherView> = {}): TogetherView => ({
  date: DATE,
  isToday: true,
  lead: "Maya short of sleep last night. In bed together for most of it.",
  people: [
    person("me", "Alex", "p1", { score: 35, verdict: "rest", action: "Rest today.", why: "Alex's reason." }, [
      tile("sleep", "Sleep", { value: "7 h 30", state: "of 8 h" }),
      tile("shr", "Sleeping HR", {
        to: "/heart",
        value: "63",
        unit: "bpm",
        tone: "out",
        state: "Above own range",
      }),
    ]),
    person(
      "maya",
      "Maya",
      "p2",
      { score: 87, provisional: { nights: 9, needed: 5 }, why: "Maya's reason." },
      [
        tile("sleep", "Sleep", { value: "6 h 27", tone: "out", state: "1 h 33 under need" }),
        tile("shr", "Sleeping HR", { to: "/heart", value: null, tone: "mute", state: "No night recorded" }),
      ],
    ),
  ],
  nights: [
    { date: "2026-12-01", spans: [{ start: 330, end: 800, asleepMin: 450 }, null], overlapMin: null },
    {
      date: DATE,
      spans: [
        { start: 330, end: 800, asleepMin: 450 },
        { start: 360, end: 730, asleepMin: 387 },
      ],
      overlapMin: 370,
    },
  ],
  charts: [],
  ...over,
});

export const profile = (over: Partial<Profile> = {}): Profile => ({
  name: "Alex",
  sex: "male",
  birthDate: "1990-01-01",
  heightCm: 170,
  timeZone: "Europe/London",
  bmiBands: "standard",
  sleepNeedH: 8,
  bedtime: "23:30",
  wakeTime: "07:30",
  stepGoal: 10_000,
  workdays: [0, 1, 2, 3, 4],
  weekly: { 0: "rest", 1: "gym", 2: "rest", 3: "gym", 4: "rest", 5: "gym", 6: "run" },
  goal: { weightLowKg: 71, weightHighKg: 72, label: "Goal" },
  lossRatePct: { min: 0.5, max: 1 },
  plannedIntakeKcal: 2100,
  phases: [],
  hrMaxOverride: null,
  email: "",
  ...over,
});
