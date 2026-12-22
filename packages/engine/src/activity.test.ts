import { describe, expect, it } from "vitest";
import { activityMinutes, budget, cumulativeByHour, dayMinutes, movement, usualByHour } from "./activity.ts";
import { aboveMedian, type Exposure, findPatterns, type Outcome } from "./patterns.ts";
import { addDays } from "./time.ts";
import { loadSeries, monotony, sessions, weekPlan } from "./training.ts";
import { DEFAULT_PROFILE, hrMinutes, type MinuteHr, type Sleep, type Span, type Workout } from "./types.ts";

const DAY = "2026-11-02";
const T0 = Date.parse(`${DAY}T00:00:00Z`) / 1000;
const off0 = () => 0;
const span = (min: number, lenMin: number, v: number): Span => ({
  start: T0 + min * 60,
  end: T0 + (min + lenMin) * 60,
  off: 0,
  v,
});
const hrFor = (from: number, to: number, bpm = 70): MinuteHr[] =>
  Array.from({ length: to - from }, (_, i) => ({ t: T0 + (from + i) * 60, off: 0, bpm, n: 1 }));
const sleepOf = (fromMin: number, toMin: number): Sleep => ({
  id: "s",
  start: T0 + fromMin * 60,
  end: T0 + toMin * 60,
  startOff: 0,
  endOff: 0,
  asleepMin: null,
  nap: false,
  main: true,
  stages: [],
});
const workoutOf = (fromMin: number, toMin: number, extra: Partial<Workout> = {}): Workout => ({
  id: "w",
  start: T0 + fromMin * 60,
  end: T0 + toMin * 60,
  off: 0,
  type: "RUNNING",
  label: "Run",
  distanceM: null,
  activeSec: null,
  source: "x",
  ...extra,
});

function build(opts: { steps?: Span[]; sleeps?: Sleep[]; workouts?: Workout[]; hr?: MinuteHr[] }) {
  const m = dayMinutes(
    DAY,
    DAY,
    {
      steps: opts.steps ?? [],
      sleeps: opts.sleeps ?? [],
      workouts: opts.workouts ?? [],
      hr: hrMinutes(opts.hr ?? []),
    },
    off0,
  );
  const dm = m.get(DAY);
  if (!dm) throw new Error("no day");
  return dm;
}

describe("day minutes", () => {
  it("spreads a coarse span evenly and marks it as not fine", () => {
    const dm = build({ steps: [span(600, 10, 500), span(700, 1, 110)] });
    expect(dm.steps[600]).toBeCloseTo(50);
    expect(dm.steps[609]).toBeCloseTo(50);
    expect(dm.fine[600]).toBe(0);
    expect(dm.steps[700]).toBe(110);
    expect(dm.fine[700]).toBe(1);
  });

  it("marks sleep, workouts and heart rate, and awake stages are not sleep", () => {
    const s = sleepOf(0, 420);
    s.stages = [{ start: T0 + 100 * 60, end: T0 + 110 * 60, type: "AWAKE" }];
    const dm = build({ sleeps: [s], workouts: [workoutOf(1080, 1110)], hr: hrFor(0, 1440) });
    expect(dm.asleep[50]).toBe(1);
    expect(dm.asleep[105]).toBe(0);
    expect(dm.asleep[430]).toBe(0);
    expect(dm.workout[1090]).toBe(1);
    expect(dm.hr[1090]).toBe(70);
  });

  it("files steps by the clock they were made on, as the day's total is", () => {
    // Arrange: 100 steps at 00:15 in India, for a person whose other data is on London time.
    const at = T0 + 86_400 - 5.5 * 3600 + 900;
    const steps = [{ start: at, end: at + 60, off: 5.5 * 3600, v: 100 }];

    // Act
    const m = dayMinutes(DAY, addDays(DAY, 1), { steps, sleeps: [], workouts: [], hr: hrMinutes([]) }, off0);

    // Assert
    expect(m.get(addDays(DAY, 1))?.steps[15]).toBe(100);
    expect(m.get(DAY)?.steps.every((v) => v === 0)).toBe(true);
  });

  it("adds the steps of an hour the clock gives twice, and takes no pace from it", () => {
    // Arrange: the clocks go back at 02:00. 60 steps in the minute of 01:30, on both turns.
    const back = (t: number) => (t < T0 + 3600 ? 3600 : 0);
    const minute = (at: number, v: number): Span => ({ start: at, end: at + 60, off: back(at), v });
    const steps = [minute(T0 + 1800, 60), minute(T0 + 5400, 60), minute(T0 + 7200, 60)];

    // Act
    const dm = dayMinutes(DAY, DAY, { steps, sleeps: [], workouts: [], hr: hrMinutes([]) }, back).get(DAY);

    // Assert: the day has all its steps, and a slow walk is not read as 120 steps a minute.
    expect([dm?.steps[90], dm?.fine[90]]).toEqual([120, 0]);
    expect([dm?.steps[120], dm?.fine[120]]).toEqual([60, 1]);
    expect(movement(dm as NonNullable<typeof dm>)).toMatchObject({ steps: 180, brisk: 0 });
  });

  it("splits a span across midnight between two days", () => {
    const m = dayMinutes(
      DAY,
      addDays(DAY, 1),
      { steps: [span(1435, 10, 100)], sleeps: [], workouts: [], hr: hrMinutes([]) },
      off0,
    );
    const sum = (d: string) => Array.from(m.get(d)?.steps ?? []).reduce((a, b) => a + b, 0);
    expect(sum(DAY)).toBeCloseTo(50);
    expect(sum(addDays(DAY, 1))).toBeCloseTo(50);
  });

  it("uses the local offset for the day boundary", () => {
    const m = dayMinutes(
      DAY,
      DAY,
      {
        steps: [{ start: T0 - 1800, end: T0 - 1740, off: 3600, v: 60 }],
        sleeps: [],
        workouts: [],
        hr: hrMinutes([]),
      },
      () => 3600,
    );
    expect(m.get(DAY)?.steps[30]).toBe(60);
  });
});

