/**
 * Two invented people with four months of believable data, up to the minute. Everything comes
 * from a random generator that is seeded with the person and the day, so a day looks the same
 * whenever it is opened, and none of it was ever measured on anybody.
 */

import {
  addDays,
  type DataSet,
  DEFAULT_PROFILE,
  dateEpoch,
  hrMinutes,
  type IsoDate,
  type MinuteHr,
  type Profile,
  type Sample,
  type Sleep,
  type Span,
  todayIn,
  type Workout,
  weekday,
  zoneOffset,
} from "@dincharya/engine";

const DAYS = 130;
const TZ = "Europe/London";
const BAND = "Demo Band";

interface Invented {
  seed: number;
  profile: Partial<Profile>;
  /** Sleeping heart rate and nightly HRV when rested. */
  rest: number;
  hrv: number;
  /** Usual bedtime and wake time, in minutes from midnight. */
  bed: number;
  wake: number;
  /** How much they walk, against 1 for about 9,000 steps on a workday. */
  walks: number;
  weightKg: number;
  /** Change of weight in kg a week. */
  pace: number;
  vo2: number;
  /** A cold: how many days ago it was at its worst, and how many beats it added. */
  cold: { ago: number; bpm: number };
}

export const INVENTED: Record<string, Invented> = {
  me: {
    seed: 7,
    profile: {
      name: "Alex",
      birthDate: "1991-05-14",
      heightCm: 178,
      sleepNeedH: 8,
      bedtime: "23:15",
      wakeTime: "07:15",
      stepGoal: 9000,
      weekly: { 0: "rest", 1: "gym", 2: "rest", 3: "gym", 4: "rest", 5: "gym", 6: "run" },
      goal: { weightLowKg: 73, weightHighKg: 75, label: "Lighter by spring" },
      lossRatePct: { min: 0.3, max: 0.8 },
    },
    rest: 53,
    hrv: 58,
    bed: -30,
    wake: 7 * 60 + 5,
    walks: 0.9,
    weightKg: 82,
    pace: -0.35,
    vo2: 43,
    cold: { ago: 38, bpm: 9 },
  },
  maya: {
    seed: 91,
    profile: {
      name: "Maya",
      sex: "female",
      birthDate: "1993-11-02",
      heightCm: 166,
      sleepNeedH: 7.5,
      bedtime: "23:00",
      wakeTime: "06:45",
      stepGoal: 8000,
      weekly: { 0: "run", 1: "rest", 2: "gym", 3: "rest", 4: "run", 5: "rest", 6: "rest" },
    },
    rest: 57,
    hrv: 47,
    bed: -55,
    wake: 6 * 60 + 40,
    walks: 1.15,
    weightKg: 61,
    pace: 0,
    vo2: 39,
    // It is on its last days now, so the page of today has something to say.
    cold: { ago: 1, bpm: 6 },
  },
};

/** Numbers between 0 and 1 that are the same for the same seed (mulberry32). */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    /** A number around 0 that is rarely over 2 or under -2. */
    normal: () => next() + next() + next() + next() + next() + next() - 3,
  };
}

/** The clock of the demo: the last time it was 19:40, so that there is always a day to look at. */
export function demoClock(real: number): number {
  const today = todayIn(TZ, real);
  const at = (day: IsoDate) => {
    const noon = dateEpoch(day) + 12 * 3600;
    return dateEpoch(day) - zoneOffset(noon, TZ) + (19 * 60 + 40) * 60;
  };
  return at(today) <= real ? at(today) : at(addDays(today, -1));
}

