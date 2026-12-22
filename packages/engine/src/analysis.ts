import { type DayMinutes, dayMinutes, type Movement, movement } from "./activity.ts";
import type { DayMap } from "./baseline.ts";
import { dailyWeights, ewma, withoutScanWeights } from "./body.ts";
import { trackerClock } from "./clock.ts";
import { dedupeWorkouts, type HrLimits, hrLimits, peak30s, type SleepingHr, sleepingHr } from "./heart.ts";
import { ageOn } from "./longterm.ts";
import { type Night, nights } from "./sleep.ts";
import { addDays, earlier, type IsoDate, later, localDate, localMinute } from "./time.ts";
import { type Session, sessions } from "./training.ts";
import { type Daily, type DataSet, deviceLabel } from "./types.ts";

export interface Analysis {
  ds: DataSet;
  age: number;
  first: IsoDate;
  last: IsoDate;
  nights: Map<IsoDate, Night>;
  sleepHr: Map<IsoDate, SleepingHr>;
  /** Mean sleeping heart rate per night. */
  shr: DayMap;
  hrv: DayMap;
  breathing: DayMap;
  skinTemp: DayMap;
  spo2: DayMap;
  /** The device's own daily resting heart rate, whichever device produced it. */
  trackerRhr: DayMap;
  /** The device behind each of those values, by date. */
  trackerRhrBy: Map<IsoDate, string>;
  /** The calendar date now, in the profile's time zone. */
  today: IsoDate;
  /** The tracker's Active Zone Minutes per day. */
  zoneMinutes: DayMap;
  trackerName: string;
  vo2: Map<IsoDate, { v: number; estimated: boolean }>;
  steps: DayMap;
  distanceKm: DayMap;
  minutes: Map<IsoDate, DayMinutes>;
  move: Map<IsoDate, Movement>;
  limits: HrLimits | null;
  sessions: Session[];
  cardioLoad: DayMap;
  strengthMin: DayMap;
  weight: DayMap;
  weightTrend: DayMap;
  offOf: (t: number) => number;
  /**
   * The minutes of the live day that are counted: up to the clock, and no further than the last
   * reading. The tracker sends its minutes in batches, so the time after the last reading is not
   * known yet. It is not "not worn": only a gap with a later reading after it is.
   */
  liveMinute: number;
}

/** The minutes of a day up to `nowMin` that end at its last reading (heart rate, steps or sleep). */
export function readingsTo(dm: DayMinutes | undefined, nowMin: number): number {
  if (!dm) return 0;
  for (let i = Math.min(1440, nowMin) - 1; i >= 0; i--)
    if (!Number.isNaN(dm.hr[i] as number) || (dm.steps[i] as number) > 0 || dm.asleep[i]) return i + 1;
  return 0;
}

/**
 * Values from one platform only: the platform of the most recent value. Devices compute these
 * signals differently, so a baseline never mixes them.
 */
export function primary(rows: readonly Daily[], only?: string): DayMap {
  const pool = only ? rows.filter((r) => r.src === only) : rows;
  if (!pool.length) return new Map();
  const latest = [...pool].sort((a, b) => b.date.localeCompare(a.date))[0] as Daily;
  return new Map(pool.filter((r) => r.src === latest.src).map((r) => [r.date, r.v]));
}

