import type { Epoch, IsoDate } from "./time.ts";

/** A point reading: heart rate, HRV sample, weight in kg, body fat in percent. */
export interface Sample {
  t: Epoch;
  /** UTC offset in seconds at that moment. */
  off: number;
  v: number;
}

/** A value over an interval: steps, metres, kcal. */
export interface Span {
  start: Epoch;
  end: Epoch;
  off: number;
  v: number;
}

/** Per-minute heart rate built from the raw samples of that minute. */
export interface MinuteHr {
  t: Epoch;
  off: number;
  /** Median of the minute's samples. */
  bpm: number;
  n: number;
}

/**
 * Per-minute heart rate of a long history, as columns: the same index in each array is one
 * minute, and the minutes are in time order. A year of minutes held as one object each takes
 * several times the memory, and an analysis keeps its whole data set. Offsets and counts are
 * whole numbers.
 */
export interface HrMinutes {
  readonly length: number;
  readonly t: Float64Array;
  readonly off: Int32Array;
  /** Median of the minute's samples. */
  readonly bpm: Float64Array;
  readonly n: Int32Array;
}

/** Minutes, in time order, as columns. */
export function hrMinutes(rows: readonly MinuteHr[]): HrMinutes {
  const out = {
    length: rows.length,
    t: new Float64Array(rows.length),
    off: new Int32Array(rows.length),
    bpm: new Float64Array(rows.length),
    n: new Int32Array(rows.length),
  };
  rows.forEach((r, i) => {
    out.t[i] = r.t;
    out.off[i] = r.off;
    out.bpm[i] = r.bpm;
    out.n[i] = r.n;
  });
  return out;
}

export type StageType = "AWAKE" | "LIGHT" | "DEEP" | "REM" | "ASLEEP" | "RESTLESS" | "OTHER";

export interface Stage {
  start: Epoch;
  end: Epoch;
  type: StageType;
}

export interface Sleep {
  id: string;
  start: Epoch;
  end: Epoch;
  startOff: number;
  endOff: number;
  /** Minutes asleep as the source reports it; null when it reports none. */
  asleepMin: number | null;
  nap: boolean;
  main: boolean;
  stages: Stage[];
}

export interface Workout {
  id: string;
  start: Epoch;
  end: Epoch;
  off: number;
  /** API exercise type, for example RUNNING or STRENGTH_TRAINING. */
  type: string;
  label: string;
  distanceM: number | null;
  activeSec: number | null;
  /** Device or app name, when known. */
  source: string;
  /** The tracker's own summary of the workout, for comparison with the portal's numbers. */
  tracker?: TrackerWorkout;
}

export interface TrackerWorkout {
  meanHr: number | null;
  /** Minutes the tracker put in its moderate, vigorous and peak zones; null when it gave no zones. */
  moderateMin: number | null;
  vigorousMin: number | null;
  peakMin: number | null;
  kcal: number | null;
}

/** The tracker's own heart-rate zones on a day: the lowest bpm of each. */
export interface TrackerZones {
  date: IsoDate;
  moderate: number | null;
  vigorous: number | null;
  peak: number | null;
}

/** One value per local date from a daily data type. */
export interface Daily {
  date: IsoDate;
  v: number;
  /** Platform that produced it, for example FITBIT or HEALTH_KIT. */
  src: string;
  /** Extra fields: baseline temperature, estimated flag, calculation method. */
  meta?: Record<string, number | string | boolean | null>;
}

const PLATFORM_NAMES: Record<string, string> = {
  FITBIT: "Fitbit",
  HEALTH_KIT: "Apple Health",
  "com.apple.health": "Apple Health",
  HEALTH_CONNECT: "Health Connect",
};

/**
 * A name to show for a record's device, app or platform id. An app id such as "com.whoop.iphone"
 * is shown as its maker, "Whoop": the second part of the id.
 */
export function deviceLabel(name: string): string {
  if (!name || name === "unknown" || name === "OTHER") return "Your device";
  const known = PLATFORM_NAMES[name];
  if (known) return known;
  const maker = /^[a-z]{2,}\.([a-z0-9-]+)(\.[a-z0-9_-]+)+$/.exec(name)?.[1];
  return maker ? `${maker.charAt(0).toUpperCase()}${maker.slice(1)}` : name;
}

export type Sex = "male" | "female";