/** The whole history of one invented person up to `now`, as a day `date` would load it. */
export function demoData(id: string, now: number): DataSet {
  const who = INVENTED[id] as Invented;
  const profile: Profile = { ...DEFAULT_PROFILE, timeZone: TZ, ...who.profile };
  const today = todayIn(TZ, now);
  const hr: MinuteHr[] = [];
  const steps: Span[] = [];
  const sleeps: Sleep[] = [];
  const workouts: Workout[] = [];
  const workoutHr = new Map<string, Sample[]>();
  const stepsDaily = new Map<IsoDate, number>();
  const distanceDaily = new Map<IsoDate, number>();
  const zoneMinutesDaily = new Map<IsoDate, number>();
  const weights: Sample[] = [];
  const daily: DataSet["daily"] = { rhr: [], hrv: [], breathing: [], spo2: [], skinTemp: [], vo2: [] };

  for (let i = 0; i < DAYS; i++) {
    const day = addDays(today, i - DAYS + 1);
    const n = Math.round(dateEpoch(day) / 86_400);
    const r = random(who.seed * 1_000_003 + n);
    // Some evenings are long for both of them: they are seeded by the day alone.
    const both = random(n * 7919);
    const off = zoneOffset(dateEpoch(day) + 12 * 3600, TZ);
    const midnight = dateEpoch(day) - off;
    const wd = weekday(day);
    const free = wd >= 5;
    const late = (free && both.next() < 0.45) || both.next() < 0.08 ? 40 + both.next() * 75 : 0;
    const ago = DAYS - 1 - i;
    const ill = who.cold.bpm * Math.exp(-(((ago - who.cold.ago) / 1.6) ** 2));

    // ---------- the night that ends on this day ----------
    const bed = who.bed + (free ? 25 : 0) + late + r.normal() * 16;
    const wake = who.wake + (free ? 65 : 0) + late * 0.35 + r.normal() * 11;
    const start = Math.round(midnight / 60 + bed) * 60;
    const end = Math.round(midnight / 60 + wake) * 60;
    const strain = late / 60 + Math.max(0, r.normal());
    const low = who.rest + ill + strain * 1.6 + r.normal() * 1.2;
    const stages: Sleep["stages"] = [];
    let awake = 0;
    for (let k = 0, at = start + 1500 + r.next() * 4000; k < 4 && at < end - 1800; k++) {
      const len = Math.round(2 + r.next() ** 2 * 16) * 60;
      stages.push({ start: Math.round(at / 60) * 60, end: Math.round(at / 60) * 60 + len, type: "AWAKE" });
      awake += len / 60;
      at += len + 3000 + r.next() * 7000;
    }
    if (end <= now) {
      sleeps.push({
        id: `sleep-${day}`,
        start,
        end,
        startOff: off,
        endOff: off,
        asleepMin: Math.round((end - start) / 60 - awake - 8),
        nap: false,
        main: true,
        stages,
      });
      const d = (name: keyof typeof daily, v: number, meta?: Record<string, string | boolean>) =>
        daily[name].push({ date: day, v, src: "FITBIT", ...(meta ? { meta } : {}) });
      d("rhr", Math.round(low + 3 + r.normal()), { device: BAND });
      d("hrv", who.hrv * Math.exp(-0.08 * strain - 0.035 * ill + r.normal() * 0.09));
      d("breathing", (id === "me" ? 14.2 : 15.1) + ill * 0.22 + r.normal() * 0.25);
      d("spo2", 96.4 - ill * 0.08 + r.normal() * 0.5);
      d("skinTemp", 34 + ill * 0.09 + r.normal() * 0.16);
      d("vo2", who.vo2 + (i / DAYS) * 1.4 + r.normal() * 0.15, { estimated: false });
    }
    // The heart slows until the early morning and comes up again before the alarm.
    for (let t = start; t < end; t += 60) {
      const part = (t - start) / (end - start);
      const up = stages.some((x) => t >= x.start && t < x.end) ? 9 : 0;
      hr.push({ t, off, bpm: low - 3 + 8 * (part - 0.62) ** 2 * 2.2 + up + r.normal() * 1.1, n: 20 });
    }

    // ---------- the waking day ----------
    const kind = profile.weekly[wd];
    const trains = (kind === "gym" || kind === "run") && r.next() < 0.86 && ill < 3;
    const from = trains ? Math.round((free ? 10 * 60 : 18 * 60) + r.normal() * 25) : -1;
    const length = trains ? Math.round(kind === "gym" ? 48 + r.normal() * 5 : 34 + r.normal() * 7) : 0;
    const walks = [
      { at: wake + 55, min: free ? 0 : 14 },
      { at: 12 * 60 + 40, min: 13 },
      { at: 15 * 60 + 30, min: r.next() < 0.4 ? 8 : 0 },
      { at: free ? 14 * 60 + 40 : 17 * 60 + 25, min: free ? 45 * r.next() + 20 : 15 },
      { at: 20 * 60 + 10, min: r.next() < 0.5 ? 18 : 0 },
    ].map((w) => {
      const at = Math.round(w.at + r.normal() * 14);
      return { at, to: at + Math.round(w.min * who.walks * (0.8 + r.next() * 0.4)) };
    });
    // Now and then an hour runs high with no walk to explain it: a deadline, a second coffee.
    const tense = r.next() < 0.22 ? Math.round(10 * 60 + r.next() * 7 * 60) : -1;
    const tenseFor = 30 + r.next() * 50;
    const bedNext = who.bed + 1440 + (wd === 4 || wd === 5 ? 25 : 0);
    let total = 0;
    let drift = 0;
    let effort = 0;
    for (let m = Math.ceil((end - midnight) / 60); m < Math.min(1440, bedNext + 20); m++) {
      const t = midnight + m * 60;
      if (t > now) break;
      const inWorkout = from >= 0 && m >= from && m < from + length;
      const walking = !inWorkout && walks.some((w) => m >= w.at && m < w.to);
      const pottering = !inWorkout && !walking && r.next() < 0.17;
      const n =
        inWorkout && kind === "run"
          ? 162 + r.normal() * 5
          : walking
            ? 108 + r.normal() * 7
            : pottering
              ? 8 + r.next() * 45
              : 0;
      if (n > 0) {
        steps.push({ start: t, end: t + 60, off, v: Math.round(n) });
        total += Math.round(n);
      }
      let aim = who.rest + ill + 15 + (m > 12 * 60 + 50 && m < 14 * 60 + 30 ? 5 : 0);
      if (walking) aim += 27;
      if (pottering) aim += 7;
      if (tense >= 0 && m >= tense && m < tense + tenseFor) aim += 21;
      if (inWorkout)
        aim =
          kind === "run"
            ? who.rest + 92 + ((m - from) / length) * 12
            : who.rest + 56 + 17 * Math.sin((m - from) / 2.1);
      // The heart follows what the body does with a lag of some minutes.
      effort += (aim - (effort || aim)) * 0.45 + (effort ? 0 : aim);
      drift = drift * 0.9 + r.normal() * 1.2;
      hr.push({ t, off, bpm: effort + drift, n: 20 });
    }
    stepsDaily.set(day, total);
    distanceDaily.set(day, Math.round(total * 0.74));
    zoneMinutesDaily.set(day, Math.round((trains ? length * 0.8 : 6) + r.next() * 12));

    const ws = midnight + from * 60;
    const we = ws + length * 60;
    if (trains && we <= now) {
      const id = `w-${day}`;
      const run = kind === "run";
      const inside = hr.filter((x) => x.t >= ws && x.t < we);
      const mean = inside.reduce((a, x) => a + x.bpm, 0) / Math.max(1, inside.length);
      workouts.push({
        id,
        start: ws,
        end: we,
        off,
        type: run ? "RUNNING" : "STRENGTH_TRAINING",
        label: run ? "Run" : "Strength",
        distanceM: run ? Math.round(length * (id.length + (who.seed === 7 ? 166 : 154))) : null,
        activeSec: we - ws,
        source: BAND,
        tracker: {
          meanHr: Math.round(mean + r.normal() * 1.5),
          moderateMin: Math.round(length * (run ? 0.15 : 0.45)),
          vigorousMin: Math.round(length * (run ? 0.8 : 0.1)),
          peakMin: run ? 2 : 0,
          kcal: Math.round(length * (run ? 11 : 6)),
        },
      });
      workoutHr.set(
        id,
        inside.flatMap((x, k) =>
          [0, 15, 30, 45].map((s) => ({
            t: x.t + s,
            off,
            v: Math.round(x.bpm + (run && k > inside.length - 4 ? 14 : 0) + r.normal()),
          })),
        ),
      );
    }

    const scale = midnight + (wake + 12) * 60;
    if (r.next() < 0.72 && scale <= now)
      weights.push({ t: scale, off, v: who.weightKg + (who.pace * i) / 7 + r.normal() * 0.35 });
  }

  const scanOn = (back: number, kg: number, fat: number) => ({
    id: `scan-${back}`,
    date: addDays(today, -back),
    device: "Demo scale",
    weightKg: kg,
    fatPct: fat,
    fatKg: Math.round(kg * fat) / 100,
    muscleKg: Math.round(kg * (100 - fat) * 0.56) / 100,
    visceral: null,
    bmrKcal: null,
    ecwRatio: null,
    phaseAngle: null,
  });
  const lab = (test: string, value: number, unit: string, low: number, high: number, panel: string) => ({
    test,
    value,
    unit,
    low,
    high,
    panel,
  });
  const w = who.weightKg;
  return {
    profile,
    date: today,
    now,
    hr: hrMinutes(hr.sort((a, b) => a.t - b.t).map((x) => ({ ...x, bpm: Math.round(x.bpm) }))),
    workoutHr,
    hrvSamples: [],
    steps,
    stepsDaily,
    distanceDaily,
    zoneMinutesDaily,
    trackerZones: [{ date: today, moderate: who.rest + 52, vigorous: who.rest + 78, peak: who.rest + 108 }],
    trackerName: BAND,
    sleeps,
    workouts,
    weights,
    bodyFat: [],
    daily,
    records: {
      labs: [
        {
          id: "lab-demo",
          date: addDays(today, -60),
          source: "Invented for the demo",
          results: [
            lab(
              "Haemoglobin",
              id === "me" ? 149 : 134,
              "g/L",
              id === "me" ? 130 : 115,
              id === "me" ? 170 : 155,
              "Full blood count",
            ),
            lab("Ferritin", id === "me" ? 96 : 24, "ug/L", 30, id === "me" ? 400 : 150, "Iron"),
            lab("HbA1c", id === "me" ? 36 : 34, "mmol/mol", 20, 41, "Glucose"),
          ],
          comments: {},
          notTested: [],
          questions: [],
        },
      ],
      scans: [
        scanOn(118, w - 0.2, id === "me" ? 23.4 : 27.1),
        scanOn(34, w + (who.pace * 96) / 7, id === "me" ? 20.1 : 26.6),
      ],
      measurements: [110, 75, 40, 5].map((back, k) => ({
        id: `waist-${back}`,
        date: addDays(today, -back),
        site: "waist-mid" as const,
        cm: Math.round(((id === "me" ? 92 : 73) - (id === "me" ? k * 1.4 : k * 0.1)) * 10) / 10,
        source: "Invented for the demo",
      })),
    },
  };
}
