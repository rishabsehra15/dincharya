import { describe, expect, it } from "vitest";
import { analyse, anySource, primary } from "../analysis.ts";
import { fixture } from "../fixture.ts";
import { METHODS, method } from "../science.ts";
import { DEFAULT_PROFILE, deviceLabel, hrMinutes, type Profile } from "../types.ts";
import { bodyView } from "./body.ts";
import { heartView } from "./heart.ts";
import { homeView } from "./home.ts";
import { moveView } from "./move.ts";
import { patternsView } from "./patterns.ts";
import { recordView } from "./record.ts";
import { bridgeBands, MAX_PEOPLE, personTone } from "./shared.ts";
import { sleepView } from "./sleep.ts";
import { todayView } from "./today.ts";
import { mergeTogether, togetherPart, togetherView } from "./together.ts";
import { trainingView } from "./training.ts";
import { weekView } from "./week.ts";

const healthy = analyse(fixture());

describe("analysis", () => {
  it("derives nights, sleeping heart rate, limits and sessions", () => {
    expect(healthy.nights.size).toBe(60);
    expect(healthy.shr.get("2026-11-27")).toBeCloseTo(52, 0);
    expect(healthy.limits).toMatchObject({ maxSource: "formula", max: 186, observedMax: 175 });
    expect(healthy.limits?.rest).toBeCloseTo(52, 0);
    expect(healthy.sessions.filter((s) => s.cls === "strength").length).toBeGreaterThan(20);
    expect(healthy.sessions.find((s) => s.cls === "run")?.load).toBeGreaterThan(30);
    expect(healthy.strengthMin.get("2026-11-26")).toBe(45);
    expect(healthy.weightTrend.size).toBe(60);
  });

  it("keeps devices apart in baselines", () => {
    const rows = [
      { date: "2026-11-01", v: 70, src: "HEALTH_KIT" },
      { date: "2026-11-02", v: 40, src: "FITBIT" },
      { date: "2026-11-03", v: 41, src: "FITBIT" },
    ];
    expect([...primary(rows)]).toEqual([
      ["2026-11-02", 40],
      ["2026-11-03", 41],
    ]);
    expect([...anySource(rows)]).toEqual([
      ["2026-11-01", 70],
      ["2026-11-02", 40],
      ["2026-11-03", 41],
    ]);
    expect([...anySource([...rows, { date: "2026-11-02", v: 99, src: "HEALTH_KIT" }])][1]).toEqual([
      "2026-11-02",
      40,
    ]);
    expect([...primary(rows, "HEALTH_KIT")]).toEqual([["2026-11-01", 70]]);
    expect(primary([]).size).toBe(0);
    expect(anySource([]).size).toBe(0);
  });

  it("handles a person with no data at all", () => {
    const empty = analyse({
      ...fixture({ days: 1 }),
      hr: hrMinutes([]),
      steps: [],
      sleeps: [],
      workouts: [],
      weights: [],
      stepsDaily: new Map(),
      distanceDaily: new Map(),
      daily: { rhr: [], hrv: [], breathing: [], spo2: [], skinTemp: [], vo2: [] },
    });
    expect(todayView(empty).headroom.score).toBeNull();
    expect(sleepView(empty).ribbon).toEqual([]);
    expect(heartView(empty).limits).toBeNull();
    expect(trainingView(empty).sessions).toEqual([]);
    expect(bodyView(empty).weight.trend).toBeNull();
    expect(moveView(empty).steps.today).toBeNull();
    expect(patternsView(empty).findings).toEqual([]);
    expect(recordView(empty).labs).toEqual([]);
    expect(weekView(empty).checks.map((c) => c.key)).toContain("gym");
  });
});

