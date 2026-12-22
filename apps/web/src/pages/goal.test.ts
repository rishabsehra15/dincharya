import { describe, expect, it } from "vitest";
import { goalFrom, healthyFrom } from "./goal.ts";

describe("goalFrom", () => {
  it("takes one weight as the goal, and two as a range in either order", () => {
    expect(goalFrom("55", "", "")).toEqual({ goal: { weightLowKg: 55, weightHighKg: 55, label: "" } });
    expect(goalFrom("", "55", "")).toEqual({ goal: { weightLowKg: 55, weightHighKg: 55, label: "" } });
    expect(goalFrom("71", "72", "Lean")).toEqual({
      goal: { weightLowKg: 71, weightHighKg: 72, label: "Lean" },
    });
    // "From 62 to 55" is how a person says it; the range is the same.
    expect(goalFrom("62", "55.5", "")).toEqual({ goal: { weightLowKg: 55.5, weightHighKg: 62, label: "" } });
  });

  it("means no goal when both fields are empty", () => {
    expect(goalFrom("", " ", "x")).toEqual({ goal: null });
  });

  it("refuses a weight that cannot be right", () => {
    for (const [a, b] of [
      ["5", ""],
      ["55", "5"],
      ["abc", ""],
      ["300", "60"],
    ])
      expect(goalFrom(a as string, b as string, "")).toEqual({
        error: "A goal weight must be between 30 and 250 kg.",
      });
  });
});

describe("healthyFrom", () => {
  it.each([
    [150, 41.7],
    [170, 53.5],
    [200, 74],
  ])("is the lowest weight with a body-mass index of 18.5 at %i cm: %d kg", (heightCm, kg) => {
    expect(healthyFrom(heightCm)).toBe(kg);
  });

  it("is never rounded to a weight that is under 18.5", () => {
    for (let cm = 100; cm <= 230; cm += 0.5) {
      const index = healthyFrom(cm) / (cm / 100) ** 2;
      expect(index, `${cm} cm`).toBeGreaterThanOrEqual(18.5 - 1e-9);
      // And never more than a tenth of a kilogram above it.
      expect((healthyFrom(cm) - 0.1) / (cm / 100) ** 2, `${cm} cm`).toBeLessThan(18.5);
    }
  });
});
