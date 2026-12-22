/**
 * The wait of the regularity index is a count, as every other wait: the days of minute pairs the
 * index has, of the days it needs. The count comes from `regularity()` in sleep.ts, which is what
 * `sri()` itself judges by.
 */

import { describe, expect, it } from "vitest";
import { analyse } from "../analysis.ts";
import { fixture } from "../fixture.ts";
import { regularity, SRI_MIN_PAIR_DAYS, sri } from "../sleep.ts";
import type { Sleep } from "../types.ts";
import { regularityWait, sleepView } from "./sleep.ts";
import { todayView } from "./today.ts";

/** Nights from 23:00 to 07:00 that end on the given days of November 2026. */
const nightsEnding = (days: number[]): Sleep[] =>
  days.map((day) => {
    const end = Date.UTC(2026, 10, day, 7) / 1000;
    return {
      id: `n${day}`,
      start: end - 8 * 3600,
      end,
      startOff: 0,
      endOff: 0,
      asleepMin: 480,
      nap: false,
      main: true,
      stages: [],
    };
  });

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const person = (days: number) => analyse(fixture({ days }));

describe("regularity: what the index counts", () => {
  it("needs five days of minute pairs", () => {
    expect(SRI_MIN_PAIR_DAYS).toBe(5);
  });

  it("counts no day without sleep, and none for one night or two", () => {
    // Arrange, act and assert: the minutes after the last wake time are unknown, so two nights
    // in a row share 8 hours of pairs and not a whole day.
    expect(regularity([], "2026-11-14")).toEqual({ index: null, pairDays: 0 });
    expect(regularity(nightsEnding([1]), "2026-11-01")).toEqual({ index: null, pairDays: 0 });
    expect(regularity(nightsEnding([1, 2]), "2026-11-02")).toEqual({ index: null, pairDays: 0 });
  });

  it("counts one more day for each further night in a row, and gives the index at five", () => {
    for (let n = 3; n <= 6; n++) {
      // Act
      const r = regularity(nightsEnding(upTo(n)), `2026-11-0${n}`);

      // Assert
      expect(r, `${n} nights`).toEqual({ index: null, pairDays: n - 2 });
    }
    const seven = regularity(nightsEnding(upTo(7)), "2026-11-07");
    expect(seven.pairDays).toBe(5);
    expect(seven.index).toBeCloseTo(100, 5);
  });

  it("counts only days that follow a recorded day: nights with a gap between them pair nothing", () => {
    // Arrange: seven nights, every second day.
    const apart = nightsEnding([1, 3, 5, 7, 9, 11, 13]);

    // Act
    const r = regularity(apart, "2026-11-14");

    // Assert
    expect(r).toEqual({ index: null, pairDays: 0 });
  });

  it("adds up the days of two runs of nights, and loses the two days round a night that is missing", () => {
    // Arrange: three nights, a day without one, three nights.
    const runs = nightsEnding([1, 2, 3, 5, 6, 7]);

    // Act
    const r = regularity(runs, "2026-11-07");

    // Assert: days 1-2, 2-3 and 5-6 are whole pairs; the rest adds up to 10 hours.
    expect(r).toEqual({ index: null, pairDays: 3 });
    // Six nights in a row over the same days give one more.
    expect(regularity(nightsEnding(upTo(6)), "2026-11-07").pairDays).toBe(4);
  });

  it("gives the same index as sri()", () => {
    for (const n of [4, 7, 14]) {
      const sleeps = nightsEnding(upTo(n));
      const date = `2026-11-${String(n).padStart(2, "0")}`;
      expect(sri(sleeps, date)).toBe(regularity(sleeps, date).index);
    }
  });
});

describe("regularity: the wait in the views", () => {
  it("words the wait as a count of days in a row", () => {
    expect(regularityWait({ index: null, pairDays: 0 })).toBe("0 of 5 days in a row so far");
    expect(regularityWait({ index: null, pairDays: 4 })).toBe("4 of 5 days in a row so far");
  });

  it("states the wait on the Sleep page as that count, and null once the index is there", () => {
    for (let days = 1; days <= 16; days++) {
      // Arrange
      const a = person(days);
      const r = regularity(a.ds.sleeps, a.ds.date);

      // Act
      const m = sleepView(a).summary;

      // Assert
      const at = `${days} nights`;
      expect(m.sri, at).toBe(r.index);
      expect(m.sriWait, at).toBe(r.index === null ? `${r.pairDays} of 5 days in a row so far` : null);
      expect(m.sriWait, at).not.toBe("Needs more nights");
    }
  });

  it("counts up with the nights of the test person and ends at seven nights", () => {
    expect(sleepView(person(3)).summary.sriWait).toBe("1 of 5 days in a row so far");
    expect(sleepView(person(6)).summary.sriWait).toBe("4 of 5 days in a row so far");
    expect(sleepView(person(7)).summary).toMatchObject({ sriWait: null });
    expect(sleepView(person(7)).summary.sri).not.toBeNull();
  });

  it("gives Today the same wait as the Sleep page", () => {
    for (const days of [1, 3, 6, 7, 20]) {
      const a = person(days);
      expect(todayView(a).sleep.sriWait, `${days} nights`).toBe(sleepView(a).summary.sriWait);
    }
    expect(todayView(person(3)).sleep).toMatchObject({ sri: null, sriWait: "1 of 5 days in a row so far" });
  });
});