describe("today", () => {
  it("scores a healthy, regular person near the top and says to train as planned", () => {
    const v = todayView(healthy);
    expect(v.headroom.score).toBeGreaterThanOrEqual(90);
    expect(v.headroom.verdict).toBe("go");
    expect(v.headroom.provisional).toBeNull();
    expect(v.chart.rows.map((r) => r.key)).toEqual(["shr", "hrv", "sleep", "breathing", "temp"]);
    expect(v.chart.rows[0]?.points).toHaveLength(14);
    expect(v.chart.rows[0]?.band).toMatch(/^Range \d+-\d+ bpm, 28 nights$/);
    expect(v.chart.rows[0]?.tracker).toBe("Test Band resting 56");
    expect(v.chart.rows[0]?.trackerWhat).toBe("resting heart rate");
    expect(v.chart.rows[0]?.points.at(-1)).toMatchObject({ t: 56, tBy: "Test Band" });
    expect(v.chart.rows[1]?.nights).toBe("context");
    expect(v.chart.rows[2]?.band).toBe("Target 8 h; short under 6 h 48");
    expect(v.isToday).toBe(true);
    expect(v.signals).toEqual({ counted: 3, of: 3 });
    expect(v.since).toEqual({ delta: 0, yesterday: 93, note: null });
    expect(v.calc).toEqual([
      "HRV: 100 of 100 (7-night mean 60 ms, range 58-62 ms), weight 40.",
      "Sleeping heart rate: 100 of 100 (at your normal), weight 35.",
      "Sleep: 72 of 100 (87 for 7 h 18 of 8 h, minus 15 for 8 h 54 short over 14 days), weight 25.",
      "Weighted mean of the parts counted: 93. Score 93.",
      "Yesterday 93.",
    ]);
    expect(v.day.toGoal).toBe(1922);
    expect(v.action).toBe("Planned rest day.");
    expect(v.why).toBe("Heart signals are in range. You slept 7 h 18 of the 8 h you need.");
    // The 00:00 to 07:30 window is shorter than the 8 h need, so the time that fits the need is named.
    expect(v.tonight).toBe("Asleep by 23:30");
    const roomy = todayView(analyse(fixture({ profile: { bedtime: "23:00" } })));
    expect(roomy.tonight).toBe("Bed by 23:00");
    expect(v.lastNight?.bed).toMatch(/^2[23]:\d\d$/);
    expect(v.plan.kind).toBe("rest");
    expect(v.day.steps).toBeGreaterThan(5000);
    expect(v.day.budget && Object.values(v.day.budget).reduce((a, b) => a + b, 0)).toBe(v.day.upTo);
    expect(v.weight.kgPerWeek).toBeGreaterThan(-0.75);
    expect(v.weight.kgPerWeek).toBeLessThan(-0.4);
  });

  it("alerts when sleeping heart rate rises for two nights with breathing and HRV against it", () => {
    const sick = todayView(analyse(fixture({ sickBpm: 7, sickNights: 2 })));
    expect(sick.headroom.alert).toBe(true);
    expect(sick.headroom.verdict).toBe("rest");
    expect(sick.headroom.score).toBeLessThanOrEqual(35);
    expect(sick.headroom.flags).toEqual(
      expect.arrayContaining(["rhr-high", "breathing-high", "strain-alert"]),
    );
    expect(sick.reasons[0]).toContain("two nights running");
    // Friday is a rest day in the plan as well.
    expect(sick.action).toBe("Rest today, as planned.");
    expect(sick.calc.at(-2)).toMatch(
      /minus 10 for breathing rate above its range, capped at 35 by the strain alert\. Score 35\.$/,
    );
    expect(sick.why).toBe("Sleeping heart rate is 7.0 bpm above normal, 4 bpm or more for 2 nights running.");
    expect(sick.chart.rows[0]?.points.at(-1)?.out).toBe("high");
  });

  it("says the night is missing, not that history is short, on a day with no night", () => {
    const full = fixture();
    const last = Math.max(...full.sleeps.map((x) => x.end));
    // A night that has not synced: no sleep record and none of the values the tracker makes from it.
    const daily = Object.fromEntries(
      Object.entries(full.daily).map(([k, v]) => [k, v.filter((d) => d.date !== full.date)]),
    ) as typeof full.daily;
    const noNight = { ...full, daily, sleeps: full.sleeps.filter((x) => x.end !== last) };
    const waiting = todayView(analyse(noNight));
    expect(waiting.lastNight).toBeNull();
    expect(waiting.headroom.score).toBeNull();
    expect(waiting.isToday).toBe(true);
    expect(waiting.why).toBe("Last night is not in yet.");
    // The same day looked at later is a past day with no night.
    const later = todayView(analyse({ ...noNight, now: noNight.now + 3 * 86_400 }));
    expect(later.isToday).toBe(false);
    expect(later.why).toBe("No night was recorded for this day.");
  });

  it("says the score is forming when history is short", () => {
    const young = todayView(analyse(fixture({ days: 4 })));
    expect(young.headroom.score).toBeNull();
    expect(young.headroom.forming.map((f) => f.key)).toEqual(["hrv", "rhr"]);
    expect(young.reasons.join(" ")).toContain("Range: 3 of 7 nights so far");
    expect(young.action).toBe("Planned rest day.");
    expect(young.why).toBe("Score: 3 of 7 nights so far.");
    expect(young.tonight).toBeNull();
    expect(young.signals).toEqual({ counted: 1, of: 3 });
    expect(young.since).toBeNull();
    expect(young.calc).toContain("HRV: 3 of 14 nights so far.");
  });

  it("treats an earlier date as a finished day, not as today", () => {
    const ds = fixture({});
    ds.date = "2026-11-26";
    const v = todayView(analyse(ds));
    expect(v.isToday).toBe(false);
    expect(v.day.upTo).toBe(1440);
    expect(moveView(analyse(ds)).live).toBe(false);
  });

  it("says what moved the score since yesterday", () => {
    const strained = todayView(analyse(fixture({ sickBpm: 4, sickNights: 1 })));
    // The reason line already names the sleeping heart rate, so the change is given without repeating it.
    expect(strained.why).toBe("Sleeping heart rate is 4.0 bpm above your normal.");
    expect(strained.since).toEqual({ delta: -34, yesterday: 93, note: null });
    // Here the reason is HRV, which is outside its range, but the score moved most because of the
    // sleeping heart rate: that is named.
    const mixed = todayView(analyse(fixture({ sickBpm: 2.4, sickNights: 1 })));
    expect(mixed.why).toBe("HRV is below your range.");
    expect(mixed.since).toEqual({ delta: -23, yesterday: 93, note: "Sleeping heart rate rose 2 bpm." });
    expect(mixed.calc.at(-1)).toBe("Yesterday 93. Sleeping heart rate rose 2 bpm.");
    // The first day the score exists has no yesterday to compare with.
    const first = todayView(analyse(fixture({ days: 8 })));
    expect(first.headroom.score).not.toBeNull();
    expect(first.since).toBeNull();
  });

  it("turns the verdict into the day's action and names the weakest signal", () => {
    const every = (kind: "gym" | "run") => ({
      weekly: { 0: kind, 1: kind, 2: kind, 3: kind, 4: kind, 5: kind, 6: kind },
    });
    expect(todayView(analyse(fixture({ profile: every("gym") }))).action).toBe("Gym as planned.");
    const strained = todayView(analyse(fixture({ sickBpm: 4, sickNights: 1, profile: every("run") })));
    expect(strained.headroom.verdict).toBe("easy");
    expect(strained.action).toBe("Walk, or jog very easy.");
    expect(strained.why).toBe("Sleeping heart rate is 4.0 bpm above your normal.");
    expect(strained.calc[1]).toBe("Sleeping heart rate: 46 of 100 (4.0 bpm above your normal), weight 35.");
    const tired = todayView(analyse(fixture({ profile: { sleepNeedH: 10 } })));
    expect(tired.headroom.verdict).toBe("steady");
    expect(tired.why).toBe("You slept 7 h 18 of the 10 h you need.");
  });
});

describe("a heart signal outside its range", () => {
  const CYCLE = / The second half of a menstrual cycle can do this too\.$/;
  const strained = (profile: Partial<Profile>, who?: string) =>
    todayView(analyse(fixture({ sickBpm: 4, sickNights: 1, profile })), who).why;
  const ill = (profile: Partial<Profile>) =>
    todayView(analyse(fixture({ sickBpm: 7, sickNights: 2, profile }))).why;

  it("names the menstrual cycle as a cause on a woman's own page", () => {
    expect(strained({ sex: "female" })).toMatch(CYCLE);
    expect(ill({ sex: "female" })).toMatch(CYCLE);
  });

  it("says nothing of it to a man, after 55, or on the page of several people", () => {
    expect(strained({ sex: "male" })).not.toMatch(CYCLE);
    expect(strained({ sex: "female", birthDate: "1966-05-20" })).not.toMatch(CYCLE);
    expect(strained({ sex: "female" }, "Maya")).not.toMatch(CYCLE);
  });

  it("says nothing of it when every signal is in range", () => {
    expect(todayView(analyse(fixture({ profile: { sex: "female" } }))).why).not.toMatch(CYCLE);
  });
});

