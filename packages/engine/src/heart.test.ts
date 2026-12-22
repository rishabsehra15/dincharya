import { describe, expect, it } from "vitest";
import {
  classify,
  dedupeWorkouts,
  hrLimits,
  lowerBound,
  minuteMedians,
  minutesIn,
  peak30s,
  reserveFraction,
  sleepingHr,
  tanakaMax,
  trimp,
  zoneFloors,
  zoneMinutes,
} from "./heart.ts";
import { type HrMinutes, hrMinutes, type Sample, type Sleep, type Workout } from "./types.ts";

const mins = (start: number, bpms: number[], step = 60): HrMinutes =>
  hrMinutes(bpms.map((bpm, i) => ({ t: start + i * step, off: 0, bpm, n: 1 })));
const sleep = (start: number, end: number): Sleep => ({
  id: "s",
  start,
  end,
  startOff: 0,
  endOff: 0,
  asleepMin: null,
  nap: false,
  main: true,
  stages: [],
});
const workout = (id: string, start: number, end: number, extra: Partial<Workout> = {}): Workout => ({
  id,
  start,
  end,
  off: 0,
  type: "RUNNING",
  label: "Run",
  distanceM: null,
  activeSec: null,
  source: "x",
  ...extra,
});

describe("minute medians", () => {
  it("takes the median of each minute, so one spike is dropped", () => {
    const samples: Sample[] = [
      { t: 600, off: 0, v: 60 },
      { t: 620, off: 0, v: 180 },
      { t: 640, off: 0, v: 62 },
      { t: 661, off: 3600, v: 70 },
    ];
    expect(minuteMedians(samples)).toEqual([
      { t: 600, off: 0, bpm: 62, n: 3 },
      { t: 660, off: 3600, bpm: 70, n: 1 },
    ]);
  });

  it("finds ranges by binary search", () => {
    const m = mins(0, [1, 2, 3, 4, 5]);
    expect(lowerBound(m, 120)).toBe(2);
    expect(lowerBound(m, 121)).toBe(3);
    expect(minutesIn(m, 60, 180).map((x) => x.bpm)).toEqual([2, 3]);
  });

  it("keeps every number of the minutes when they are held as columns", () => {
    // Arrange: minutes with fractions, a negative offset and a time before 1970.
    const rows = [
      { t: -30.5, off: -18_000, bpm: 48.25, n: 3 },
      { t: 1_795_780_800, off: 3600, bpm: 61.5, n: 12 },
      { t: 1_795_780_860, off: 0, bpm: 190, n: 1 },
    ];

    // Act
    const cols = hrMinutes(rows);

    // Assert: a range read gives back the same rows, and an empty set is empty.
    expect(cols.length).toBe(3);
    expect(minutesIn(cols, -100, 2e9)).toEqual(rows);
    expect(minutesIn(cols, 0, 1_795_780_860)).toEqual([rows[1]]);
    expect(lowerBound(hrMinutes([]), 5)).toBe(0);
    expect(minutesIn(hrMinutes([]), 0, 10)).toEqual([]);
  });
});

describe("sleeping heart rate", () => {
  it("gives the mean and the lowest 30-minute and 2-hour windows", () => {
    const m = mins(0, [...Array(120).fill(60), ...Array(120).fill(50), ...Array(60).fill(56)]);
    const r = sleepingHr(m, sleep(0, 300 * 60));
    expect(r?.mean).toBeCloseTo(55.2);
    expect(r?.low30).toBeCloseTo(50);
    expect(r?.low2h).toBeCloseTo(50);
    expect(r?.n).toBe(300);
  });

  it("measures windows in time, so sparse data still works", () => {
    const m = mins(0, [...Array(12).fill(60), ...Array(12).fill(50)], 300);
    const r = sleepingHr(m, sleep(0, 7200));
    expect(r?.mean).toBeCloseTo(55);
    expect(r?.low30).toBeCloseTo(50);
    expect(r?.low2h).toBeCloseTo(55);
  });

  it("needs 12 minutes with data, and windows dense enough", () => {
    expect(sleepingHr(mins(0, Array(11).fill(50)), sleep(0, 3600))).toBeNull();
    const sparse = sleepingHr(mins(0, Array(12).fill(55), 600), sleep(0, 7200));
    expect(sparse).toMatchObject({ mean: 55, low30: null, low2h: null });
  });

  it("ignores windows that run past the end of the sleep", () => {
    const m = mins(0, [...Array(55).fill(60), ...Array(5).fill(40)]);
    expect(sleepingHr(m, sleep(0, 3600))?.low30).toBeCloseTo((25 * 60 + 5 * 40) / 30);
  });
});