describe("movement", () => {
  it("counts brisk and vigorous minutes and the peak 30 from fine minutes only", () => {
    const steps = [
      ...Array.from({ length: 20 }, (_, i) => span(600 + i, 1, 105)),
      ...Array.from({ length: 12 }, (_, i) => span(700 + i, 1, 140)),
      span(900, 10, 1300),
    ];
    const mv = movement(build({ steps }));
    expect(mv.brisk).toBe(32);
    expect(mv.vigorous).toBe(12);
    expect(mv.peak30).toBeCloseTo((12 * 140 + 18 * 105) / 30);
    expect(mv.steps).toBeCloseTo(20 * 105 + 12 * 140 + 1300);
    expect(movement(build({ steps: [span(900, 10, 1300)] })).brisk).toBeNull();
  });

  it("measures still time and the longest still stretch while worn and awake", () => {
    const steps = [span(600, 1, 20), span(601, 1, 20)];
    const mv = movement(build({ sleeps: [sleepOf(0, 480)], hr: hrFor(480, 1440), steps }));
    expect(mv.wear).toBe(1);
    expect(mv.still).toBe(960 - 2);
    expect(mv.longestStill).toBe(1440 - 602);
    expect(mv.stillBouts30).toBe(2);
  });

  it("does not report stillness when the tracker was mostly off, and can stop at the minutes so far", () => {
    expect(movement(build({ hr: hrFor(600, 700) })).still).toBeNull();
    const sofar = movement(build({ hr: hrFor(0, 600) }), 600);
    expect(sofar.wear).toBe(1);
    expect(sofar.still).toBe(600);
  });

  it("accumulates steps by hour and finds a usual day", () => {
    const dm = build({ steps: [span(60, 1, 100), span(130, 1, 50)] });
    const c = cumulativeByHour(dm);
    expect(c[0]).toBe(0);
    expect(c[1]).toBe(100);
    expect(c[2]).toBe(150);
    expect(c[23]).toBe(150);
    const many = new Map<string, ReturnType<typeof build>>();
    for (let i = 1; i <= 28; i++) {
      const d = addDays(DAY, -i);
      const t = Date.parse(`${d}T00:00:00Z`) / 1000;
      const m = dayMinutes(
        d,
        d,
        {
          steps: [{ start: t + 3600, end: t + 3660, off: 0, v: 1000 + i }],
          sleeps: [],
          workouts: [],
          hr: hrMinutes([]),
        },
        off0,
      );
      many.set(d, m.get(d) as ReturnType<typeof build>);
    }
    const usual = usualByHour(many, DAY, [0, 1, 2, 3, 4]);
    expect(usual?.[0]).toBe(0);
    expect(usual?.[5]).toBeGreaterThan(1000);
    expect(usualByHour(new Map(), DAY, [0, 1, 2, 3, 4])).toBeNull();
  });

  it("counts activity minutes from cadence and from heart rate inside workouts, once each", () => {
    const steps = [
      ...Array.from({ length: 10 }, (_, i) => span(600 + i, 1, 110)),
      ...Array.from({ length: 5 }, (_, i) => span(1080 + i, 1, 140)),
    ];
    const dm = build({
      steps,
      workouts: [workoutOf(1080, 1100)],
      hr: [...hrFor(1080, 1090, 150), ...hrFor(1090, 1100, 110)],
    });
    const am = activityMinutes(dm, 50, 190, 30);
    expect(am.vigorous).toBe(10);
    expect(am.moderate).toBe(10 + 10);
    expect(activityMinutes(dm, null, null, 30)).toEqual({ moderate: 10, vigorous: 5 });
    expect(activityMinutes(dm, null, null, 65).vigorous).toBe(0);
  });

  it("closes the day as a 1,440-minute budget", () => {
    const dm = build({
      sleeps: [sleepOf(0, 420)],
      workouts: [workoutOf(1080, 1110)],
      hr: hrFor(420, 1380),
      steps: [span(600, 1, 120), span(610, 1, 30)],
    });
    const b = budget(dm);
    expect(b).toEqual({ asleep: 420, workout: 30, brisk: 1, light: 1, still: 960 - 30 - 2, unknown: 60 });
    expect(Object.values(b).reduce((a, x) => a + x, 0)).toBe(1440);
    expect(Object.values(budget(dm, 600)).reduce((a, x) => a + x, 0)).toBe(600);
  });
});

