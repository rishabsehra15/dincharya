/**
 * The shapes of what a person types in: the profile and the three kinds of record. Every way in
 * (the Settings page, the record forms, an import file) is checked against these, so that nothing
 * is stored that a page cannot read later.
 */

import type { Profile } from "@dincharya/engine";
import { z } from "zod";

/** True for a day that is in the calendar: "2026-02-30" has the right shape and is not one. */
export function realDate(s: string): boolean {
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** A date of the calendar, as YYYY-MM-DD. Every date that comes into the portal is checked with it. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(realDate, "not a date of the calendar");

/** True from the 18th birthday on: every range of the engine is one of adults. */
function isAdult(birthDate: string, now = Date.now()): boolean {
  const [y = 0, m = 1, d = 1] = birthDate.split("-").map(Number);
  return Date.UTC(y + 18, m - 1, d) <= now;
}

export const ADULTS_ONLY = "Dincharya is for adults: its ranges do not hold under 18.";

/** The date of birth of an adult. */
export const adultBirthDate = isoDate
  .refine((s) => s >= "1900-01-01", "not a date of birth")
  .refine((s) => isAdult(s), ADULTS_ONLY);

/** The lowest healthy body-mass index, and the fastest loss, in percent of body weight a week. */
const BMI_FLOOR = 18.5;
const LOSS_MAX_PCT = 1;

/** A profile that would steer a person where the engine must not. */
export class UnsafeTarget extends Error {
  override name = "UnsafeTarget";
}

/**
 * Refuses a profile of a child, a weight goal below the healthy range and a loss that is too
 * fast. The Settings page says the same beside the field; this holds for every other way in.
 */
export function assertSafe(p: Pick<Profile, "birthDate" | "goal" | "heightCm" | "lossRatePct">): void {
  if (!isAdult(p.birthDate)) throw new UnsafeTarget(ADULTS_ONLY);
  const floor = Math.ceil(BMI_FLOOR * (p.heightCm / 100) ** 2 * 10) / 10;
  if (p.goal && p.goal.weightLowKg < floor)
    throw new UnsafeTarget(`A goal under ${floor} kg is below the healthy range for this height.`);
  if (p.lossRatePct.max > LOSS_MAX_PCT)
    throw new UnsafeTarget(`A loss of more than ${LOSS_MAX_PCT}% of body weight a week is too fast.`);
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

function knownZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * The profile, every field optional: a save may hold some fields or all. Fields the portal does
 * not know are dropped. The ranges are wide; the Settings page asks for narrower ones.
 */
export const profileFields = z
  .object({
    name: z.string().trim().min(1).max(40),
    sex: z.enum(["male", "female"]),
    birthDate: isoDate,
    heightCm: z.number().min(100).max(230),
    timeZone: z.string().min(1).max(64).refine(knownZone, "not a time zone"),
    bmiBands: z.enum(["standard", "lower"]),
    sleepNeedH: z.number().min(3).max(14),
    bedtime: clock,
    wakeTime: clock,
    stepGoal: z.number().min(0).max(100_000),
    workdays: z.array(z.number().int().min(0).max(6)).max(7),
    weekly: z.record(z.string().regex(/^[0-6]$/), z.enum(["gym", "run", "optional-run", "rest"])),
    goal: z
      .object({
        weightLowKg: z.number().min(20).max(400),
        weightHighKg: z.number().min(20).max(400),
        label: z.string().max(200),
      })
      .refine((g) => g.weightLowKg <= g.weightHighKg, "the low end of the goal is above its high end")
      .nullable(),
    lossRatePct: z
      .object({ min: z.number().min(0).max(5), max: z.number().min(0).max(5) })
      .refine((r) => r.min <= r.max, "the lowest rate is above the highest"),
    plannedIntakeKcal: z.number().min(0).max(20_000).nullable(),
    phases: z
      .array(
        z
          .object({
            start: isoDate,
            end: isoDate,
            kind: z.enum(["cut", "maintenance", "build"]),
            label: z.string().max(200),
          })
          .refine((p) => p.start <= p.end, "the phase ends before it starts"),
      )
      .max(100),
    hrMaxOverride: z.number().min(60).max(260).nullable(),
    email: z.string().trim().toLowerCase().max(254),
  })
  .partial();

/** A tape measurement as the form sends it. */
export const measurementInput = z.object({
  date: isoDate,
  site: z.enum([
    "waist-mid",
    "waist",
    "stomach",
    "hip",
    "chest",
    "arm-left",
    "arm-right",
    "thigh-left",
    "thigh-right",
    "neck",
  ]),
  cm: z.number().min(10).max(300),
});

/** A blood test as the form sends it: the day, where it was done, and its results. */
export const labInput = z.object({
  date: isoDate,
  source: z.string().trim().max(200),
  results: z
    .array(
      z
        .object({
          test: z.string().trim().min(1).max(200),
          value: z.number(),
          unit: z.string().trim().max(50),
          low: z.number().nullable(),
          high: z.number().nullable(),
        })
        .refine(
          (r) => r.low === null || r.high === null || r.low <= r.high,
          "the low end of the normal range is above its high end",
        ),
    )
    .min(1)
    .max(200),
});

const id = z.string().min(1).max(200);
const maybe = z.number().nullable();

/** The three kinds of record as they are stored. Fields a later version adds are kept as they come. */
export const recordSchemas = {
  measurement: measurementInput.extend({ id, source: z.string().max(200) }).loose(),
  scan: z
    .object({
      id,
      date: isoDate,
      device: z.string().max(200),
      weightKg: z.number().min(10).max(500),
      fatPct: maybe,
      fatKg: maybe,
      muscleKg: maybe,
      visceral: maybe,
      bmrKcal: maybe,
      ecwRatio: maybe,
      phaseAngle: maybe,
    })
    .loose(),
  lab: z
    .object({
      id,
      date: isoDate,
      source: z.string().max(200),
      results: z
        .array(
          z
            .object({
              test: z.string().min(1).max(200),
              value: maybe,
              text: z.string().max(1000).optional(),
              unit: z.string().max(50),
              low: maybe,
              high: maybe,
              panel: z.string().max(100),
            })
            .loose()
            .refine(
              (r) => r.low === null || r.high === null || r.low <= r.high,
              "the low end of the normal range is above its high end",
            ),
        )
        .max(2000),
      comments: z.record(z.string(), z.string().max(5000)),
      notTested: z.array(z.string().max(300)).max(500),
      questions: z.array(z.string().max(2000)).max(200),
    })
    .loose(),
} as const;

export type RecordKind = keyof typeof recordSchemas;

/** One record of an export file: its place in the store, and the record itself, which must agree. */
const exportedRecord = z
  .object({
    id,
    kind: z.enum(["lab", "scan", "measurement"]),
    date: isoDate,
    json: z.record(z.string(), z.unknown()),
  })
  .superRefine((r, ctx) => {
    const checked = recordSchemas[r.kind].safeParse(r.json);
    if (!checked.success) {
      for (const issue of checked.error.issues)
        ctx.addIssue({ code: "custom", message: issue.message, path: ["json", ...issue.path] });
      return;
    }
    if (checked.data.id !== r.id)
      ctx.addIssue({ code: "custom", message: "the record has another id", path: ["id"] });
    if (checked.data.date !== r.date)
      ctx.addIssue({ code: "custom", message: "the record has another date", path: ["date"] });
  });

/** An export file as `/api/import` takes it. */
export const exportFile = z.object({
  // The second name is what files of an earlier version carry; they are still taken.
  format: z.enum(["dincharya-export", "health-portal-export"]),
  version: z.literal(1),
  /** The person the file was made from. */
  person: z.string().min(1).max(40),
  profile: profileFields.optional(),
  records: z.array(exportedRecord).max(5000).optional(),
});
