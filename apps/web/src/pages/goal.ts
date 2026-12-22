import type { Profile } from "@dincharya/engine";

type Goal = NonNullable<Profile["goal"]>;

/**
 * The weight goal from the two text fields. Both empty: no goal. One filled: that single weight.
 * Two filled: the range between them, in either order.
 */
export function goalFrom(a: string, b: string, label: string): { goal: Goal | null } | { error: string } {
  const texts = [a, b].map((t) => t.trim()).filter(Boolean);
  if (!texts.length) return { goal: null };
  const kg = texts.map(Number);
  if (kg.some((v) => !Number.isFinite(v) || v < 30 || v > 250))
    return { error: "A goal weight must be between 30 and 250 kg." };
  return { goal: { weightLowKg: Math.min(...kg), weightHighKg: Math.max(...kg), label } };
}

/** The lowest healthy body-mass index: the same edge in both sets of bands. */
const BMI_FLOOR = 18.5;

/** The lowest weight that is still healthy at this height, in kilograms with one decimal. */
export const healthyFrom = (heightCm: number): number =>
  Math.ceil(BMI_FLOOR * (heightCm / 100) ** 2 * 10) / 10;
