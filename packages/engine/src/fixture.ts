/** A synthetic person for tests: regular sleep, a desk day, gym on Tue/Thu/Sat and a run on Sunday. */

import { addDays, dateEpoch, weekday } from "./time.ts";
import {
  type Daily,
  type DataSet,
  DEFAULT_PROFILE,
  hrMinutes,
  type MinuteHr,
  type Profile,
  type Sleep,
  type Span,
  type Workout,
} from "./types.ts";

/** Deterministic noise in [-1, 1] from an integer. */
export function wobble(i: number): number {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export interface FixtureOptions {
  days?: number;
  date?: string;
  /** Extra bpm added to sleeping heart rate on the last `sickNights` nights. */
  sickBpm?: number;
  sickNights?: number;
  profile?: Partial<Profile>;
  /** Weigh in on every day (true) or never (false). */
  weighIns?: boolean;
}

export function fixture(o: FixtureOptions = {}): DataSet {
  const days = o.days ?? 60;
  const date = o.date ?? "2026-11-27";
  const profile: Profile = {
    ...DEFAULT_PROFILE,
    birthDate: "1994-05-20",
    name: "Test",
    heightCm: 180,
    stepGoal: 9000,
    bedtime: "00:00",
    weekly: { 0: "rest", 1: "gym", 2: "rest", 3: "gym", 4: "rest", 5: "gym", 6: "run" },
    goal: { weightLowKg: 71, weightHighKg: 72, label: "Goal" },
    plannedIntakeKcal: 2100,
    ...o.profile,
  };
  const hr: MinuteHr[] = [];
  const steps: Span[] = [];
  const sleeps: Sleep[] = [];
  const workouts: Workout[] = [];
  const workoutHr = new Map<string, Array<{ t: number; off: number; v: number }>>();
  const stepsDaily = new Map<string, number>();
  const distanceDaily = new Map<string, number>();
  const weights: DataSet["weights"] = [];
  const daily: DataSet["daily"] = { rhr: [], hrv: [], breathing: [], spo2: [], skinTemp: [], vo2: [] };
  const d = (name: keyof DataSet["daily"], day: string, v: number, meta?: Daily["meta"]) =>
    daily[name].push({ date: day, v, src: "FITBIT", ...(meta ? { meta } : {}) });

  for (let i = 0; i < days; i++) {
    const day = addDays(date, i - days + 1);
    const t0 = dateEpoch(day);
    const wd = weekday(day);
    const free = wd >= 5;
    const sick = o.sickBpm && i >= days - (o.sickNights ?? 0) ? o.sickBpm : 0;

    // Sleep that ends on this day: 23:30 to 07:15, an hour later on free days.
    const start = t0 - 30 * 60 + (free ? 3600 : 0) + Math.round(wobble(i) * 15) * 60;
    const end = t0 + 7 * 3600 + 15 * 60 + (free ? 3600 : 0) + Math.round(wobble(i + 99) * 15) * 60;
    sleeps.push({
      id: `sleep-${day}`,
      start,
      end,
      startOff: 0,
      endOff: 0,
      asleepMin: (end - start) / 60 - 30,
      nap: false,
      main: true,
      stages: [],
    });
    for (let t = start - (start % 60); t < end; t += 60)
      hr.push({ t, off: 0, bpm: 52 + sick + wobble(t / 60) * 1.5, n: 20 });

    // Waking day: still at the desk, a walk at 08:00, 13:00 and 18:00.
    let total = 0;
    for (let m = Math.ceil((end - t0) / 60) + 1; m < 23 * 60; m++) {
      const t = t0 + m * 60;
      const walking =
        (m >= 480 && m < 500) ||
        (m >= 780 && m < 800) ||
        (m >= 1080 && m < 1095) ||
        (free && m >= 660 && m < 720);
      const n = walking ? 105 + Math.round(wobble(m + i) * 4) : m % 20 === 0 ? 30 : 0;
      if (n) steps.push({ start: t, end: t + 60, off: 0, v: n });
      total += n;
      hr.push({ t, off: 0, bpm: walking ? 100 : 68 + wobble(m) * 4, n: 20 });
    }
    stepsDaily.set(day, total);
    distanceDaily.set(day, total * 0.75);

    const session = profile.weekly[wd];
    if (session === "gym" || session === "run") {
      const ws = t0 + 19 * 3600;
      const we = ws + (session === "gym" ? 45 : 30) * 60;
      const id = `w-${day}`;
      workouts.push({
        id,
        start: ws,
        end: we,
        off: 0,
        type: session === "gym" ? "STRENGTH_TRAINING" : "RUNNING",
        label: session,
        distanceM: session === "run" ? 5000 : null,
        activeSec: we - ws,
        source: "Tracker",
        tracker: {
          meanHr: session === "gym" ? 118 : 154,
          moderateMin: 10,
          vigorousMin: session === "gym" ? 0 : 20,
          peakMin: 0,
          kcal: 300,
        },
      });
      const raw = [];
      for (let t = ws; t < we; t += 3)
        raw.push({ t, off: 0, v: session === "gym" ? 115 : 150 + (t > we - 120 ? 25 : 0) });
      workoutHr.set(id, raw);
      for (let k = hr.length - 1; k >= 0 && (hr[k] as MinuteHr).t >= ws - 3600 * 6; k--) {
        const mnt = hr[k] as MinuteHr;
        if (mnt.t >= ws && mnt.t < we) mnt.bpm = session === "gym" ? 115 : 150;
      }
    }

    if (o.weighIns !== false)
      weights.push({ t: t0 + 7 * 3600 + 1800, off: 0, v: 82 - 0.08 * i + wobble(i + 7) * 0.3 });
    d("rhr", day, 56 + sick, { device: "Test Band" });
    // A 7-day cycle: nightly values vary, and every 7-night mean equals the long-run mean.
    d("hrv", day, 60 * Math.exp(0.08 * Math.sin((2 * Math.PI * i) / 7)) * (sick ? 0.75 : 1));
    d("breathing", day, 14 + wobble(i + 5) * 0.3 + (sick ? 2 : 0));
    d("spo2", day, 96 + wobble(i + 11) * 0.5);
    d("skinTemp", day, 34 + wobble(i + 13) * 0.2);
    d("vo2", day, 42, { estimated: false });
  }
  hr.sort((a, b) => a.t - b.t);

  return {
    profile,
    date,
    now: dateEpoch(date) + 22 * 3600,
    hr: hrMinutes(hr),
    workoutHr,
    hrvSamples: [],
    steps,
    stepsDaily,
    distanceDaily,
    zoneMinutesDaily: new Map([...stepsDaily.keys()].map((d) => [d, 30])),
    trackerZones: [{ date, moderate: 110, vigorous: 135, peak: 165 }],
    trackerName: "Test Band",
    sleeps,
    workouts,
    weights,
    bodyFat: [],
    daily,
    records: { labs: [], scans: [], measurements: [] },
  };
}