/** Everything per day that later views need. `minuteDays` bounds the per-minute work. */
export function analyse(ds: DataSet, minuteDays = 120): Analysis {
  const offOf = trackerClock(ds.hr, ds.profile.timeZone);

  const ns = nights(ds.sleeps);
  const sleepHr = new Map<IsoDate, SleepingHr>();
  const shr: DayMap = new Map();
  for (const [d, n] of ns) {
    const s = sleepingHr(ds.hr, n.sleep);
    if (s) {
      sleepHr.set(d, s);
      shr.set(d, s.mean);
    }
  }

  const workouts = dedupeWorkouts(ds.workouts);
  const age = ageOn(ds.profile.birthDate, ds.date);
  const year = addDays(ds.date, -365);
  // A day is judged on what was known on it: a later workout does not change an earlier page.
  const peaks = workouts
    .filter((w) => {
      const day = localDate(w.start, w.off);
      return day >= year && day <= ds.date;
    })
    .map((w) => peak30s(ds.workoutHr.get(w.id) ?? []))
    .filter((p): p is number => p !== null);
  const low2h = [...sleepHr.entries()]
    .filter(([d]) => d <= ds.date)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, s]) => s.low2h)
    .filter((v): v is number => v !== null);
  const limits = hrLimits(low2h, peaks, age, ds.profile.hrMaxOverride);
  const ss = sessions(workouts, ds.hr, ds.workoutHr, limits, ds.profile.sex);
  const cardioLoad: DayMap = new Map();
  const strengthMin: DayMap = new Map();
  for (const s of ss) {
    if (s.load !== null) cardioLoad.set(s.date, (cardioLoad.get(s.date) ?? 0) + s.load);
    if (s.cls === "strength") strengthMin.set(s.date, (strengthMin.get(s.date) ?? 0) + s.minutes);
  }

  const dates = [...ns.keys(), ...ds.stepsDaily.keys(), ...ds.daily.rhr.map((r) => r.date)].filter(
    (d) => d <= ds.date,
  );
  const first = dates.length ? dates.reduce(earlier) : ds.date;
  const mFirst = later(addDays(ds.date, -(minuteDays - 1)), first);
  const minutes = dayMinutes(
    mFirst,
    ds.date,
    { steps: ds.steps, sleeps: ds.sleeps, workouts, hr: ds.hr },
    offOf,
  );
  const move = new Map<IsoDate, Movement>();
  const nowMin = Math.floor(localMinute(ds.now, offOf(ds.now)));
  const liveDay = localDate(ds.now, offOf(ds.now));
  const liveMinute = readingsTo(minutes.get(liveDay), nowMin);
  for (const [d, dm] of minutes) move.set(d, movement(dm, d === liveDay ? Math.max(1, liveMinute) : 1440));

  const weight = dailyWeights(withoutScanWeights(ds.weights, ds.records.scans));
  const vo2 = new Map<IsoDate, { v: number; estimated: boolean }>();
  const vo2Rows = primaryRows(ds.daily.vo2);
  for (const r of vo2Rows) vo2.set(r.date, { v: r.v, estimated: Boolean(r.meta?.estimated) });

  return {
    ds,
    age,
    first,
    last: ds.date,
    nights: ns,
    sleepHr,
    shr,
    hrv: primary(ds.daily.hrv, "FITBIT"),
    breathing: primary(ds.daily.breathing),
    skinTemp: primary(ds.daily.skinTemp),
    spo2: primary(ds.daily.spo2),
    trackerRhr: anySource(ds.daily.rhr),
    trackerRhrBy: new Map(
      [...anySourceRows(ds.daily.rhr)].map(([d, r]) => [d, deviceLabel(String(r.meta?.device ?? r.src))]),
    ),
    today: liveDay,
    liveMinute,
    zoneMinutes: new Map(ds.zoneMinutesDaily),
    trackerName: ds.trackerName,
    vo2,
    steps: new Map(ds.stepsDaily),
    distanceKm: new Map([...ds.distanceDaily].map(([d, m]) => [d, m / 1000])),
    minutes,
    move,
    limits,
    sessions: ss,
    cardioLoad,
    strengthMin,
    weight,
    weightTrend: ewma(weight),
    offOf,
  };
}

/** One row per date from any platform; the platform of the newest value wins where a date has two. */
export function anySourceRows(rows: readonly Daily[]): Map<IsoDate, Daily> {
  if (!rows.length) return new Map();
  const keep = ([...rows].sort((a, b) => b.date.localeCompare(a.date))[0] as Daily).src;
  const out = new Map<IsoDate, Daily>();
  for (const r of rows) if (r.src !== keep) out.set(r.date, r);
  for (const r of rows) if (r.src === keep) out.set(r.date, r);
  return out;
}

/** One value per date from any platform; see anySourceRows. */
export function anySource(rows: readonly Daily[]): DayMap {
  return new Map([...anySourceRows(rows)].map(([d, r]) => [d, r.v]));
}

function primaryRows(rows: readonly Daily[]): Daily[] {
  if (!rows.length) return [];
  const latest = [...rows].sort((a, b) => b.date.localeCompare(a.date))[0] as Daily;
  return rows.filter((r) => r.src === latest.src);
}