describe("load and zones", () => {
  it("computes Banister TRIMP with the sex constants", () => {
    expect(trimp([{ bpm: 180 }], 50, 180, "male")).toBeCloseTo(0.64 * Math.exp(1.92));
    expect(trimp([{ bpm: 180 }], 50, 180, "female")).toBeCloseTo(0.86 * Math.exp(1.67));
    expect(trimp([{ bpm: 50 }, { bpm: 40 }], 50, 180, "male")).toBe(0);
    expect(trimp([{ bpm: 250 }], 50, 180, "male")).toBeCloseTo(0.64 * Math.exp(1.92));
    expect(reserveFraction(115, 50, 180)).toBeCloseTo(0.5);
  });

  it("counts zone minutes on heart-rate reserve", () => {
    const m = [49, 50, 65, 79, 80, 95, 100].map((v) => ({ bpm: 50 + v }));
    expect(zoneMinutes(m, 50, 150)).toEqual([1, 1, 1, 1, 2]);
    expect(zoneFloors(50, 150)).toEqual([100, 110, 120, 130, 140]);
  });
});

describe("maximum heart rate", () => {
  const ramp = (t0: number, vs: number[]): Sample[] => vs.map((v, i) => ({ t: t0 + i * 3, off: 0, v }));

  it("takes the highest 30-second mean and drops optical spikes", () => {
    const steady = ramp(0, Array(40).fill(170));
    expect(peak30s(steady)).toBeCloseTo(170);
    const spiked = ramp(0, [...Array(20).fill(150), 215, ...Array(20).fill(150)]);
    expect(peak30s(spiked)).toBeCloseTo(150);
    expect(peak30s(ramp(0, [150, 150]))).toBeNull();
  });

  it("uses a setting, then a confirmed observed peak above the formula, else Tanaka", () => {
    expect(tanakaMax(30)).toBe(187);
    expect(hrLimits([], [180], 30, null)).toBeNull();
    expect(hrLimits([52, 50, 51], [190, 189, 170], 30, null)).toMatchObject({
      rest: 51,
      max: 190,
      maxSource: "observed",
    });
    expect(hrLimits([50], [195, 181, 180], 30, null)).toMatchObject({
      max: 187,
      maxSource: "formula",
      observedMax: 181,
    });
    expect(hrLimits([50], [200], 30, null)).toMatchObject({
      max: 187,
      maxSource: "formula",
      observedMax: null,
    });
    expect(hrLimits([50], [], 30, 192)).toMatchObject({ max: 192, maxSource: "setting" });
  });

  it("uses the last seven nights for rest", () => {
    expect(hrLimits([70, 70, 70, 50, 50, 50, 50, 50, 50, 50], [], 30, null)?.rest).toBe(50);
  });
});

describe("workouts", () => {
  it("classifies by type", () => {
    expect(classify(workout("a", 0, 1, { type: "STRENGTH_TRAINING" }))).toBe("strength");
    expect(classify(workout("a", 0, 1, { type: "TRAIL_RUN" }))).toBe("run");
    expect(classify(workout("a", 0, 1, { type: "TREADMILL_WALK" }))).toBe("walk");
    expect(classify(workout("a", 0, 1, { type: "ROWING_MACHINE" }))).toBe("cardio");
  });

  it("counts a workout recorded by two devices once, keeping the one with distance", () => {
    const ws = [
      workout("watch", 0, 1800),
      workout("treadmill", 60, 1740, { distanceM: 4000 }),
      workout("next", 1800, 2400),
    ];
    expect(dedupeWorkouts(ws).map((w) => w.id)).toEqual(["treadmill", "next"]);
  });

  it("keeps workouts that only touch", () => {
    const ws = [workout("a", 0, 1800), workout("b", 1700, 3600)];
    expect(dedupeWorkouts(ws).map((w) => w.id)).toEqual(["a", "b"]);
  });
});