describe("training", () => {
  const lim = { rest: 50, max: 190, maxSource: "formula" as const, observedMax: null };

  it("scores cardio sessions and leaves strength unscored", () => {
    const run = workoutOf(600, 630, { id: "run", distanceM: 5000 });
    const gym = workoutOf(700, 740, { id: "gym", type: "STRENGTH_TRAINING" });
    const hr = hrMinutes([...hrFor(600, 630, 150), ...hrFor(700, 740, 110)]);
    const ss = sessions([run, gym], hr, new Map(), lim, "male");
    expect(ss[0]).toMatchObject({
      cls: "run",
      date: DAY,
      startMin: 600,
      minutes: 30,
      distanceKm: 5,
      meanHr: 150,
    });
    expect(ss[0]?.load).toBeCloseTo(30 * (100 / 140) * 0.64 * Math.exp(1.92 * (100 / 140)), 3);
    expect(ss[0]?.zones).toEqual([0, 0, 30, 0, 0]);
    expect(ss[0]?.efficiency).toBeCloseTo(5000 / 30 / 150);
    expect(ss[1]).toMatchObject({ cls: "strength", load: null, efficiency: null });
    expect(sessions([run], hrMinutes([]), new Map(), lim, "male")[0]).toMatchObject({
      meanHr: null,
      load: null,
      zones: null,
    });
    expect(sessions([run], hr, new Map(), null, "male")[0]?.load).toBeNull();
  });

  it("builds fitness, fatigue and form, with rest days as zero", () => {
    const ls = loadSeries(new Map([[DAY, 42]]), DAY, addDays(DAY, 2));
    expect(ls.get(DAY)).toMatchObject({ load: 42, fitness: 1, fatigue: 6, form: 0 });
    expect(ls.get(addDays(DAY, 1))?.form).toBeCloseTo(1 - 6);
    expect(ls.get(addDays(DAY, 1))?.fitness).toBeCloseTo(1 - 1 / 42);
    expect(ls.size).toBe(3);
  });

  it("computes monotony and strain over seven days", () => {
    const even = new Map(
      Array.from({ length: 7 }, (_, i) => [addDays(DAY, -i), 40 + (i % 2)] as [string, number]),
    );
    expect(monotony(even, DAY)?.monotony).toBeGreaterThan(10);
    expect(monotony(new Map([[DAY, 70]]), DAY)?.monotony).toBeCloseTo(
      10 / Math.sqrt((6 * 100 + 3600) / 6),
      5,
    );
    expect(monotony(new Map(), DAY)).toBeNull();
  });

  it("compares the week's plan with what was done", () => {
    const profile = {
      ...DEFAULT_PROFILE,
      weekly: { 0: "rest", 1: "gym", 2: "optional-run", 3: "gym", 4: "rest", 5: "gym", 6: "run" } as const,
    };
    const mk = (date: string, cls: "strength" | "run" | "walk", minutes = 30) => ({
      id: date + cls,
      date,
      startMin: 600,
      minutes,
      type: "X",
      label: "x",
      cls,
      distanceKm: null,
      meanHr: null,
      peakHr: null,
      load: null,
      zones: null,
      efficiency: null,
      source: "x",
      vigorousMin: null,
      trackerMeanHr: null,
      trackerVigorousMin: null,
    });
    const all = [
      mk("2026-11-03", "strength"),
      mk("2026-11-08", "run"),
      mk("2026-11-04", "walk"),
      mk("2026-11-05", "strength", 5),
    ];
    const wp = weekPlan(profile, all, "2026-11-05");
    expect(wp.week).toBe("2026-11-02");
    expect(wp.planned).toEqual({ gym: 3, run: 1, optionalRun: 1 });
    // As it stood on the 5th: the run on the 8th has not happened yet.
    expect(wp.done).toEqual({ gym: 1, run: 0, other: 0 });
    expect(wp.days[1]).toMatchObject({ planned: "gym", done: ["strength"] });
    expect(weekPlan(profile, all, "2026-11-08").done).toEqual({ gym: 1, run: 1, other: 0 });
  });
});