export interface PlanPhase {
  start: IsoDate;
  end: IsoDate;
  kind: "cut" | "maintenance" | "build";
  label: string;
}

export type SessionKind = "gym" | "run" | "optional-run" | "rest";

export interface Profile {
  name: string;
  sex: Sex;
  birthDate: IsoDate;
  heightCm: number;
  timeZone: string;
  /** NICE uses lower BMI cut-offs for South Asian, Chinese, other Asian, Middle Eastern, Black African and African-Caribbean backgrounds. */
  bmiBands: "standard" | "lower";
  sleepNeedH: number;
  /** Target window, local "HH:MM". */
  bedtime: string;
  wakeTime: string;
  stepGoal: number;
  /** 0 = Monday. */
  workdays: number[];
  weekly: Record<number, SessionKind>;
  goal: { weightLowKg: number; weightHighKg: number; label: string } | null;
  lossRatePct: { min: number; max: number };
  /** Planned average daily intake, kcal, for the rough maintenance estimate. */
  plannedIntakeKcal: number | null;
  phases: PlanPhase[];
  hrMaxOverride: number | null;
  /** The address this person signs in with, so the portal can open on their own page; "" when not set. */
  email: string;
}

export const DEFAULT_PROFILE: Profile = {
  name: "Me",
  sex: "male",
  birthDate: "1990-01-01",
  heightCm: 170,
  timeZone: "Europe/London",
  bmiBands: "standard",
  sleepNeedH: 8,
  bedtime: "23:00",
  wakeTime: "07:30",
  stepGoal: 8000,
  workdays: [0, 1, 2, 3, 4],
  weekly: { 0: "rest", 1: "rest", 2: "rest", 3: "rest", 4: "rest", 5: "rest", 6: "rest" },
  goal: null,
  lossRatePct: { min: 0.5, max: 1.0 },
  plannedIntakeKcal: null,
  phases: [],
  hrMaxOverride: null,
  email: "",
};

export interface LabResult {
  test: string;
  value: number | null;
  /** Text result when not numeric. */
  text?: string;
  unit: string;
  low: number | null;
  high: number | null;
  panel: string;
}

export interface LabReport {
  id: string;
  date: IsoDate;
  source: string;
  results: LabResult[];
  comments: Record<string, string>;
  notTested: string[];
  questions: string[];
}

export interface BodyScan {
  id: string;
  date: IsoDate;
  device: string;
  weightKg: number;
  fatPct: number | null;
  fatKg: number | null;
  muscleKg: number | null;
  visceral: number | null;
  bmrKcal: number | null;
  ecwRatio: number | null;
  phaseAngle: number | null;
}

export interface Measurement {
  id: string;
  date: IsoDate;
  site:
    | "waist-mid"
    | "waist"
    | "stomach"
    | "hip"
    | "chest"
    | "arm-left"
    | "arm-right"
    | "thigh-left"
    | "thigh-right"
    | "neck";
  cm: number;
  source: string;
}

export interface Records {
  labs: LabReport[];
  scans: BodyScan[];
  measurements: Measurement[];
}

/** Everything the engine needs, loaded by the server from the store. */
export interface DataSet {
  profile: Profile;
  /** The local date being viewed. */
  date: IsoDate;
  now: Epoch;
  /** Heart rate per minute over the whole history. */
  hr: HrMinutes;
  /** Raw heart-rate samples inside workouts, for maximum detection. */
  workoutHr: Map<string, Sample[]>;
  /** Tracker RMSSD samples. */
  hrvSamples: Sample[];
  /** Reconciled intraday spans. */
  steps: Span[];
  /** Reconciled daily totals. */
  stepsDaily: Map<IsoDate, number>;
  distanceDaily: Map<IsoDate, number>;
  /** The tracker's Active Zone Minutes per day (its own activity score). */
  zoneMinutesDaily: Map<IsoDate, number>;
  trackerZones: TrackerZones[];
  /** Name of the device that produced the newest data, for labels such as "Fitbit Air says". */
  trackerName: string;
  sleeps: Sleep[];
  workouts: Workout[];
  weights: Sample[];
  bodyFat: Sample[];
  daily: {
    rhr: Daily[];
    hrv: Daily[];
    breathing: Daily[];
    spo2: Daily[];
    skinTemp: Daily[];
    vo2: Daily[];
  };
  records: Records;
}
