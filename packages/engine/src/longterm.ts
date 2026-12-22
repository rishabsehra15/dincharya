import type { Sex } from "./types.ts";

/** FRIEND 2015 treadmill VO2 max percentiles, ml/kg/min (Kaminsky 2015, PMID 26455884). */
const FRIEND: Record<Sex, Array<{ from: number; to: number; p: Record<number, number> }>> = {
  male: [
    { from: 20, to: 29, p: { 5: 29.0, 10: 32.1, 25: 40.1, 50: 48.0, 75: 55.2, 90: 61.8, 95: 66.3 } },
    { from: 30, to: 39, p: { 5: 27.2, 10: 30.2, 25: 35.9, 50: 42.4, 75: 49.2, 90: 56.5, 95: 59.8 } },
    { from: 40, to: 49, p: { 5: 24.2, 10: 26.8, 25: 31.9, 50: 37.8, 75: 45.0, 90: 52.1, 95: 55.6 } },
    { from: 50, to: 59, p: { 5: 20.9, 10: 22.8, 25: 27.1, 50: 32.6, 75: 39.7, 90: 45.6, 95: 50.7 } },
    { from: 60, to: 69, p: { 5: 17.4, 10: 19.8, 25: 23.7, 50: 28.2, 75: 34.5, 90: 40.3, 95: 43.0 } },
    { from: 70, to: 79, p: { 5: 16.3, 10: 17.1, 25: 20.4, 50: 24.4, 75: 30.4, 90: 36.6, 95: 39.7 } },
  ],
  female: [
    { from: 20, to: 29, p: { 5: 21.7, 10: 23.9, 25: 30.5, 50: 37.6, 75: 44.7, 90: 51.3, 95: 56.0 } },
    { from: 30, to: 39, p: { 5: 19.0, 10: 20.9, 25: 25.3, 50: 30.2, 75: 36.1, 90: 41.4, 95: 45.8 } },
    { from: 40, to: 49, p: { 5: 17.0, 10: 18.8, 25: 22.1, 50: 26.7, 75: 32.4, 90: 38.4, 95: 41.7 } },
    { from: 50, to: 59, p: { 5: 16.0, 10: 17.3, 25: 19.9, 50: 23.4, 75: 27.6, 90: 32.0, 95: 35.9 } },
    { from: 60, to: 69, p: { 5: 13.4, 10: 14.6, 25: 17.2, 50: 20.0, 75: 23.8, 90: 27.0, 95: 29.4 } },
    { from: 70, to: 79, p: { 5: 13.1, 10: 13.6, 25: 15.6, 50: 18.3, 75: 20.8, 90: 23.1, 95: 24.1 } },
  ],
};

export function friendRow(sex: Sex, age: number) {
  const rows = FRIEND[sex];
  return rows.find((r) => age >= r.from && age <= r.to) ?? (age < 20 ? rows[0] : rows[rows.length - 1]);
}

/** How far a wrist estimate of VO2 max can be off for one person, in ml/kg/min (Molina-Garcia 2022). */
export const VO2_LIMITS = 10;

export type Vo2Bucket = "below 25th" | "25th-50th" | "50th-75th" | "75th-90th" | "above 90th";

/** The FRIEND percentile bucket for a value. A wearable's error spans more than one bucket, so no exact percentile is given. */
export function vo2Bucket(
  vo2: number,
  sex: Sex,
  age: number,
): {
  bucket: Vo2Bucket;
  median: number;
  p25: number;
  p75: number;
  p90: number;
  /** The ages of the group compared with, when the person is outside every group of the table. */
  ages: [number, number] | null;
} {
  const row = friendRow(sex, age);
  if (!row) throw new Error("no FRIEND row");
  const p = row.p;
  const bucket: Vo2Bucket =
    vo2 < (p[25] as number)
      ? "below 25th"
      : vo2 < (p[50] as number)
        ? "25th-50th"
        : vo2 < (p[75] as number)
          ? "50th-75th"
          : vo2 < (p[90] as number)
            ? "75th-90th"
            : "above 90th";
  return {
    bucket,
    median: p[50] as number,
    p25: p[25] as number,
    p75: p[75] as number,
    p90: p[90] as number,
    ages: age < row.from || age > row.to ? [row.from, row.to] : null,
  };
}

/** Age in whole years on a date. */
export function ageOn(birthDate: string, date: string): number {
  const [by, bm, bd] = birthDate.split("-").map(Number) as [number, number, number];
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/** Noise thresholds below which a long-term change is not reported as real. */
export const NOISE = {
  vo2: 3,
  rhr: 3,
  weightKg: 1,
  waistCm: 1.5,
  steps: 1000,
  sleepMin: 20,
  sri: 5,
} as const;

/** The step count above which benefit levels off, by age (Paluch 2022). */
export function stepPlateau(age: number): [number, number] {
  return age >= 60 ? [6000, 8000] : [8000, 10000];
}