describe("section views", () => {
  it("sleep: ribbon, regularity and weekday table", () => {
    const v = sleepView(healthy);
    expect(v.ribbon).toHaveLength(28);
    expect(v.ribbon[0]?.start).toBeGreaterThan(300);
    expect(v.summary.asleep7).toBeGreaterThan(6.5);
    expect(v.summary.sri).toBeGreaterThan(70);
    expect(v.summary.socialJetlagMin).toBeCloseTo(60, -1);
    // The usual bedtime is after the sleep plan's 23:30.
    expect(v.summary.bedVsTarget).toBeGreaterThan(0);
    expect(v.byWeekday).toHaveLength(7);
    expect(v.charts.map((c) => c.id)).toEqual(["asleep", "timing"]);
  });

  it("sleep: draws awake spans of five minutes or more and drops shorter ones", () => {
    const ds = fixture({ days: 20 });
    const last = ds.sleeps.at(-1);
    if (!last) throw new Error("fixture has no sleep");
    last.stages = [
      { start: last.start + 3600, end: last.start + 3600 + 120, type: "AWAKE" },
      { start: last.start + 7200, end: last.start + 7200 + 600, type: "AWAKE" },
      { start: last.start + 7200, end: last.start + 7200 + 600, type: "AWAKE" },
    ];
    const night = sleepView(analyse(ds)).ribbon.at(-1);
    expect(night?.awake).toHaveLength(1);
    expect((night?.awake[0]?.[1] ?? 0) - (night?.awake[0]?.[0] ?? 0)).toBeCloseTo(10);
  });

  it("heart: medians, fitness bucket and zones", () => {
    const v = heartView(healthy);
    expect(v.resting.median28).toBeCloseTo(52, 0);
    expect(v.resting.change).toBeNull();
    expect(v.hrv.band).not.toBeNull();
    expect(v.fitness).toMatchObject({ bucket: "25th-50th", estimated: false });
    expect(v.fitness.mets).toBeCloseTo(12);
    expect(v.limits?.zones).toHaveLength(5);
    expect(v.charts.map((c) => c.id)).toEqual(["vo2"]);
    expect(v.chart.dates).toHaveLength(90);
    expect(v.chart.rows.map((r) => r.key)).toEqual(["shr", "hrv", "breathing", "temp", "spo2"]);
    expect(v.resting).toMatchObject({ tracker: 56, trackerBy: "Test Band" });
    expect(v.trackerName).toBe("Test Band");
    expect(v.thresholds[1]).toMatchObject({ label: "Vigorous starts", tracker: 135 });
    expect(v.thresholds[1]?.portal).toBeGreaterThan(125);
  });

  it("training: plan, weeks, distribution and load", () => {
    const v = trainingView(healthy);
    expect(v.plan.planned).toEqual({ gym: 3, run: 1, optionalRun: 0 });
    expect(v.plan.done.gym).toBe(2);
    expect(v.weeks).toHaveLength(12);
    expect(v.weeks.at(-2)).toMatchObject({ strengthSessions: 3, runs: 1 });
    expect(v.weeks.at(-2)?.activityMin).toBeGreaterThan(150);
    expect(v.distribution?.minutes).toBeGreaterThan(100);
    expect(v.load?.fitness).toBeGreaterThan(0);
    expect(v.sessions[0]?.date).toBe("2026-11-26");
    expect(v.sessions[0]).toMatchObject({ trackerMeanHr: 118, trackerVigorousMin: 0 });
    expect(v.sessions.find((x) => x.cls === "run")).toMatchObject({
      trackerMeanHr: 154,
      trackerVigorousMin: 20,
    });
    expect(v.sessions.find((x) => x.cls === "run")?.vigorousMin).toBeGreaterThan(20);
    // Totals are compared over the days both sides counted: a whole week, then five days of this one.
    expect(v.weeks.at(-2)?.shared).toMatchObject({ days: 7, tracker: 210 });
    expect(v.weeks.at(-2)?.shared?.portal).toBe(v.weeks.at(-2)?.activityMin);
    expect(v.weeks.at(-1)?.shared).toMatchObject({ days: 5, tracker: 150 });
    expect(v.comparableDays).toBeGreaterThan(40);
    expect(v.compareMin).toEqual({ days: 7, sessions: 5 });
    expect(v.trackerName).toBe("Test Band");
  });

  it("body: rate, pace, projection and maintenance", () => {
    const v = bodyView(healthy);
    expect(v.weight.rate?.kgPerWeek).toBeGreaterThan(-0.75);
    expect(v.weight.rate?.kgPerWeek).toBeLessThan(-0.4);
    expect(v.weight.rate?.lo).toBeLessThan(v.weight.rate?.kgPerWeek ?? 0);
    expect(v.weight.rate?.hi).toBeGreaterThan(v.weight.rate?.kgPerWeek ?? 0);
    expect(v.weight.pace).toMatchObject({ where: "on target", sure: true });
    expect(v.weight.rateText).toMatch(/^-0\.6\d kg a week \(between -0\.6\d and -0\.5\d\)$/);
    expect(v.weight.projection?.central).toMatch(/^2027-/);
    expect(v.weight.maintenance?.kcal).toBeGreaterThan(2300);
    expect(v.bmi?.band).toBe("healthy");
    expect(v.waist).toBeNull();
    expect(v.waistOther).toEqual([]);
    // The fat-free mass index is set against the median for the person's own sex.
    const scan = {
      id: "s1",
      date: "2026-11-20",
      device: "InBody",
      weightKg: 60,
      fatPct: 25,
      fatKg: 15,
      muscleKg: null,
      visceral: null,
      bmrKcal: null,
      ecwRatio: null,
      phaseAngle: null,
    };
    const withScan = (sex: "male" | "female") => {
      const ds = fixture({ profile: { sex, heightCm: 160 } });
      ds.records.scans = [scan];
      return bodyView(analyse(ds)).ffmi;
    };
    expect(withScan("female")).toMatchObject({ median: 15.4, group: "women" });
    expect(withScan("female")?.value).toBeCloseTo(17.58, 2);
    expect(withScan("male")).toMatchObject({ median: 18.9, group: "men" });
    expect(v.ffmi).toBeNull();
    expect(bodyView(analyse(fixture({ weighIns: false }))).weight).toMatchObject({
      trend: null,
      rate: null,
      pace: null,
    });
  });

  it("body: counts the weigh-ins in one wording on every view, and gives a provisional rate without a goal date", () => {
    // Arrange: a weigh-in every third day, so 8 in the last 28 days over 21 days.
    const ds = fixture();
    ds.weights = ds.weights.filter((_, i) => (ds.weights.length - 1 - i) % 3 === 0).slice(-8);
    const a = analyse(ds);

    // Act
    const v = bodyView(a);

    // Assert: the full rule gives no rate, pace, goal date or maintenance.
    expect(v.weight).toMatchObject({
      weighIns28: 8,
      rate: null,
      pace: null,
      projection: null,
      maintenance: null,
    });
    // Body and Home show the provisional rate, marked; the count is what there is against what
    // is needed, the same words in the Body lead and on Today.
    expect(v.weight.state).toMatchObject({
      state: "forming",
      tone: "mute",
      text: "-0.59 kg a week, provisional",
    });
    expect(homeView(a).tiles.find((t) => t.key === "body")).toMatchObject({
      state: "-0.59 kg a week, provisional",
      tone: "mute",
    });
    expect(v.weight.lead).toContain("Provisional: 8 of 14 weigh-ins so far.");
    expect(todayView(a).weight.weighIns).toBe("8 of 14 weigh-ins so far");
    // The provisional rate: the slope and its interval, ready to show.
    expect(v.weight.provisional?.rate).toMatchObject({ n: 8, spanDays: 21 });
    expect(v.weight.provisional?.value).toMatch(/^-0\.\d\d kg a week$/);
    expect(v.weight.provisional?.interval).toMatch(/^Between -\d\.\d\d and -\d\.\d\d$/);

    // Too few weigh-ins, too close together: the count only.
    const few = fixture();
    few.weights = few.weights.slice(-4);
    expect(bodyView(analyse(few)).weight).toMatchObject({
      provisional: null,
      state: { text: "4 of 14 weigh-ins so far" },
    });
    // With the full rule met there is a rate and no count: Today has none to show.
    expect(bodyView(healthy).weight.provisional).toBeNull();
    expect(todayView(healthy).weight.weighIns).toBeNull();
  });

  it("body: draws the goal as a target at its near edge, and says how far it is", () => {
    // Arrange and act: the fixture's goal is 71-72 kg and its weight is above it.
    const v = bodyView(healthy);
    const chart = v.charts.find((c) => c.id === "weight");

    // Assert: one reference line at the edge nearer to the trend, and no band.
    expect(chart?.refBand).toBeUndefined();
    expect(chart?.refs).toEqual([{ label: "Goal 71-72 kg", v: 72 }]);
    expect(v.weight.goal).toMatchObject({ text: "71-72 kg", way: { edge: 72, tone: "ink" } });
    expect(v.weight.goal?.way?.kg).toBeCloseTo((v.weight.trend ?? 0) - 72, 1);
    expect(v.weight.goal?.way?.text).toBe(`${v.weight.goal?.way?.kg.toFixed(1)} kg to go`);
    // The chart's line breaks over more than a week without a weigh-in, and its axis is fitted.
    expect(v.weight.chart).toEqual({ gapDays: 7, minSpanKg: 2 });

    // A wide goal that the trend is inside: reached, and still one line, never a band.
    const wide = bodyView(
      analyse(fixture({ profile: { goal: { weightLowKg: 60, weightHighKg: 80, label: "" } } })),
    );
    expect(wide.weight.goal?.way).toMatchObject({ kg: 0, text: "Goal reached", tone: "good" });
    expect(wide.charts.find((c) => c.id === "weight")?.refBand).toBeUndefined();
    expect(wide.charts.find((c) => c.id === "weight")?.refs).toHaveLength(1);
    // Without a goal, or without a weigh-in, there is no line.
    expect(bodyView(analyse(fixture({ profile: { goal: null } }))).charts[0]?.refs).toBeUndefined();
    const none = bodyView(analyse(fixture({ weighIns: false })));
    expect(none.weight.goal).toMatchObject({ text: "71-72 kg", way: null });
    expect(none.charts[0]?.refs).toBeUndefined();
  });

  it("body: after a long gap in the weigh-ins the trend rests on the new ones", () => {
    // Arrange: one weigh-in 59 days back, then the last four days.
    const ds = fixture();
    ds.weights = [ds.weights[0] as (typeof ds.weights)[number], ...ds.weights.slice(-4)];

    // Act
    const a = analyse(ds);
    const [old, first] = [...a.weight.keys()] as [string, string];

    // Assert: less than 1% of the old weigh-in is left in the trend of the first day after the gap.
    const left =
      ((a.weightTrend.get(first) as number) - (a.weight.get(first) as number)) /
      ((a.weight.get(old) as number) - (a.weight.get(first) as number));
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(0.01);
    // The trend of the last day is close to those four weigh-ins.
    const lastFour = [...a.weight.values()].slice(-4);
    expect(bodyView(a).weight.trend).toBeGreaterThan(Math.min(...lastFour) - 0.05);
    expect(bodyView(a).weight.trend).toBeLessThan(Math.max(...lastFour) + 0.05);
  });

  it("body: a scan's weight is not a weigh-in", () => {
    // A scan from a body-composition scale is taken clothed and at another time of day than the
    // morning weigh-ins. It gives fat and lean mass; it is not used as a weight.
    const scan = {
      id: "s1",
      date: "2026-11-20",
      device: "InBody",
      weightKg: 60,
      fatPct: 25,
      fatKg: 15,
      muscleKg: null,
      visceral: null,
      bmrKcal: null,
      ecwRatio: null,
      phaseAngle: null,
    };
    const ds = fixture({ weighIns: false });
    ds.records.scans = [scan];
    const v = bodyView(analyse(ds));
    // No weigh-in: no weight, and so no BMI, although a scan with a weight is there.
    expect(v.weight.trend).toBeNull();
    expect(v.bmi).toBeNull();
    const weight = v.charts.find((c) => c.id === "weight");
    expect(weight?.series.map((x) => x.name)).toEqual(["Weigh-in", "Trend"]);
    // The scan still gives what it measures.
    expect(v.ffmi?.value).toBeGreaterThan(0);
    // The same weight arriving as a weigh-in on the scan's date is the scan, and is left out too.
    const viaPhone = fixture({ weighIns: false });
    viaPhone.records.scans = [scan];
    viaPhone.weights = [{ t: Date.parse("2026-11-20T20:00:00Z") / 1000, off: 0, v: 60 }];
    expect(analyse(viaPhone).weight.size).toBe(0);
    viaPhone.weights = [{ t: Date.parse("2026-11-20T07:00:00Z") / 1000, off: 0, v: 59.2 }];
    expect([...analyse(viaPhone).weight.values()]).toEqual([59.2]);
    expect(v.charts.find((c) => c.id === "fat")?.series[0]?.data).toEqual([["2026-11-20", 25]]);
  });

  it("move: grid, shape, stillness and weekly minutes", () => {
    const v = moveView(healthy);
    expect(v.grid).toHaveLength(14);
    expect(v.grid[0]?.hours).toHaveLength(24);
    expect(v.grid[13]?.asleep[3]).toBe(true);
    expect(v.shape.usual).toHaveLength(24);
    expect(v.steps.median28).toBeGreaterThan(5000);
    expect(v.still.hours).toBeGreaterThan(10);
    expect(v.still.longest).toBeGreaterThan(200);
    expect(v.cadence.brisk).toBeGreaterThan(40);
    expect(v.week.target).toEqual([150, 300]);
    expect(v.week.shared).toMatchObject({ days: 5, tracker: 150 });
    expect(v.comparableDays).toBeGreaterThanOrEqual(7);
    expect(v.live).toBe(true);
    expect(v.steps).toMatchObject({ byHour: 22, toGoal: 1922 });
    expect(v.steps.usualByNow).toBeGreaterThan(6000);
    const azm = v.charts.find((c) => c.id === "azm");
    expect(azm?.title).toBe("Activity minutes a day: Dincharya against Test Band");
    expect(azm?.series.map((x) => [x.name, x.kind, x.tone])).toEqual([
      ["Dincharya", "bars", "s1"],
      ["Test Band", "dots", "ring"],
    ]);
    expect(azm?.series[1]?.data.at(-1)?.[1]).toBe(30);
    expect(azm?.series[1]?.data.length).toBeLessThanOrEqual(90);
  });

  it("move: holds the tracker comparison chart until seven days are shared", () => {
    const ds = fixture({});
    ds.zoneMinutesDaily = new Map([...ds.zoneMinutesDaily].slice(-3));
    const v = moveView(analyse(ds));
    expect(v.comparableDays).toBe(3);
    expect(v.compareMinDays).toBe(7);
    expect(v.charts.map((c) => c.id)).toEqual(["steps", "still", "brisk"]);
    expect(v.week.shared).toMatchObject({ days: 3 });
  });

  it("rows: carries the range across short gaps and draws unjudged nights as context", () => {
    const band: [number, number] = [50, 60];
    const pt = (i: number, b: [number, number] | null) => ({
      date: `d${i}`,
      v: null,
      line: null,
      band: b,
      out: null,
    });
    // A two-night gap between ranges is filled; a leading gap and a six-night gap are not.
    const pts = [null, band, null, null, band, null, null, null, null, null, null, band].map((b, i) =>
      pt(i, b),
    );
    expect(
      bridgeBands(pts)
        .map((p) => (p.band ? 1 : 0))
        .join(""),
    ).toBe("011110000001");
    expect(pts[2]?.band).toBeNull();

    const v = heartView(healthy);
    const row = (key: string) => v.chart.rows.find((r) => r.key === key);
    expect(row("spo2")).toMatchObject({
      nights: "context",
      band: "Trend only, no range",
    });
    // With a baseline the skin-temperature row is judged night by night.
    expect(row("temp")?.nights).toBeUndefined();
    // Without one, the raw readings are still drawn, as context.
    const young = heartView(analyse(fixture({ days: 4 })));
    const temp = young.chart.rows.find((r) => r.key === "temp");
    expect(temp?.nights).toBe("context");
    expect(temp?.points.filter((p) => p.v !== null)).toHaveLength(4);
    expect(temp?.points.every((p) => p.out === null)).toBe(true);
  });

  it("patterns: finds the free-day effect built into the fixture", () => {
    const v = patternsView(healthy);
    expect(v.results.length).toBeGreaterThan(15);
    expect(v.results[0]?.status).toBe("held");
    expect(v.results.some((r) => r.status === "none" && r.effect !== null)).toBe(true);
    const free = v.findings.find((f) => f.exposure === "free-day" && f.outcome === "steps-same");
    expect(free?.sentence).toContain("steps that day were");
    expect(free?.short).toMatch(/^On scheduled days off, steps that day were [\d,]+ higher on average\.$/);
    expect(v.findings.find((f) => f.exposure === "run")?.short).toMatch(
      /^On days with a run, HRV that night was /,
    );
    expect(v.results.find((r) => r.status === "held")?.tone).not.toBeNull();
    expect(v.results.filter((r) => r.status !== "held").every((r) => r.tone === null)).toBe(true);
    expect(free?.goodOrBad).toBe("better");
    expect(v.findings.every((f) => f.q < 0.1)).toBe(true);
  });

  it("week: checks carry a state and an action", () => {
    const v = weekView(healthy);
    expect(v.week).toBe("2026-11-23");
    expect(v.date).toBe("2026-11-27");
    expect(v.complete).toBe(false);
    const byKey = Object.fromEntries(v.checks.map((c) => [c.key, c]));
    expect(byKey.weight?.state).toBe("good");
    expect(byKey.weight?.finding).toMatch(/^Inside the 0\.5-1% a week target: -0\.6\d kg a week \(between /);
    expect(byKey.gym).toMatchObject({ state: "good", finding: "2 of 3 done. Next is Saturday." });
    expect(byKey.run).toMatchObject({ state: "good", finding: "No run due yet. Next is Sunday." });
    expect(byKey.sleep).toMatchObject({ state: "watch", tag: "Watch", action: "Asleep by 23:30." });
    expect(byKey.shr).toMatchObject({ state: "good" });
    expect(byKey.shr?.finding).toContain("the same days last week");
    expect(v.isCurrent).toBe(true);
    expect(v.steps.days).toBe(4);
  });

  it("week: a session is missed only once its day has passed", () => {
    const at = (date: string) => {
      const ds = fixture({});
      ds.date = date;
      const v = weekView(analyse(ds));
      return Object.fromEntries(v.checks.map((c) => [c.key, [c.state, c.finding]]));
    };
    // Monday: the first gym day is Tuesday, so nothing can be missed yet.
    expect(at("2026-11-23").gym).toEqual(["good", "No gym session due yet. Next is Tuesday."]);
    expect(at("2026-11-25").gym).toEqual(["good", "1 of 3 done. Next is Thursday."]);
    // Sunday: Saturday's session did not happen and no gym day is left.
    expect(at("2026-11-29").gym).toEqual(["act", "1 missed, 2 of 3 done. None left this week."]);
    expect(at("2026-11-29").run).toEqual(["good", "No run due yet. Next is today."]);
    const none = fixture({
      profile: { weekly: { 0: "rest", 1: "rest", 2: "rest", 3: "rest", 4: "rest", 5: "rest", 6: "rest" } },
    });
    const checks = weekView(analyse(none)).checks;
    expect(checks.find((c) => c.key === "gym")).toMatchObject({
      state: "unknown",
      finding: "No gym session planned.",
    });
    expect(checks.some((c) => c.key === "run")).toBe(false);
  });

  it("week: advises a weight change only when the whole interval agrees", () => {
    const ds = fixture({});
    // Keep 14 scattered weigh-ins: the rate still exists but its interval is wide.
    const kept = ds.weights.filter((_, i) => i % 2 === 0).slice(-14);
    ds.weights = kept.map((w, i) => ({ ...w, v: w.v + (i % 2 ? 0.9 : -0.9) }));
    const v = weekView(analyse(ds));
    const w = v.checks.find((c) => c.key === "weight");
    expect(v.weight.rate).not.toBeNull();
    expect(w?.action).toBeNull();
    expect(w?.finding).toMatch(/so this is not certain yet\.$/);
    expect(bodyView(analyse(ds)).weight.pace?.sure).toBe(false);
  });

  it("week: counts the weigh-ins for a rate in the wording of every other page", () => {
    // Arrange: 4 weigh-ins in the last 28 days, 2 of them this week.
    const ds = fixture({});
    ds.weights = ds.weights.slice(-10).filter((_, i) => i === 0 || i === 3 || i === 8 || i === 9);

    // Act
    const w = weekView(analyse(ds)).checks.find((c) => c.key === "weight");

    // Assert
    expect(w?.finding).toMatch(/^4 of 14 weigh-ins so far for a weekly rate; \d this week\.$/);
    expect(w?.state).toBe("unknown");
  });

  it("names a device by its maker when it reports an app id", () => {
    expect(deviceLabel("com.whoop.iphone")).toBe("Whoop");
    expect(deviceLabel("com.garmin.connect.mobile")).toBe("Garmin");
    // Known platforms and plain names stay as they are.
    expect(deviceLabel("com.apple.health")).toBe("Apple Health");
    expect(deviceLabel("FITBIT")).toBe("Fitbit");
    expect(deviceLabel("Fitbit Air")).toBe("Fitbit Air");
    expect(deviceLabel("unknown")).toBe("Your device");
  });

  it("record: groups lab results and flags them", () => {
    const ds = fixture({ days: 20 });
    ds.records.labs = [
      {
        id: "l1",
        date: "2026-09-10",
        source: "GP",
        comments: { Blood: "GP: normal." },
        notTested: ["Lipids"],
        questions: ["Ask about the low result."],
        results: [
          { test: "MCV", value: 78.1, unit: "fL", low: 80, high: 99, panel: "Blood" },
          { test: "Haemoglobin", value: 151, unit: "g/L", low: 130, high: 170, panel: "Blood" },
          { test: "eGFR", value: 91, unit: "mL/min", low: null, high: null, panel: "Kidney" },
        ],
      },
    ];
    const v = recordView(analyse(ds));
    expect(v.labs[0]).toMatchObject({ outside: 1, near: 0, inside: 1, unjudged: 1, total: 3 });
    expect(v.labs[0]?.flagged).toEqual([
      expect.objectContaining({ test: "MCV", flag: "low", comment: "GP: normal." }),
    ]);
    expect(v.labs[0]?.panels.map((p) => [p.panel, p.comment, p.rows.length])).toEqual([
      ["Blood", "GP: normal.", 2],
      ["Kidney", null, 1],
    ]);
    expect(v.labs[0]?.panels[0]?.rows[0]).toMatchObject({ flag: "low" });
    expect(v.coverage.find((c) => c.label === "Sleep")?.days).toBe(20);
  });
});

describe("together", () => {
  const her = analyse(
    fixture({
      sickBpm: 4,
      sickNights: 1,
      profile: { name: "B", sex: "female", stepGoal: 7000, sleepNeedH: 7.5 },
    }),
  );
  const v = togetherView([
    { id: "me", name: "A", a: healthy },
    { id: "b", name: "B", a: her },
  ]);

  it("gives each person their own colour, day and targets", () => {
    expect(v.date).toBe("2026-11-27");
    expect(v.people.map((p) => [p.id, p.name, p.tone])).toEqual([
      ["me", "A", "p1"],
      ["b", "B", "p2"],
    ]);
    expect(v.people[0]?.today).toMatchObject({ score: 93, verdict: "go" });
    // The second person is judged by her own targets and her own normal.
    expect(v.people[1]?.today).toMatchObject({ verdict: "easy" });
    expect(v.people[1]?.tiles.find((t) => t.key === "steps")?.picture).toMatchObject({ target: 7000 });
    expect(v.people[0]?.tiles.find((t) => t.key === "steps")?.picture).toMatchObject({ target: 9000 });
  });

  it("gives everyone the numbers of their own Home in the same order, without 'your' and without Body", () => {
    for (const [i, a] of [healthy, her].entries()) {
      const own = homeView(a).tiles.filter((t) => t.key !== "body");
      const shared = v.people[i]?.tiles ?? [];
      expect(shared.map((t) => t.key)).toEqual(["sleep", "shr", "hrv", "steps", "training"]);
      expect(shared).toEqual(own.map((t) => ({ ...t, state: t.state.replace("your range", "own range") })));
    }
    expect(v.people[1]?.tiles[1]).toMatchObject({ value: "56", state: "Above own range", tone: "out" });
  });

  it("says what is missing for a person with no data", () => {
    const empty = analyse({
      ...fixture({ days: 1 }),
      hr: hrMinutes([]),
      steps: [],
      sleeps: [],
      stepsDaily: new Map(),
      daily: { rhr: [], hrv: [], breathing: [], spo2: [], skinTemp: [], vo2: [] },
    });
    const both = togetherView([
      { id: "me", name: "A", a: healthy },
      { id: "n", name: "N", a: empty },
    ]);
    const card = both.people[1];
    expect(card?.today).toMatchObject({ score: null, provisional: null, action: "Planned rest day." });
    expect(card?.tiles.map((t) => t.value)).toEqual([null, null, null, null, "0 of 4"]);
    expect(both.lead).toBe("No sleep recorded for N yet.");
    expect(both.nights.every((n) => n.spans[1] === null && n.overlapMin === null)).toBe(true);
  });

  it("sets the nights side by side, and counts the time in which both slept", () => {
    expect(v.nights).toHaveLength(14);
    // The two fixtures sleep at the same times: the whole night is shared.
    const last = v.nights.at(-1);
    const span = last?.spans[0];
    expect(last?.overlapMin).toBeCloseTo((span?.end ?? 0) - (span?.start ?? 0), 5);

    // Arrange: one goes to bed 90 minutes later, in another time zone.
    const later = togetherPart({ id: "b", name: "B", a: her });
    later.nights = later.nights.map((n) => ({ ...n, from: n.from + 5400, start: n.start + 420 }));
    const merged = mergeTogether([togetherPart({ id: "me", name: "A", a: healthy }), later]);
    // The clock on the wall does not count, the moment does.
    expect(merged.nights.at(-1)?.overlapMin).toBeCloseTo((last?.overlapMin ?? 0) - 90, 5);
    // Two sleeps that do not meet share nothing, and never less than nothing.
    later.nights = later.nights.map((n) => ({ ...n, from: n.to + 90_000, to: n.to + 100_000 }));
    const apart = mergeTogether([togetherPart({ id: "me", name: "A", a: healthy }), later]);
    expect(apart.nights.at(-1)?.overlapMin).toBe(0);
  });

  it("leads with how each night stands against the person's own need, in the numbers of the cards", () => {
    const part = (name: string, under: number | null, isToday = true) => ({
      ...togetherPart({ id: name, name, a: healthy }),
      under,
      isToday,
    });
    const lead = (...parts: Array<ReturnType<typeof part>>) => mergeTogether(parts).lead.split(". ")[0];
    expect(lead(part("A", 45), part("B", 95))).toBe("A slept 45 min under need, B slept 1 h 35 under need");
    expect(lead(part("A", 0), part("B", 20))).toBe("A slept enough, B slept 20 min under need");
    expect(lead(part("A", 0), part("B", 0))).toBe("Both slept as long as needed");
    expect(lead(part("A", 0), part("B", 0), part("C", 0))).toBe("Everyone slept as long as needed");
    expect(lead(part("A", null, false), part("B", 5))).toBe("No sleep recorded for A.");
    expect(lead(part("A", 5))).toBe("Add a second person in Settings to see two people side by side.");
    // The shortfall is the one the person's own pages show.
    const own = togetherPart({ id: "me", name: "A", a: healthy });
    const night = healthy.nights.get(healthy.ds.date);
    expect(own.under).toBe(Math.round(480 - (night?.asleepMin ?? 0) - (night?.napMin ?? 0)));
  });

  it("puts everyone on the same four charts, one line each", () => {
    expect(v.charts.map((c) => c.id)).toEqual(["score", "asleep", "steps", "heart"]);
    for (const c of v.charts) {
      expect(c.series.map((s) => [s.name, s.kind, s.tone])).toEqual([
        ["A", "line", "p1"],
        ["B", "line", "p2"],
      ]);
      expect(c.series.every((s) => s.data.length > 20 && s.data.length <= 90)).toBe(true);
    }
    const last = (id: string, i: number) => v.charts.find((c) => c.id === id)?.series[i]?.data.at(-1);
    expect(last("score", 0)).toEqual(["2026-11-27", 93]);
    // The heart chart shows each person against their own normal, not raw beats.
    expect(last("heart", 0)?.[1]).toBeCloseTo(0, 0);
    expect(last("heart", 1)?.[1]).toBeCloseTo(4, 0);
    expect(v.charts[3]?.refs).toEqual([{ label: "Own normal", v: 0 }]);
    // The running day is left out of the step mean.
    expect(last("steps", 0)?.[0]).toBe("2026-11-26");
  });

  it("is the same page when each person's part is made apart and sent as JSON", () => {
    // Arrange: each part is made alone and goes through JSON, as it does between two processes.
    const parts = [
      togetherPart({ id: "me", name: "A", a: healthy }),
      togetherPart({ id: "b", name: "B", a: her }),
    ].map((p) => JSON.parse(JSON.stringify(p)) as ReturnType<typeof togetherPart>);

    // Act
    const merged = mergeTogether(parts);

    // Assert: a part carries no colour; the merge gives it by the order of the parts.
    expect(merged).toEqual(v);
    expect(parts[0]?.person).not.toHaveProperty("tone");
    expect(mergeTogether([...parts].reverse()).people.map((p) => [p.id, p.tone])).toEqual([
      ["b", "p1"],
      ["me", "p2"],
    ]);
  });

  it("is empty without people, and gives each of four people a colour of their own", () => {
    expect(togetherView([])).toMatchObject({ date: "", people: [], nights: [] });
    const four = togetherView(
      Array.from({ length: MAX_PEOPLE }, (_, i) => ({ id: `p${i}`, name: `P${i}`, a: healthy })),
    );
    expect(four.people.map((p) => p.tone)).toEqual(["p1", "p2", "p3", "p4"]);
    expect(personTone(0)).toBe("p1");
    expect(personTone(1)).toBe("p2");
  });
});

const every = (kind: "gym" | "run") => ({
  weekly: { 0: kind, 1: kind, 2: kind, 3: kind, 4: kind, 5: kind, 6: kind },
});

describe("one state per value", () => {
  it("gives the sleeping heart rate one state on Home, Today and Heart, and the Heart lead names the run", () => {
    // Arrange: the last three nights are 4 bpm above the person's median.
    const a = analyse(fixture({ sickBpm: 4, sickNights: 3 }));

    // Act
    const tile = homeView(a).tiles.find((t) => t.key === "shr");
    const heart = heartView(a);
    const today = todayView(a);

    // Assert: the lead names the run, and every view carries the same state and the same words.
    expect(heart.lead).toBe(
      "Sleeping heart rate has been above your range for 3 nights running. 28-night median 52 bpm.",
    );
    expect(heart.states.shr).toEqual({
      state: "out",
      tone: "out",
      value: "56 bpm",
      text: "Above your range",
      line: "56 bpm, above your range",
    });
    expect(today.states.shr).toEqual(heart.states.shr);
    expect(tile).toMatchObject({ value: "56", unit: "bpm", state: "Above your range", tone: "out" });
    // With every night inside the range the lead compares the months, and the state is plain ink.
    const calm = heartView(healthy);
    expect(calm.lead).toBe("Sleeping heart rate 52 bpm over 28 nights, level with the month before.");
    expect(calm.states.shr).toMatchObject({ state: "in", tone: "ink", text: "In your range" });
    expect(calm.states.hrv).toMatchObject({ state: "in", tone: "ink", text: "In your range" });
  });

  it("shows for HRV the 7-night mean that is judged, so that the number and the state agree on every day", () => {
    for (let back = 0; back < 14; back++) {
      const date = `2026-11-${String(27 - back).padStart(2, "0")}`;
      const v = todayView(analyse({ ...fixture(), date }));
      const row = v.chart.rows.find((r) => r.key === "hrv");
      const [lo, hi] = row?.points.at(-1)?.band ?? [Number.NaN, Number.NaN];
      const shown = Number.parseFloat(v.states.hrv.value ?? "");
      expect(v.states.hrv.value).toMatch(/^\d+ ms \(7-night\)$/);
      expect(row?.value).toBe(v.states.hrv.value);
      expect(v.states.hrv.state === "in").toBe(shown >= Math.round(lo) && shown <= Math.round(hi));
    }
    // While the range is forming nothing is judged, and the night's own number is shown.
    const young = todayView(analyse(fixture({ days: 8 })));
    expect(young.states.hrv).toMatchObject({ state: "forming", value: expect.stringMatching(/^\d+ ms$/) });
  });

  it("words the Heart lead for one night above the range, a night without a reading, and a moved median", () => {
    // One night above the range is not a run.
    const one = heartView(analyse(fixture({ sickBpm: 4, sickNights: 1 })));
    expect(one.resting.runAbove).toBe(1);
    expect(one.lead).toBe("Sleeping heart rate is above your range. 28-night median 52 bpm.");
    // A night without a reading neither counts nor ends the run: three nights up, the middle one missing.
    const gap = fixture({ sickBpm: 4, sickNights: 3 });
    const middle = gap.sleeps.at(-2);
    gap.sleeps = gap.sleeps.filter((x) => x !== middle);
    const gapped = heartView(analyse(gap));
    expect(gapped.resting.runAbove).toBe(2);
    expect(gapped.lead).toMatch(/^Sleeping heart rate has been above your range for 2 nights running\./);
    // Inside the range, with a 28-night median that moved against the month before.
    const moved = heartView(analyse(fixture({ sickBpm: 4, sickNights: 20 })));
    expect(moved.resting.runAbove).toBe(0);
    expect(moved.resting.change).toBeCloseTo(4, 0);
    expect(moved.lead).toBe("Sleeping heart rate 56 bpm over 28 nights, +4 bpm against the month before.");
    // With too few nights for a median the lead says what it waits for.
    expect(heartView(analyse(fixture({ days: 4 }))).lead).toBe(
      "Sleeping heart rate 52 bpm. Range: 3 of 7 nights so far.",
    );
  });

  it("shows a night under the need in plain ink, and keeps green for a need that was met", () => {
    // Arrange: the healthy person slept 7 h 18 of 8 h: under the need, and not short.
    const tile = homeView(healthy).tiles.find((t) => t.key === "sleep");

    // Assert
    expect(tile).toMatchObject({ value: "7 h 18", state: "of 8 h", tone: "ink" });
    expect(todayView(healthy).states.sleep).toMatchObject({
      state: "in",
      tone: "ink",
      text: "of 8 h",
    });
    // A need of 7 h is met by the same night.
    const met = analyse(fixture({ profile: { sleepNeedH: 7 } }));
    expect(homeView(met).tiles.find((t) => t.key === "sleep")).toMatchObject({
      state: "Need met",
      tone: "good",
    });
    // A need of 10 h makes it a short night.
    const short = analyse(fixture({ profile: { sleepNeedH: 10 } }));
    expect(homeView(short).tiles.find((t) => t.key === "sleep")).toMatchObject({
      state: "2 h 42 under need",
      tone: "out",
    });
  });

  it("gives steps, the weight pace and the 14-day shortfall the same state on every view", () => {
    const today = todayView(healthy);
    const home = homeView(healthy);
    // Steps: the day is still running, so it is not behind its goal yet.
    expect(moveView(healthy).steps.state).toEqual(today.states.steps);
    expect(today.states.steps).toMatchObject({ state: "in", tone: "ink", text: "1,922 to goal" });
    expect(home.tiles.find((t) => t.key === "steps")).toMatchObject({ state: "1,922 to goal", tone: "ink" });
    // Weight pace: inside the target with the whole interval, so the target is met.
    expect(bodyView(healthy).weight.state).toMatchObject({
      state: "in",
      tone: "good",
      text: "Inside target",
    });
    expect(home.tiles.find((t) => t.key === "body")).toMatchObject({ state: "Inside target", tone: "good" });
    // More than 7 h short over 14 days is outside the target on Today and on Sleep.
    expect(sleepView(healthy).summary.shortfall14h).toBeGreaterThan(7);
    expect(sleepView(healthy).summary.shortfallTone).toBe("out");
    expect(today.sleep.shortfallTone).toBe("out");
  });

  it("judges the waist against its line, and leaves a still stretch and the easy share without a verdict", () => {
    const withWaist = (cm: number) => {
      const ds = fixture({});
      ds.records.measurements = [{ id: "m1", date: "2026-11-20", site: "waist-mid", cm, source: "tape" }];
      return bodyView(analyse(ds)).waist;
    };
    // Height 180 cm: 95 cm is over half the height, 80 cm is under it.
    expect(withWaist(95)).toMatchObject({ band: "increased", tone: "out" });
    expect(withWaist(80)).toMatchObject({ band: "healthy", tone: "ink" });
    // No study gives a safe length for a still stretch, so the page shows it and judges nothing.
    const move = moveView(healthy);
    expect(move.still.longest).toBeGreaterThanOrEqual(90);
    expect(move.still).not.toHaveProperty("tone");
    expect(move.week.activityMin).toBeGreaterThanOrEqual(150);
    expect(move.week.tone).toBe("good");
    // The fixture's only cardio is a hard run. The 80% rule is of athletes, so this is not judged.
    expect(trainingView(healthy).distribution?.easy).toBeLessThan(0.65);
    expect(trainingView(healthy).distribution).not.toHaveProperty("tone");
  });

  it("counts a week in which every planned session was done on its day as done", () => {
    // Arrange: the Sunday of the week before, with gym on Tuesday, Thursday and Saturday and the run today.
    const ds = fixture({});
    ds.date = "2026-11-22";
    const a = analyse(ds);

    // Act
    const checks = Object.fromEntries(weekView(a).checks.map((c) => [c.key, c]));

    // Assert
    expect(checks.gym).toMatchObject({ state: "good", tag: "On track", finding: "3 of 3 done." });
    expect(checks.run).toMatchObject({ state: "good", finding: "1 of 1 done." });
    expect(homeView(a).tiles.find((t) => t.key === "training")).toMatchObject({
      value: "4 of 4",
      state: "Week done",
      tone: "good",
    });
  });

  it("marks a missed gym day the same on Home, in the week list and in the review", () => {
    // Arrange: Sunday; Saturday's gym session did not happen.
    const ds = fixture({});
    ds.date = "2026-11-29";
    const a = analyse(ds);

    // Act
    const week = weekView(a);
    const tile = homeView(a).tiles.find((t) => t.key === "training");

    // Assert: one status for each day, and orange for the missed one everywhere.
    expect(week.plan.days.map((d) => [d.status, d.word])).toEqual([
      ["rest", "Rest"],
      ["done", "Done"],
      ["rest", "Rest"],
      ["done", "Done"],
      ["rest", "Rest"],
      ["missed", "Missed"],
      ["due", "Due today"],
    ]);
    expect(week.checks.find((c) => c.key === "gym")).toMatchObject({
      state: "act",
      tag: "Missed",
      finding: "1 missed, 2 of 3 done. None left this week.",
    });
    expect(tile).toMatchObject({ value: "2 of 4", unit: "sessions", state: "1 missed", tone: "out" });
    expect(tile?.picture).toEqual({
      kind: "week",
      days: week.plan.days.map((d) => ({ date: d.date, status: d.status, word: d.word })),
    });
    expect(trainingView(a).plan).toEqual(week.plan);
  });
});

describe("one answer for today", () => {
  it("reads a rest in the plan as planned, and gives no second verdict sentence", () => {
    // Arrange: Friday is a rest day in the plan, and the signals say go.
    const today = todayView(healthy);
    const home = homeView(healthy);

    // Assert
    expect(today.headroom.verdict).toBe("go");
    expect(today.action).toBe("Planned rest day.");
    expect(home.score.action).toBe("Planned rest day.");
    expect(today.headroom).not.toHaveProperty("verdictText");
    expect(home.score).not.toHaveProperty("verdictText");
  });

  it("reads a rest the signals ask for as that, with its reason and its number", () => {
    // Arrange: two nights 7 bpm above the median, on a gym day.
    const sick = todayView(analyse(fixture({ sickBpm: 7, sickNights: 2, profile: every("gym") })));

    // Assert
    expect(sick.headroom.verdict).toBe("rest");
    expect(sick.action).toBe("Rest today.");
    expect(sick.why).toBe("Sleeping heart rate is 7.0 bpm above normal, 4 bpm or more for 2 nights running.");
    // On a day that is a rest day in the plan too, one line says both.
    expect(todayView(analyse(fixture({ sickBpm: 7, sickNights: 2 }))).action).toBe("Rest today, as planned.");
  });

  it("keeps the hero to the score, one action, one reason and one line of meta", () => {
    const home = homeView(healthy);
    expect(Object.keys(home.score).sort()).toEqual([
      "action",
      "calc",
      "meta",
      "parts",
      "provisional",
      "value",
      "verdict",
      "why",
    ]);
    expect(home.score.meta).toBe("Yesterday 93");
    // The bedtime for tonight sits with the Sleep tile, and nowhere else on Home.
    expect(home.tiles.filter((t) => t.note !== null).map((t) => [t.key, t.note])).toEqual([
      ["sleep", "Asleep by 23:30"],
    ]);
  });

  it("judges bedtime against the sleep plan's time on every page", () => {
    // Arrange: the 00:00 to 07:30 window is shorter than the 8 h need, so the plan is asleep by 23:30.
    const sleep = sleepView(healthy);

    // Assert: the clock band, the reference line and the drift all use 23:30.
    expect(sleep.target).toEqual({ bed: 330, wake: 810, bedText: "23:30", wakeText: "07:30" });
    expect(sleep.charts.find((c) => c.id === "timing")?.refs?.[0]).toEqual({
      label: "Target bed 23:30",
      v: 11.5,
    });
    // The usual bedtime of 23:43 is 13 min after it; against the profile's 00:00 it read 17 min early.
    expect(sleep.summary.bedVsTarget).toBeCloseTo(13.3, 0);
    expect(todayView(healthy).tonight).toBe("Asleep by 23:30");
    expect(weekView(healthy).checks.find((c) => c.key === "sleep")?.action).toBe("Asleep by 23:30.");
    // A window that holds the need keeps the profile's bedtime.
    const roomy = analyse(fixture({ profile: { bedtime: "23:00" } }));
    expect(sleepView(roomy).target.bedText).toBe("23:00");
    expect(weekView(roomy).checks.find((c) => c.key === "sleep")?.action).toBe("Bed by 23:00.");
  });

  it("shows on Home only the night signals that no tile shows, and the week once", () => {
    const home = homeView(healthy);
    expect(home.nights.rows.map((r) => r.key)).toEqual(["breathing", "temp"]);
    expect(home.tiles.find((t) => t.key === "training")?.picture?.kind).toBe("week");
    expect(home).not.toHaveProperty("week");
  });
});

describe("a provisional score", () => {
  it("is marked on Today, Home and Together, and gives the plan for the day only", () => {
    // Arrange: ten nights of history, so the last night's range rests on nine; two nights 7 bpm
    // up; every day is a gym day.
    const thin = analyse(fixture({ days: 10, sickBpm: 7, sickNights: 2, profile: every("gym") }));

    // Act
    const today = todayView(thin);
    const home = homeView(thin);
    const together = togetherView([{ id: "b", name: "B", a: thin }]);

    // Assert: the score is there, with no rest or train verdict on any view.
    expect(today.headroom).toMatchObject({ score: 35, verdict: null, provisional: { nights: 9, needed: 5 } });
    expect(today.action).toBe("Planned gym session.");
    expect(today.why).toBe("Score is provisional: heart rate range has 9 of 14 nights so far.");
    expect(today.since).toBeNull();
    expect(home.score).toMatchObject({
      value: 35,
      verdict: null,
      provisional: { nights: 9, needed: 5 },
      action: "Planned gym session.",
      why: "Score is provisional: heart rate range has 9 of 14 nights so far.",
      meta: "2 of 3 signals",
    });
    expect(together.people[0]?.today).toMatchObject({
      score: 35,
      verdict: null,
      provisional: { nights: 9, needed: 5 },
      action: "Planned gym session.",
    });
    // With fourteen nights behind the range the same two nights give a verdict.
    const full = todayView(analyse(fixture({ days: 15, sickBpm: 7, sickNights: 2, profile: every("gym") })));
    expect(full.headroom).toMatchObject({ provisional: null, verdict: "rest" });
    expect(full.action).toBe("Rest today.");
    // A score that only lacks HRV is not provisional.
    expect(homeView(healthy).score.provisional).toBeNull();
  });

  it("says how many nights are left, down to the last one", () => {
    // Fourteen nights of history: the last night's range rests on thirteen.
    const last = todayView(analyse(fixture({ days: 14 })));
    expect(last.headroom.provisional).toEqual({ nights: 13, needed: 1 });
    expect(last.why).toBe("Score is provisional: heart rate range has 13 of 14 nights so far.");
    expect(last.action).toBe("Planned rest day.");
    // The day after, the score is full, and it is not set against the provisional one.
    const first = todayView(analyse(fixture({ days: 15 })));
    expect(first.headroom.provisional).toBeNull();
    expect(first.since).toBeNull();
  });

  it("is named with its threshold in the method note for the score", () => {
    expect(METHODS.headroom?.how.join(" ")).toContain("fewer than 14 nights");
  });
});

describe("methods", () => {
  it("every method has sources with a reference, and charts point at real methods", () => {
    for (const m of Object.values(METHODS)) {
      expect(m.sources.length, m.id).toBeGreaterThan(0);
      for (const s of m.sources) expect(s.ref, m.id).toMatch(/^(PMID \d+|DOI \S+|https:\/\/\S+)$/);
    }
    const charts = [
      ...sleepView(healthy).charts,
      ...heartView(healthy).charts,
      ...trainingView(healthy).charts,
      ...bodyView(healthy).charts,
      ...moveView(healthy).charts,
    ];
    for (const c of charts) if (c.method) expect(METHODS[c.method], c.id).toBeDefined();
    expect(todayView(healthy).chart.rows.every((r) => METHODS[r.method])).toBe(true);
    expect(() => method("nope")).toThrow("unknown method");
    expect(DEFAULT_PROFILE.sleepNeedH).toBe(8);
  });

  it("names the rules of the weight trend and of the provisional rate in their method note", () => {
    // Arrange and act
    const m = METHODS.weightTrend;
    const note = [...(m?.how ?? []), ...(m?.limits ?? [])].join(" ");

    // Assert: a day without a weigh-in still counts, and the line breaks over more than a week.
    expect(note).toContain("0.9 of the old value is left for each day");
    expect(note).toContain("more than 7 days apart");
    // The least a provisional rate rests on, and what is never made from it.
    expect(note).toContain("at least 7 weigh-ins");
    expect(note).toContain("14 days or more");
    expect(note).toContain("0.5% of body weight a week");
    expect(note).toContain("no goal date");
    // A rate from few weigh-ins is no longer called noise: it is shown, marked, when it can say something.
    expect(note).not.toContain("is noise");
  });
});
