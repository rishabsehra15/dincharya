/** Turns Google Health API data points into engine types. */

import type { Daily, Sleep, Stage, StageType, TrackerZones, Workout } from "@dincharya/engine";

type J = Record<string, unknown>;

/**
 * An API time as epoch seconds, cut down to the whole second. Every time of a reading comes in
 * through here (or is a midnight), so the store and the engine only ever hold whole seconds.
 */
export const epoch = (s: unknown): number => Math.floor(Date.parse(String(s)) / 1000);
export const offset = (s: unknown): number => (s ? Math.round(Number.parseFloat(String(s))) : 0);
const num = (x: unknown): number | null => {
  const v = typeof x === "number" ? x : Number.parseFloat(String(x));
  return Number.isFinite(v) ? v : null;
};

export function platformOf(p: J): string {
  const ds = (p.dataSource ?? {}) as J;
  return String(ds.platform ?? "OTHER");
}

export function deviceOf(p: J): string {
  const ds = (p.dataSource ?? {}) as J;
  const dev = (ds.device ?? {}) as J;
  const app = (ds.application ?? {}) as J;
  return String(dev.displayName ?? app.packageName ?? ds.platform ?? "unknown");
}

const STAGES: Record<string, StageType> = {
  AWAKE: "AWAKE",
  LIGHT: "LIGHT",
  DEEP: "DEEP",
  REM: "REM",
  ASLEEP: "ASLEEP",
  RESTLESS: "RESTLESS",
};

export function toSleep(key: string, p: J): Sleep | null {
  const s = p.sleep as J | undefined;
  if (!s) return null;
  const iv = s.interval as J;
  const meta = (s.metadata ?? {}) as J;
  const summary = (s.summary ?? {}) as J;
  const stages: Stage[] = ((s.stages ?? []) as J[]).map((x) => ({
    start: epoch(x.startTime),
    end: epoch(x.endTime),
    type: STAGES[String(x.type)] ?? "OTHER",
  }));
  return {
    id: key,
    start: epoch(iv.startTime),
    end: epoch(iv.endTime),
    startOff: offset(iv.startUtcOffset),
    endOff: offset(iv.endUtcOffset),
    asleepMin: num(summary.minutesAsleep),
    nap: Boolean(meta.nap),
    main: Boolean(meta.mainSleep),
    stages,
  };
}

export function toWorkout(key: string, p: J): Workout | null {
  const e = p.exercise as J | undefined;
  if (!e) return null;
  const iv = e.interval as J;
  const m = (e.metricsSummary ?? {}) as J;
  const mm = num(m.distanceMillimeters);
  return {
    id: key,
    start: epoch(iv.startTime),
    end: epoch(iv.endTime),
    off: offset(iv.startUtcOffset),
    type: String(e.exerciseType ?? "OTHER"),
    label: String(e.displayName ?? e.exerciseType ?? "Workout"),
    distanceM: mm !== null && mm > 0 ? mm / 1000 : null,
    activeSec: num(String(e.activeDuration ?? "").replace("s", "")),
    source: deviceOf(p),
    tracker: {
      meanHr: num(m.averageHeartRateBeatsPerMinute),
      moderateMin: zoneMin(m, "moderateTime"),
      vigorousMin: zoneMin(m, "vigorousTime"),
      peakMin: zoneMin(m, "peakTime"),
      kcal: num(m.caloriesKcal),
    },
  };
}

/** A zone duration such as "1200s" in minutes; null when the tracker gave no zones. */
function zoneMin(summary: J, key: string): number | null {
  const z = summary.heartRateZoneDurations as J | undefined;
  if (!z) return null;
  const v = num(String(z[key] ?? "0").replace("s", ""));
  return v === null ? null : v / 60;
}

/** The tracker's own zone thresholds for a day. */
export function toTrackerZones(p: J): TrackerZones | null {
  const body = p.dailyHeartRateZones as J | undefined;
  if (!body?.date) return null;
  const low = (type: string) => {
    const z = ((body.heartRateZones ?? []) as J[]).find((x) => x.heartRateZoneType === type);
    return z ? num(z.minBeatsPerMinute) : null;
  };
  return {
    date: dateOf(body.date as J),
    moderate: low("MODERATE"),
    vigorous: low("VIGOROUS"),
    peak: low("PEAK"),
  };
}

const dateOf = (d: J): string =>
  `${String(d.year).padStart(4, "0")}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

/** Daily points of one type: the numeric field to read and the extra fields to keep. */
const DAILY: Record<string, { field: string; value: string; meta?: string[] }> = {
  "daily-resting-heart-rate": { field: "dailyRestingHeartRate", value: "beatsPerMinute" },
  "daily-heart-rate-variability": {
    field: "dailyHeartRateVariability",
    value: "averageHeartRateVariabilityMilliseconds",
  },
  "daily-respiratory-rate": { field: "dailyRespiratoryRate", value: "breathsPerMinute" },
  "daily-oxygen-saturation": {
    field: "dailyOxygenSaturation",
    value: "averagePercentage",
    meta: ["lowerBoundPercentage", "upperBoundPercentage"],
  },
  "daily-sleep-temperature-derivations": {
    field: "dailySleepTemperatureDerivations",
    value: "nightlyTemperatureCelsius",
    meta: ["baselineTemperatureCelsius"],
  },
  "daily-vo2-max": {
    field: "dailyVo2Max",
    value: "vo2Max",
    meta: ["estimated", "cardioFitnessLevel", "vo2MaxCovariance"],
  },
};

export function toDaily(dtype: string, p: J): Daily | null {
  const spec = DAILY[dtype];
  if (!spec) return null;
  const body = p[spec.field] as J | undefined;
  if (!body?.date) return null;
  const v = num(body[spec.value]);
  if (v === null) return null;
  const meta: Record<string, number | string | boolean | null> = {};
  for (const k of spec.meta ?? []) {
    const x = body[k];
    meta[k] = typeof x === "boolean" || typeof x === "string" || typeof x === "number" ? x : null;
  }
  const rm = (body.dailyRestingHeartRateMetadata ?? {}) as J;
  if (rm.calculationMethod) meta.calculationMethod = String(rm.calculationMethod);
  meta.device = deviceOf(p);
  return { date: dateOf(body.date as J), v, src: platformOf(p), meta };
}

export function dailyKey(dtype: string, p: J): { key: string; date: string } | null {
  const spec = DAILY[dtype];
  const body = spec ? (p[spec.field] as J | undefined) : undefined;
  if (!body?.date) return null;
  const date = dateOf(body.date as J);
  return { key: `${date}|${platformOf(p)}`, date };
}

export const DAILY_TYPES = Object.keys(DAILY);
