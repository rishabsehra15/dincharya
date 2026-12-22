import {
  type BodyScan,
  type Daily,
  type DataSet,
  DEFAULT_PROFILE,
  type LabReport,
  type Measurement,
  type Profile,
  type Sample,
  type Sleep,
  type Workout,
} from "@dincharya/engine";
import type { Store } from "@dincharya/store";
import { toDaily, toSleep, toTrackerZones, toWorkout } from "./parse.ts";

const DAY = 86_400;

/** Profile: defaults, then the seed (the Mac's seed file), then what was saved in the portal. */
export function loadProfile(store: Store, seed?: Partial<Profile> | null): Profile {
  return { ...DEFAULT_PROFILE, ...(seed ?? {}), ...(store.get<Partial<Profile>>("profile") ?? {}) };
}

/**
 * True when the person's date of birth, sex and height were given, and not only assumed: zones,
 * ranges and energy are made from them.
 */
export function factsKnown(store: Store, seed?: Partial<Profile> | null): boolean {
  const said = { ...(seed ?? {}), ...(store.get<Partial<Profile>>("profile") ?? {}) };
  return Boolean(said.birthDate && said.sex && said.heightCm);
}

const asSamples = (rows: Array<{ t: number; off: number; v: number }>): Sample[] =>
  rows.map((r) => ({ t: r.t, off: r.off, v: r.v }));

/** Loads `days` of history ending on `date` (plus a day of margin) into the engine's DataSet. */
export function loadDataSet(
  store: Store,
  profile: Profile,
  date: string,
  now: number,
  days = 400,
  minuteDays = 120,
): DataSet {
  const end = Date.parse(`${date}T00:00:00Z`) / 1000 + 2 * DAY;
  const start = end - (days + 2) * DAY;
  const minuteStart = end - (minuteDays + 2) * DAY;

  const sleeps: Sleep[] = [];
  for (const r of store.points<Record<string, unknown>>("sleep", start, end)) {
    const s = toSleep(r.key, r.json);
    if (s) sleeps.push(s);
  }
  const workouts: Workout[] = [];
  for (const r of store.points<Record<string, unknown>>("exercise", start, end)) {
    const w = toWorkout(r.key, r.json);
    if (w) workouts.push(w);
  }
  const workoutHr = new Map<string, Sample[]>();
  for (const w of workouts) workoutHr.set(w.id, asSamples(store.samples("heart-rate", w.start, w.end)));

  const daily = (dtype: string): Daily[] =>
    store
      .points<Record<string, unknown>>(dtype, start, end)
      .map((r) => toDaily(dtype, r.json))
      .filter((d): d is Daily => d !== null);

  const rhr = daily("daily-resting-heart-rate");
  const newest = [...rhr].sort((a, b) => b.date.localeCompare(a.date))[0];
  const device = String(newest?.meta?.device ?? "");
  const trackerName = !device || device === "unknown" || device === newest?.src ? "Your tracker" : device;
  const trackerZones = store
    .points<Record<string, unknown>>("daily-heart-rate-zones", start, end)
    .map((r) => toTrackerZones(r.json))
    .filter((z): z is NonNullable<typeof z> => z !== null);

  return {
    profile,
    date,
    now,
    hr: store.minuteColumns(start, end),
    workoutHr,
    hrvSamples: asSamples(store.samples("heart-rate-variability", start, end, "FITBIT")),
    steps: store
      .spans("steps", minuteStart, end)
      .map((s) => ({ start: s.start, end: s.end, off: s.off, v: s.v })),
    stepsDaily: store.rollups("steps"),
    distanceDaily: store.rollups("distance"),
    zoneMinutesDaily: store.rollups("active-zone-minutes"),
    trackerZones,
    trackerName,
    sleeps,
    workouts,
    weights: asSamples(store.samples("weight", start, end)),
    bodyFat: asSamples(store.samples("body-fat", start, end)),
    daily: {
      rhr,
      hrv: daily("daily-heart-rate-variability"),
      breathing: daily("daily-respiratory-rate"),
      spo2: daily("daily-oxygen-saturation"),
      skinTemp: daily("daily-sleep-temperature-derivations"),
      vo2: daily("daily-vo2-max"),
    },
    records: {
      labs: store.records<LabReport>("lab"),
      scans: store.records<BodyScan>("scan"),
      measurements: store.records<Measurement>("measurement"),
    },
  };
}
