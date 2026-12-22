/**
 * The Google Health API (v4) data types this portal reads, and how each is queried.
 * Field names follow the v4 discovery document (revision 20261123).
 */

export type Kind = "sample" | "interval" | "daily" | "session";

export interface DataType {
  /** API id, for example "heart-rate". */
  readonly name: string;
  readonly kind: Kind;
  /** Request window size for one list call. Dense types use small windows. */
  readonly chunkDays: number;
}

export const DATA_TYPES = {
  heartRate: { name: "heart-rate", kind: "sample", chunkDays: 3 },
  heartRateVariability: { name: "heart-rate-variability", kind: "sample", chunkDays: 14 },
  oxygenSaturation: { name: "oxygen-saturation", kind: "sample", chunkDays: 14 },
  steps: { name: "steps", kind: "interval", chunkDays: 7 },
  distance: { name: "distance", kind: "interval", chunkDays: 7 },
  activeEnergyBurned: { name: "active-energy-burned", kind: "interval", chunkDays: 7 },
  sleep: { name: "sleep", kind: "session", chunkDays: 30 },
  exercise: { name: "exercise", kind: "session", chunkDays: 30 },
  weight: { name: "weight", kind: "sample", chunkDays: 90 },
  bodyFat: { name: "body-fat", kind: "sample", chunkDays: 90 },
  height: { name: "height", kind: "sample", chunkDays: 365 },
  dailyRestingHeartRate: { name: "daily-resting-heart-rate", kind: "daily", chunkDays: 90 },
  dailyHeartRateVariability: { name: "daily-heart-rate-variability", kind: "daily", chunkDays: 90 },
  dailyRespiratoryRate: { name: "daily-respiratory-rate", kind: "daily", chunkDays: 90 },
  dailyOxygenSaturation: { name: "daily-oxygen-saturation", kind: "daily", chunkDays: 90 },
  dailySleepTemperatureDerivations: {
    name: "daily-sleep-temperature-derivations",
    kind: "daily",
    chunkDays: 90,
  },
  dailyVo2Max: { name: "daily-vo2-max", kind: "daily", chunkDays: 90 },
  dailyHeartRateZones: { name: "daily-heart-rate-zones", kind: "daily", chunkDays: 90 },
  activeZoneMinutes: { name: "active-zone-minutes", kind: "interval", chunkDays: 7 },
  runVo2Max: { name: "run-vo2-max", kind: "sample", chunkDays: 90 },
} as const satisfies Record<string, DataType>;

export type DataTypeKey = keyof typeof DATA_TYPES;

export const ALL_TYPES: readonly DataType[] = Object.values(DATA_TYPES);

export function byName(name: string): DataType {
  const dt = ALL_TYPES.find((d) => d.name === name);
  if (!dt) throw new Error(`unknown data type: ${name}`);
  return dt;
}

/** "daily-heart-rate-variability" to "dailyHeartRateVariability": the key of the data point union. */
export function fieldOf(dt: DataType): string {
  const [head = "", ...rest] = dt.name.split("-");
  return head + rest.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
}

/** "heart-rate" to "heart_rate": the prefix used in filter expressions. */
export function snakeOf(dt: DataType): string {
  return dt.name.replaceAll("-", "_");
}

const DAY = 86_400;

function rfc3339(ts: number): string {
  return `${new Date(ts * 1000).toISOString().slice(0, 19)}Z`;
}

function isoDate(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

/**
 * Filter expression (AIP-160) for the window [start, end), epoch seconds.
 * Sleep filters on its end time, other sessions on a civil start date padded by a day each
 * side (civil time carries no zone), daily types on their date up to the day after the end (it
 * is that day already in the east), others on physical time.
 */
export function buildFilter(dt: DataType, start: number, end: number): string {
  let field: string;
  let a: string;
  let b: string;
  const s = snakeOf(dt);
  if (dt.kind === "daily") {
    field = `${s}.date`;
    a = isoDate(start);
    b = isoDate(end + 2 * DAY);
  } else if (dt.name === "sleep") {
    field = "sleep.interval.end_time";
    a = rfc3339(start);
    b = rfc3339(end);
  } else if (dt.kind === "session") {
    field = `${s}.interval.civil_start_time`;
    a = isoDate(start - DAY);
    b = isoDate(end + 2 * DAY);
  } else if (dt.kind === "interval") {
    field = `${s}.interval.start_time`;
    a = rfc3339(start);
    b = rfc3339(end);
  } else {
    field = `${s}.sample_time.physical_time`;
    a = rfc3339(start);
    b = rfc3339(end);
  }
  return `${field} >= "${a}" AND ${field} < "${b}"`;
}

/** Sessions page at most 25 points; the rest at the 10,000 maximum. */
export function pageSizeOf(dt: DataType): number {
  return dt.kind === "session" ? 25 : 10_000;
}