describe("patterns", () => {
  const D0 = "2026-09-01";
  const dates = Array.from({ length: 60 }, (_, i) => addDays(D0, i));
  const exposure: Exposure = {
    key: "late",
    label: "a late workout",
    days: new Map(dates.map((d, i) => [d, i % 3 === 0])),
  };
  const noise = (i: number) => ((i * 37) % 11) / 10 - 0.5;

  it("finds a real effect, states it with its interval, and labels the direction", () => {
    const outcome: Outcome = {
      key: "shr",
      label: "sleeping heart rate that night",
      unit: "bpm",
      lag: 1,
      digits: 1,
      better: -1,
      values: new Map(dates.map((d, i) => [addDays(d, 1), 55 + (i % 3 === 0 ? 3 : 0) + noise(i)])),
    };
    const r = findPatterns([exposure], [outcome], [["late", "shr"]]);
    expect(r.tested).toBe(1);
    expect(r.findings).toHaveLength(1);
    const f = r.findings[0];
    expect(f?.goodOrBad).toBe("worse");
    expect(f?.effect.diff).toBeCloseTo(3, 0);
    expect(f?.sentence).toMatch(
      /^On days with a late workout, sleeping heart rate that night was 3\.\d bpm higher on average \(5\d\.\d against 5\d\.\d; 95% interval of the difference/,
    );
    expect(f?.q).toBeLessThan(0.01);
  });

  it("stays silent on noise and watches questions with too few days", () => {
    const flat: Outcome = {
      key: "x",
      label: "x",
      unit: "u",
      lag: 0,
      digits: 1,
      better: 0,
      values: new Map(dates.map((d, i) => [d, 50 + noise(i)])),
    };
    expect(findPatterns([exposure], [flat], [["late", "x"]]).findings).toEqual([]);
    const rare: Exposure = {
      key: "rare",
      label: "a rare thing",
      days: new Map(dates.map((d, i) => [d, i < 3])),
    };
    const r = findPatterns(
      [rare],
      [flat],
      [
        ["rare", "x"],
        ["missing", "x"],
      ],
    );
    expect(r.tested).toBe(0);
    expect(r.watching).toEqual([{ exposure: "a rare thing", outcome: "x", nYes: 3, nNo: 57 }]);
  });

  it("uses plural and custom words", () => {
    const steps: Outcome = {
      key: "steps",
      label: "steps that day",
      unit: "steps",
      lag: 0,
      digits: 0,
      better: 1,
      plural: true,
      values: new Map(dates.map((d, i) => [d, 8000 + (i % 3 === 0 ? 3000 : 0) + noise(i) * 400])),
    };
    const s = findPatterns([exposure], [steps], [["late", "steps"]]).findings[0]?.sentence ?? "";
    expect(s).toMatch(/steps that day were [23],\d{3} higher on average \(1\d,\d{3} against [78],\d{3}/);
    const bed: Outcome = {
      ...steps,
      key: "bed",
      label: "bedtime that night",
      unit: "h",
      digits: 1,
      plural: false,
      words: ["later", "earlier"],
      values: new Map(dates.map((d, i) => [d, 13 - (i % 3 === 0 ? 1 : 0) + noise(i) * 0.2])),
    };
    expect(findPatterns([exposure], [bed], [["late", "bed"]]).findings[0]?.sentence).toContain(
      "was 1 h 01 earlier on average",
    );
  });

  it("splits days at the median", () => {
    expect(aboveMedian(new Map(dates.slice(0, 10).map((d, i) => [d, i])))).toBeNull();
    const m = aboveMedian(new Map(dates.slice(0, 20).map((d, i) => [d, i])));
    expect([...(m?.values() ?? [])].filter(Boolean)).toHaveLength(10);
  });
});
