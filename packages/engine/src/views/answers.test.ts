import { describe, expect, it } from "vitest";
import { analyse } from "../analysis.ts";
import { lossTargetKg, paceOf, type Rate } from "../body.ts";
import { fixture } from "../fixture.ts";
import { METHODS } from "../science.ts";
import { dateEpoch } from "../time.ts";
import { freeDays, type Session, sessionsLeft, weekPlan } from "../training.ts";
import { type DataSet, DEFAULT_PROFILE, type Profile } from "../types.ts";
import { bodyView } from "./body.ts";
import { homeView } from "./home.ts";
import { todayView } from "./today.ts";
import { planMet, trainingView, weekLead } from "./training.ts";
import { type Check, weekView } from "./week.ts";

/** The fixture's week: Monday 23 November 2026, gym on Tuesday, Thursday and Saturday, a run on Sunday. */
const MON = "2026-11-23";
const TUE = "2026-11-24";
const WED = "2026-11-25";
const THU = "2026-11-26";
const FRI = "2026-11-27";
const SAT = "2026-11-28";
const SUN = "2026-11-29";

/** The fixture as it stood on `date`, with the workouts of `without` taken out. */
function on(date: string, without: string[] = [], o: Parameters<typeof fixture>[0] = {}): DataSet {
  const ds = fixture(o);
  ds.date = date;
  ds.workouts = ds.workouts.filter((w) => !without.includes(w.id.slice(2)));
  return ds;
}

/** A run of 30 minutes on `date`. */
function addRun(ds: DataSet, date: string): void {
  const start = dateEpoch(date) + 18 * 3600;
  ds.workouts.push({
    id: `extra-${date}`,
    start,
    end: start + 30 * 60,
    off: 0,
    type: "RUNNING",
    label: "run",
    distanceM: 5000,
    activeSec: 30 * 60,
    source: "Tracker",
  });
}

/**
 * The fixture with weigh-ins on a straight line: `start` kg, then `perDay` kg a day, with a
 * scatter of `noise` kg from one morning to the next.
 */
function sloped(perDay: number, noise = 0.3, start = 79): DataSet {
  const ds = fixture();
  ds.weights = ds.weights.map((w, i) => ({ ...w, v: start + perDay * i + ((i % 2) - 0.5) * noise }));
  return ds;
}

/** The fixture with a weigh-in every third day: 8 in the last 28 days, so a provisional rate. */
function sparse(o: Parameters<typeof fixture>[0] = {}): DataSet {
  const ds = fixture(o);
  ds.weights = ds.weights.filter((_, i) => (ds.weights.length - 1 - i) % 3 === 0).slice(-8);
  return ds;
}

const checksOf = (ds: DataSet) => Object.fromEntries(weekView(analyse(ds)).checks.map((c) => [c.key, c]));

const session = (date: string, cls: Session["cls"]): Session => ({
  id: `${date}-${cls}`,
  date,
  startMin: 600,
  minutes: 30,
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

const weekly = (days: Profile["weekly"]): Profile => ({ ...DEFAULT_PROFILE, weekly: days });
const usual = weekly({ 0: "rest", 1: "gym", 2: "optional-run", 3: "gym", 4: "rest", 5: "gym", 6: "run" });

describe("the days left for a missed session", () => {
  it("are the days from the viewed date on with no gym session or run to do", () => {
    // Arrange: Wednesday; Tuesday's gym session was missed.
    const plan = weekPlan(usual, [], WED);

    // Act and assert: an optional-run day and a rest day are free; a planned day and a past day are not.
    expect(freeDays(plan, WED)).toEqual([WED, FRI]);
    expect(freeDays(plan, THU)).toEqual([FRI]);
    expect(freeDays(plan, SAT)).toEqual([]);
  });

  it("count a planned day that a session on another day already covers", () => {
    // Arrange: the run was done on Monday, so Sunday's run is done and Sunday has nothing to do.
    const plan = weekPlan(usual, [session(MON, "run")], SAT);

    // Act and assert
    expect(plan.days[6]).toMatchObject({ status: "done", doneOn: MON });
    expect(freeDays(plan, SAT)).toEqual([SUN]);
    // A day whose own session made it done is not free.
    const own = weekPlan(usual, [session(SAT, "strength")], SAT);
    expect(freeDays(own, SAT)).toEqual([]);
  });

  it("lists the planned sessions still to come, the one due today first", () => {
    const plan = weekPlan(usual, [session(TUE, "strength")], THU);
    expect(sessionsLeft(plan).map((d) => [d.date, d.status])).toEqual([
      [THU, "due"],
      [SAT, "planned"],
      [SUN, "planned"],
    ]);
  });
});

describe("Week: the rows that need a change come first, each with one action", () => {
  const RANK = { act: 0, watch: 1, unknown: 2, good: 3 } as const;
  const USUAL_ORDER = ["weight", "gym", "run", "sleep", "steps", "shr"];

  it("orders the rows by state and keeps the usual order inside each state", () => {
    // Arrange: Friday, Tuesday's gym session missed; sleep is a little short and steps are far under the goal.
    const checks = weekView(analyse(on(FRI, [TUE]))).checks;

    // Act
    const ranks = checks.map((c) => RANK[c.state]);

    // Assert: needs a change, then watch, then waiting for data, then good.
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
    expect(checks.map((c) => [c.key, c.state])).toEqual([
      ["gym", "act"],
      ["steps", "act"],
      ["sleep", "watch"],
      ["weight", "good"],
      ["run", "good"],
      ["shr", "good"],
    ]);
    for (const state of ["act", "watch", "unknown", "good"] as const) {
      const keys = checks.filter((c) => c.state === state).map((c) => c.key);
      expect(keys).toEqual(USUAL_ORDER.filter((k) => keys.includes(k)));
    }
  });

  it("gives every row that needs a change exactly one action line", () => {
    // Arrange: weeks with a missed session, a strain alert, short sleep, few steps and a gain.
    const gaining = on(FRI, [TUE]);
    gaining.weights = gaining.weights.map((w, i) => ({ ...w, v: 70 + 0.1 * i }));
    const weeks = [
      on(FRI, [TUE]),
      on(SUN, [TUE, THU]),
      fixture({ date: WED, sickBpm: 7, sickNights: 2 }),
      fixture({ profile: { sleepNeedH: 9.5, stepGoal: 12_000 } }),
      gaining,
    ];

    // Act
    const acts = weeks.flatMap((ds) => weekView(analyse(ds)).checks.filter((c) => c.state === "act"));

    // Assert
    expect(new Set(acts.map((c) => c.key))).toEqual(new Set(["gym", "steps", "shr", "sleep", "weight"]));
    for (const c of acts) expect(c.action, `${c.key}: ${c.finding}`).toMatch(/^[A-Z].+\.$/);
    // A row that asks for no change may have no action.
    expect(checksOf(on(FRI, [TUE])).run?.action).toBeNull();
  });

  it("names the next free day after the viewed date for a missed session", () => {
    // Arrange: Wednesday; Tuesday's gym session was missed. Thursday has the next one, Friday is a rest day.
    const gym = checksOf(on(WED, [TUE])).gym;

    // Assert
    expect(gym).toMatchObject({
      state: "act",
      tone: "out",
      tag: "Missed",
      finding: "1 missed, 0 of 3 done. Next is Thursday.",
      action: "Do the missed gym session on Friday.",
    });
  });

  it("never names the viewed date: what to do on it is the day's one answer", () => {
    // Arrange: Wednesday is a rest day in the plan, and Home says so.
    const ds = on(WED, [TUE]);

    // Act and assert: the review leaves today to that answer, also on a day the signals ask to rest.
    expect(todayView(analyse(ds)).action).toBe("Planned rest day.");
    expect(checksOf(ds).gym?.action).not.toMatch(/today|Wednesday/);
    const strained = on(WED, [TUE], { date: WED, sickBpm: 7, sickNights: 2 });
    expect(todayView(analyse(strained)).action).toBe("Rest today, as planned.");
    expect(checksOf(strained).gym?.action).toBe("Do the missed gym session on Friday.");
  });

  it("says so when no free day is left in the week", () => {
    // Arrange: Friday; Saturday has the gym session and Sunday the run.
    const friday = checksOf(on(FRI, [TUE])).gym;

    // Assert
    expect(friday).toMatchObject({
      finding: "1 missed, 1 of 3 done. Next is Saturday.",
      action: "No free day left this week. Plan it first next week.",
    });
    // Sunday, with Saturday's session missed: no day follows.
    expect(checksOf(on(SUN)).gym).toMatchObject({
      finding: "1 missed, 2 of 3 done. None left this week.",
      action: "No free day left this week. Plan it first next week.",
    });
  });

  it("counts a day whose session was done on another day as free", () => {
    // Arrange: Saturday; the run was done on Monday, so Sunday has nothing left to do.
    const ds = on(SAT, [TUE]);
    addRun(ds, MON);

    // Act and assert
    expect(checksOf(ds).gym?.action).toBe("Do the missed gym session on Sunday.");
  });

  it("gives a missed gym session and a missed run different days, and says one of several", () => {
    // Arrange: a run on Monday and gym on Tuesday, both missed; Friday has the next gym session.
    const plan = { weekly: { 0: "run", 1: "gym", 2: "rest", 3: "rest", 4: "gym", 5: "rest", 6: "rest" } };
    const both = checksOf(on(WED, [MON, TUE], { profile: plan as Partial<Profile> }));

    // Assert: Thursday, then Saturday; Friday is taken by the next gym session.
    expect(both.gym?.action).toBe("Do the missed gym session on Thursday.");
    expect(both.run).toMatchObject({ state: "act", tag: "Missed", action: "Do the missed run on Saturday." });

    // Two gym sessions missed: the action is about one of them.
    const twice = { weekly: { 0: "gym", 1: "gym", 2: "rest", 3: "rest", 4: "rest", 5: "rest", 6: "rest" } };
    expect(checksOf(on(WED, [MON, TUE], { profile: twice as Partial<Profile> })).gym).toMatchObject({
      finding: "2 missed, 0 of 2 done. None left this week.",
      action: "Do one missed gym session on Thursday.",
    });
  });

  it("keeps the optional runs of the plan in the finding of the runs", () => {
    const plan = {
      weekly: { 0: "rest", 1: "gym", 2: "optional-run", 3: "gym", 4: "optional-run", 5: "gym", 6: "run" },
    };
    expect(checksOf(fixture({ profile: plan as Partial<Profile> })).run).toMatchObject({
      tone: "mute",
      tag: "Not due yet",
      finding: "No run due yet. Next is Sunday. 2 optional runs on the plan.",
    });
  });

  it("gives few steps an action made from the numbers", () => {
    // Arrange: 7,074 steps a day on average against a goal of 9,000.
    const steps = checksOf(fixture()).steps;

    // Assert: the gap to the goal, to the nearest hundred.
    expect(steps).toMatchObject({ state: "act", tone: "out", action: "Add about 1,900 steps a day." });
  });
});

describe("Week: the sleeping heart rate has the state Home shows", () => {
  const tileOf = (ds: DataSet) => homeView(analyse(ds)).tiles.find((t) => t.key === "shr");
  const rowOf = (ds: DataSet) => checksOf(ds).shr as Check;

  it("is in range, in ink, when the night is in range", () => {
    expect(rowOf(fixture())).toMatchObject({
      state: "good",
      tone: "ink",
      tag: "In your range",
      finding: "52 bpm on average, level with the same days last week.",
      action: null,
    });
    expect(tileOf(fixture())).toMatchObject({ state: "In your range", tone: "ink" });
  });

  it("is orange with Home's words when the night is above the range", () => {
    // Arrange: one night 4 bpm above the median; the week's average has hardly moved.
    const ds = fixture({ sickBpm: 4, sickNights: 1 });

    // Act
    const row = rowOf(ds);

    // Assert: never milder than the tile, and no change is advised without the alert.
    expect(tileOf(ds)).toMatchObject({ state: "Above your range", tone: "out" });
    expect(row).toMatchObject({ state: "watch", tone: "out", tag: "Above your range", action: null });
    expect(row.finding).toBe(
      "Friday: 56 bpm, above your range. This week: 53 bpm on average, level with the same days last week.",
    );
  });

  it("needs a change, with Today's own action and reason, when the strain alert holds", () => {
    // Arrange: Wednesday, two nights 7 bpm above the median.
    const ds = fixture({ date: WED, sickBpm: 7, sickNights: 2 });
    const today = todayView(analyse(ds));

    // Act
    const row = rowOf(ds);

    // Assert
    expect(today.headroom.verdict).toBe("rest");
    expect(row).toMatchObject({
      state: "act",
      tone: "out",
      tag: "Above your range",
      action: today.action,
    });
    expect(row.action).toBe("Rest today, as planned.");
    expect(row.finding).toBe(
      `${today.why} This week: 57 bpm on average, 4.7 bpm above the same days last week.`,
    );
    // It is the first row of the review.
    expect(weekView(analyse(ds)).checks[0]?.key).toBe("shr");
  });

  it("is there on a Monday too, when the week has no average yet", () => {
    // Arrange: Monday with a strain alert; one night is not a week's average.
    const ds = fixture({ date: MON, sickBpm: 7, sickNights: 2 });
    const today = todayView(analyse(ds));

    // Act and assert
    expect(weekView(analyse(ds)).shr.now).toBeNull();
    expect(rowOf(ds)).toMatchObject({
      state: "act",
      tone: "out",
      tag: "Above your range",
      finding: today.why,
      action: "Rest today, as planned.",
    });
    // A Monday in range has no row: there is nothing to say about the week yet.
    expect(checksOf(fixture({ date: MON })).shr).toBeUndefined();
  });

  it("asks for no change while the score is provisional, as Home does not", () => {
    // Arrange: ten nights of history and two nights 7 bpm up: the alert holds, the verdict does not.
    const ds = fixture({ days: 10, sickBpm: 7, sickNights: 2 });

    // Act and assert
    expect(todayView(analyse(ds)).headroom).toMatchObject({ alert: true, verdict: null });
    expect(tileOf(ds)).toMatchObject({ state: "Above your range", tone: "out" });
    expect(rowOf(ds)).toMatchObject({ state: "watch", tone: "out", tag: "Above your range", action: null });
  });

  it("shows the newest night before today while today's is not in, as the Home tile does", () => {
    // Arrange: three nights 4 bpm up, and the night of the viewed day has not arrived.
    const ds = fixture({ sickBpm: 4, sickNights: 3 });
    ds.sleeps = ds.sleeps.filter((s) => s.id !== `sleep-${FRI}`);

    // Act
    const row = rowOf(ds);

    // Assert
    expect(tileOf(ds)).toMatchObject({ state: "Thu: above your range", tone: "out" });
    expect(row).toMatchObject({ state: "watch", tone: "out", tag: "Above your range" });
    expect(row.finding).toMatch(/^Thursday: 56 bpm, above your range\. This week: /);
  });

  it("waits, in grey, while the range is still forming", () => {
    // Arrange: Wednesday; three nights this week and three last week, and no night between them.
    const ds = fixture({ date: WED, days: 10 });
    const gap = ["2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"];
    ds.sleeps = ds.sleeps.filter((s) => !gap.includes(s.id.slice(6)));

    // Act
    const row = rowOf(ds);

    // Assert: the week has its average, and the range of the night still needs two nights. The
    // tag is the tile's own wording of that wait.
    const tile = tileOf(ds);
    expect(tile?.tone).toBe("mute");
    expect(tile?.state).toMatch(/^Range\b.*\b5 of 7 nights so far$/);
    expect(row).toMatchObject({ state: "unknown", tone: "mute", tag: tile?.state, action: null });
    expect(row.finding).toBe("52 bpm on average, level with the same days last week.");
  });

  it("says so when the week is below the week before", () => {
    // Arrange: Friday; Monday to Wednesday of last week were 8 bpm up.
    const ds = fixture();
    const hot = ["2026-11-16", "2026-11-17", "2026-11-18"].map((d) => dateEpoch(d));
    for (let i = 0; i < ds.hr.length; i++) {
      const t = ds.hr.t[i] as number;
      if (hot.some((d) => t >= d - 3600 && t < d + 8 * 3600)) ds.hr.bpm[i] = (ds.hr.bpm[i] as number) + 8;
    }

    // Act and assert
    expect(rowOf(ds)).toMatchObject({ state: "good", tone: "ink", tag: "In your range" });
    expect(rowOf(ds).finding).toMatch(/^52 bpm on average, \d\.\d bpm below the same days last week\.$/);
  });

  it("is amber for a rise over the week while the night itself is in range", () => {
    // Arrange: Friday; Monday to Wednesday were 8 bpm up, Thursday and Friday are back in range.
    const ds = fixture();
    const hot = [MON, TUE, WED].map((d) => dateEpoch(d));
    for (let i = 0; i < ds.hr.length; i++) {
      const t = ds.hr.t[i] as number;
      if (hot.some((d) => t >= d - 3600 && t < d + 8 * 3600)) ds.hr.bpm[i] = (ds.hr.bpm[i] as number) + 8;
    }

    // Act
    const row = rowOf(ds);

    // Assert
    expect(row).toMatchObject({ state: "watch", tone: "caution", tag: "Watch", action: null });
    // What the rise suggests is in the finding: it is a reading, and the row has nothing to do.
    expect(row.finding).toMatch(
      /^5\d bpm on average, \d\.\d bpm above the same days last week\. A rise of 3 bpm or more over a week suggests the load or the deficit is costing recovery\.$/,
    );
  });
});

describe("Week: one tone for each row, and green only for a target met", () => {
  it("gives the tone with the row", () => {
    // Arrange: Friday of the fixture's week.
    const c = checksOf(fixture());

    // Assert: the weight is inside its target with the whole interval, so the target is met.
    expect(c.weight).toMatchObject({ state: "good", tone: "good", tag: "On track" });
    // Two of three gym sessions done and none missed: on track, and not green.
    expect(c.gym).toMatchObject({ state: "good", tone: "ink", tag: "On track" });
    // Nothing due yet is neither.
    expect(c.run).toMatchObject({
      state: "good",
      tone: "mute",
      tag: "Not due yet",
      finding: "No run due yet. Next is Sunday.",
    });
    expect(c.sleep).toMatchObject({ state: "watch", tone: "caution", tag: "Watch" });
    expect(c.steps).toMatchObject({ state: "act", tone: "out", tag: "Needs a change" });
  });

  it("is green for a week in which every planned session was done, and grey for a plan without sessions", () => {
    // Sunday of the week before: three gym sessions and the run are done.
    const done = checksOf(on("2026-11-22"));
    expect(done.gym).toMatchObject({ state: "good", tone: "good", finding: "3 of 3 done." });
    expect(done.run).toMatchObject({ state: "good", tone: "good", finding: "1 of 1 done." });

    const idle = checksOf(
      fixture({
        profile: { weekly: { 0: "rest", 1: "rest", 2: "rest", 3: "rest", 4: "rest", 5: "rest", 6: "rest" } },
      }),
    );
    expect(idle.gym).toMatchObject({ state: "unknown", tone: "mute", tag: "Nothing planned" });
  });

  it("is green for sleep and steps only when the average reaches the need and the goal", () => {
    // Arrange: the fixture sleeps 7 h 22 a night and walks 7,074 steps a day.
    const met = checksOf(fixture({ profile: { sleepNeedH: 7, stepGoal: 7000 } }));
    const near = checksOf(fixture({ profile: { sleepNeedH: 7.5, stepGoal: 8000 } }));

    // Assert
    expect(met.sleep).toMatchObject({ state: "good", tone: "good", action: null });
    expect(met.steps).toMatchObject({ state: "good", tone: "good", action: null });
    // Within half an hour of the need is on track, and not a target met.
    expect(near.sleep).toMatchObject({ state: "good", tone: "ink", tag: "On track" });
    expect(near.steps).toMatchObject({ state: "watch", tone: "caution", action: null });
  });
});

describe("Week: the weight row", () => {
  it("keeps the full rate as it was, with its tone", () => {
    expect(checksOf(fixture()).weight?.finding).toMatch(
      /^Inside the 0\.5-1% a week target: -0\.6\d kg a week \(between -0\.6\d and -0\.5\d\), from 28 weigh-ins\.$/,
    );
  });

  it("asks for a change only from a full rate whose whole interval agrees", () => {
    // Arrange and act: slower than the target, faster than it, and two rates with a wide interval.
    const slow = checksOf(sloped(-0.02)).weight;
    const fast = checksOf(sloped(-0.15, 0.3, 87)).weight;
    const likelyInside = checksOf(sloped(-0.075, 2.4)).weight;
    const likelySlow = checksOf(sloped(-0.045, 2.4)).weight;

    // Assert
    expect(slow).toMatchObject({
      state: "watch",
      tone: "caution",
      tag: "Watch",
      action: "If this holds for two weeks, add steps first.",
    });
    expect(slow?.finding).toMatch(/^Slower than the 0\.5-1% a week target: -0\.1\d kg a week \(between /);
    expect(fast).toMatchObject({
      state: "act",
      tone: "out",
      tag: "Needs a change",
      action: "Add about 150 kcal a day and keep the gym sessions, which protect lean mass.",
    });
    expect(fast?.finding).toMatch(/^Faster than the 0\.5-1% a week target: -1\.0\d kg a week \(between /);
    // Likely inside the target is on track, and not a target met: no green.
    expect(likelyInside).toMatchObject({ state: "good", tone: "ink", tag: "On track", action: null });
    expect(likelyInside?.finding).toMatch(
      /^Inside the 0\.5-1% a week target: .+ The likely range still reaches outside the target, so this is not certain yet\.$/,
    );
    expect(likelySlow).toMatchObject({ state: "watch", tone: "caution", action: null });
    expect(likelySlow?.finding).toMatch(
      /The likely range still reaches into the target, so this is not certain yet\.$/,
    );
  });

  it("sets a provisional rate against the target in kg, and never asks for a change from it", () => {
    // Arrange: a weigh-in every third day, so 8 in the last 28 days.
    const ds = sparse();

    // Act
    const row = checksOf(ds).weight;

    // Assert
    expect(row).toMatchObject({
      state: "unknown",
      tone: "mute",
      tag: "8 of 14 weigh-ins so far",
      finding: "Provisional: -0.59 kg a week, inside the target of 0.39 to 0.78 kg a week.",
      action: "Weigh in every morning to confirm the rate.",
    });

    // A provisional gain is no reason for a change either.
    const up = fixture();
    up.weights = up.weights
      .filter((_, i) => (up.weights.length - 1 - i) % 3 === 0)
      .slice(-8)
      .map((w, i) => ({ ...w, v: 77 + 0.2 * i }));
    expect(checksOf(up).weight).toMatchObject({
      state: "unknown",
      tone: "mute",
      tag: "8 of 14 weigh-ins so far",
    });
    expect(checksOf(up).weight?.finding).toMatch(
      /^Provisional: \+0\.\d\d kg a week, a gain against the target of 0\.3\d to 0\.[78]\d kg a week\.$/,
    );
  });

  it("has no weight row without a weight goal", () => {
    expect(checksOf(fixture({ profile: { goal: null } })).weight).toBeUndefined();
  });

  it("counts the weigh-ins while there is no rate at all", () => {
    const ds = fixture();
    ds.weights = ds.weights.slice(-4);
    expect(checksOf(ds).weight).toMatchObject({
      state: "unknown",
      tone: "mute",
      tag: "Not enough data",
      finding: "4 of 14 weigh-ins so far for a weekly rate; 4 this week.",
      action: "Weigh in every morning, so that the trend can be read.",
    });
  });

  it("sets no loss target once the goal is reached, or when the goal is not a loss", () => {
    // Arrange: the trend is 77.9 kg.
    const goal = (weightLowKg: number, weightHighKg: number) =>
      checksOf(fixture({ profile: { goal: { weightLowKg, weightHighKg, label: "" } } })).weight;

    // Assert
    expect(goal(60, 80)).toMatchObject({ state: "good", tone: "good", tag: "Goal reached", action: null });
    expect(goal(60, 80)?.finding).toMatch(
      /^Goal of 60-80 kg reached: trend 77\.9 kg, -0\.6\d kg a week \(between .+\), from 28 weigh-ins\.$/,
    );
    expect(goal(82, 83)).toMatchObject({
      state: "unknown",
      tone: "mute",
      tag: "No loss target",
      action: null,
    });
    expect(goal(82, 83)?.finding).toMatch(
      /^The goal of 82-83 kg is above the trend of 77\.9 kg, so there is no loss target\. -0\.6\d kg a week /,
    );

    // The same with a provisional rate, and with no rate at all.
    const reached = { goal: { weightLowKg: 60, weightHighKg: 80, label: "" } };
    const above = { goal: { weightLowKg: 82, weightHighKg: 83, label: "" } };
    const few = (profile: Partial<Profile>) => {
      const ds = fixture({ profile });
      ds.weights = ds.weights.slice(-4);
      return checksOf(ds).weight;
    };
    expect(checksOf(sparse({ profile: reached })).weight?.finding).toBe(
      "Goal of 60-80 kg reached: trend 77.8 kg, -0.59 kg a week, provisional.",
    );
    expect(few(reached)).toMatchObject({ state: "good", tone: "good", tag: "Goal reached" });
    expect(few(reached)?.finding).toMatch(/^Goal of 60-80 kg reached: trend 77\.\d kg\.$/);
    expect(few(above)?.finding).toMatch(
      /^The goal of 82-83 kg is above the trend of 77\.\d kg, so there is no loss target\.$/,
    );
  });
});

describe("Week: one way to say a duration and a count", () => {
  it("writes the average sleep as hours and minutes, as the facts do", () => {
    expect(checksOf(fixture()).sleep?.finding).toBe(
      "7 h 22 a night on average against a need of 8 h; bedtime varies by 30 min.",
    );
  });

  it("gives the counts and the waits of the facts as text", () => {
    // Arrange: Friday has five nights and four finished days; Monday has one night and none.
    const friday = weekView(analyse(fixture()));
    const monday = weekView(analyse(fixture({ date: MON })));
    const tuesday = weekView(analyse(fixture({ date: TUE })));

    // Assert
    expect(friday.sleep).toMatchObject({ count: "5 nights", wait: null });
    expect(friday.steps).toMatchObject({ count: "4 finished days", wait: null });
    expect(friday.weight.count).toBe("5 weigh-ins");
    expect(friday.shr.wait).toBeNull();
    expect(monday.sleep).toMatchObject({ count: "1 night", wait: "1 of 3 nights so far" });
    expect(monday.steps).toMatchObject({ count: "0 finished days", wait: "0 of 3 finished days so far" });
    expect(monday.weight.count).toBe("1 weigh-in");
    expect(monday.shr.wait).toBe("1 of 3 nights so far");
    expect(tuesday.steps).toMatchObject({ count: "1 finished day", wait: "1 of 3 finished days so far" });
  });
});

describe("Training: the lead is a verdict from the plan's day statuses", () => {
  const lead = (profile: Profile, ss: Session[], date: string) => weekLead(weekPlan(profile, ss, date));
  const gymOnly = weekly({ 0: "rest", 1: "gym", 2: "rest", 3: "gym", 4: "rest", 5: "gym", 6: "rest" });

  it("is behind plan when a session was missed, and counts what is still to do", () => {
    expect(lead(gymOnly, [], WED)).toBe("Behind plan: 1 missed, 2 still to do this week.");
    expect(lead(usual, [], WED)).toBe("Behind plan: 1 missed, 3 still to do this week.");
    // Sunday with nothing done: three missed, and nothing still to come.
    expect(lead(gymOnly, [], SUN)).toBe("Behind plan: 3 missed, none left this week.");
  });

  it("is on plan when nothing was missed, and names the next planned day", () => {
    expect(lead(gymOnly, [session(TUE, "strength")], WED)).toBe(
      "On plan: 1 of 3 gym sessions done, next is Thursday.",
    );
    // Both kinds in the plan are named; the session due on the viewed day is today's.
    expect(lead(usual, [session(TUE, "strength")], THU)).toBe(
      "On plan: 1 of 3 gym sessions, 0 of 1 run done, next is today.",
    );
    expect(lead(usual, [], MON)).toBe("On plan: 0 of 3 gym sessions, 0 of 1 run done, next is Tuesday.");
  });

  it("says plan met when every planned session is done", () => {
    const all = [TUE, THU, SAT].map((d) => session(d, "strength"));
    expect(lead(gymOnly, all, SAT)).toBe("Plan met: 3 gym sessions.");
    expect(lead(usual, [...all, session(SUN, "run")], SUN)).toBe("Plan met: 3 gym sessions, 1 run.");
  });

  it("says so when nothing is planned", () => {
    expect(lead(weekly(DEFAULT_PROFILE.weekly), [session(TUE, "strength")], WED)).toBe(
      "No sessions planned this week.",
    );
  });

  it("is the lead of the Training view", () => {
    expect(trainingView(analyse(fixture())).lead).toBe(
      "On plan: 2 of 3 gym sessions, 0 of 1 run done, next is Saturday.",
    );
    expect(trainingView(analyse(on(FRI, [TUE]))).lead).toBe(
      "Behind plan: 1 missed, 2 still to do this week.",
    );
  });
});

describe("Training: in how many past weeks the plan was met", () => {
  const week = (monday: string, gymDone: number, runDone: number) => ({ week: monday, gymDone, runDone });
  const weeks = [
    week("2026-11-02", 3, 1),
    week("2026-11-09", 2, 1),
    week("2026-11-16", 4, 2),
    week("2026-11-23", 3, 1),
  ];
  const plan = { gym: 3, run: 1 };

  it("counts the full weeks, and not the one still running", () => {
    expect(planMet(weeks, plan, "2026-11-23", "2026-09-01")).toEqual({
      met: 2,
      weeks: 3,
      line: "Plan met in 2 of the last 3 weeks.",
      note: "Each past week is held against your plan as it is now: 3 gym sessions and 1 run a week.",
    });
    // A plan with one kind of session names that kind only.
    expect(planMet(weeks, { gym: 1, run: 0 }, "2026-11-23", "2026-09-01")).toMatchObject({
      met: 3,
      note: "Each past week is held against your plan as it is now: 1 gym session a week.",
    });
    expect(planMet(weeks, { gym: 0, run: 2 }, "2026-11-23", "2026-09-01")).toMatchObject({
      met: 1,
      note: "Each past week is held against your plan as it is now: 2 runs a week.",
    });
  });

  it("leaves out the weeks from before the record began", () => {
    // The record begins on a Wednesday: that week is not a full one.
    expect(planMet(weeks, plan, "2026-11-23", "2026-11-04")?.line).toBe("Plan met in 1 of the last 2 weeks.");
    expect(planMet(weeks, plan, "2026-11-23", "2026-11-11")?.line).toBe("Plan met in the last full week.");
    expect(planMet(weeks.slice(1), plan, "2026-11-23", "2026-11-09")?.line).toBe(
      "Plan met in 1 of the last 2 weeks.",
    );
    expect(
      planMet(
        [week("2026-11-16", 1, 0), weeks[3] as (typeof weeks)[number]],
        plan,
        "2026-11-23",
        "2026-09-01",
      )?.line,
    ).toBe("Plan not met in the last full week.");
  });

  it("says nothing without a plan or without a full week", () => {
    expect(planMet(weeks, { gym: 0, run: 0 }, "2026-11-23", "2026-09-01")).toBeNull();
    expect(planMet(weeks, plan, "2026-11-23", "2026-11-20")).toBeNull();
  });

  it("is in the Training view, over the weeks its chart shows", () => {
    // Arrange: the fixture's record begins on Tuesday 29 September; seven full weeks follow it.
    const v = trainingView(analyse(fixture()));

    // Assert
    expect(v.weeks).toHaveLength(12);
    expect(v.planMet).toMatchObject({ met: 7, weeks: 7, line: "Plan met in 7 of the last 7 weeks." });
    // With Tuesday's session of last week taken out, that week did not meet the plan.
    const missed = trainingView(analyse(on(FRI, ["2026-11-17"])));
    expect(missed.planMet?.line).toBe("Plan met in 6 of the last 7 weeks.");
  });

  it("says in the method note that past weeks are held against the current plan", () => {
    const note = METHODS.trainingLoad?.how.join(" ");
    expect(note).toContain("held against the plan as it is now");
    expect(note).toContain("from 10 minutes");
    expect(note).toContain("week still running is not counted");
  });
});

describe("Body: the pace and its target in one unit", () => {
  const rate = (kgPerWeek: number, half = 0.05): Rate => ({
    kgPerWeek,
    lo: kgPerWeek - half,
    hi: kgPerWeek + half,
    pctPerWeek: (100 * kgPerWeek) / 73,
    fitted: 73,
    n: 28,
    residualSd: 0.2,
    windowDays: 28,
  });

  it("makes the target in kg a week from the percent band and the trend weight", () => {
    expect(lossTargetKg({ min: 0.5, max: 1 }, 80.96)).toEqual({ min: 0.4, max: 0.81 });
    expect(lossTargetKg({ min: 0.5, max: 1 }, 60)).toEqual({ min: 0.3, max: 0.6 });
  });

  it("judges the rate against that target, as the two numbers are shown", () => {
    const target = { min: 0.4, max: 0.81 };
    expect(paceOf(rate(-0.5), target)).toEqual({ where: "on target", sure: true });
    expect(paceOf(rate(-0.2), target)).toEqual({ where: "slow", sure: true });
    expect(paceOf(rate(-0.9), target)).toEqual({ where: "too fast", sure: true });
    expect(paceOf(rate(0.3), target)).toEqual({ where: "gaining", sure: true });
    // An interval that reaches past an edge of the target is not sure.
    expect(paceOf(rate(-0.4, 0.1), target)).toEqual({ where: "on target", sure: false });
    // A rate shown as -0.40 is inside a target shown as 0.40 to 0.81.
    expect(paceOf(rate(-0.396, 0), target).where).toBe("on target");
    expect(paceOf(rate(-0.814, 0), target).where).toBe("on target");
    expect(paceOf(rate(-0.816, 0), target).where).toBe("too fast");
    // A rate shown as +0.00 or -0.00 is no gain.
    expect(paceOf(rate(0.004, 0), target).where).toBe("slow");
  });

  it("gives the full rate with its target, a verdict in words and the answer as the lead", () => {
    // Arrange and act: the fixture loses 0.62 kg a week at a trend of 77.9 kg.
    const w = bodyView(analyse(fixture())).weight;

    // Assert
    expect(w.aim).toBe("lose");
    expect(w.target).toEqual({ minKg: 0.39, maxKg: 0.78, text: "Target: lose 0.39 to 0.78 kg a week" });
    expect(w.pace).toEqual({ where: "on target", sure: true });
    expect(w.full).toEqual({ value: "-0.62 kg a week", interval: "Between -0.67 and -0.57" });
    expect(w.verdict).toEqual({ where: "on target", text: "inside target", tone: "good" });
    expect(w.paceNote).toBe(
      "Between -0.67 and -0.57, from 28 weigh-ins. Target: lose 0.39 to 0.78 kg a week, inside target.",
    );
    expect(w.lead).toBe("Losing 0.62 kg a week, inside your target.");
    expect(w.state).toMatchObject({ state: "in", tone: "good", text: "Inside target" });
  });

  it("words a pace that is slower, faster, a gain, level or not sure", () => {
    // Arrange: the fixture's weigh-ins with another slope, in kg a day.
    const weightOf = (ds: DataSet) => bodyView(analyse(ds)).weight;

    // Act
    const slow = weightOf(sloped(-0.02));
    const fast = weightOf(sloped(-0.15, 0.3, 87));
    const gain = weightOf(sloped(0.03));
    const level = weightOf(sloped(0, 0));
    const unsure = weightOf(sloped(-0.045, 2.4));

    // Assert
    expect(slow.verdict).toEqual({ where: "slow", text: "slower than target", tone: "ink" });
    expect(slow.lead).toMatch(/^Losing 0\.1\d kg a week, slower than your target\.$/);
    expect(slow.state).toMatchObject({ tone: "ink", text: "Slower than target" });
    expect(fast.verdict).toEqual({ where: "too fast", text: "faster than target", tone: "out" });
    expect(fast.lead).toMatch(/^Losing 1\.0\d kg a week, faster than your target\.$/);
    expect(fast.state).toMatchObject({ state: "out", tone: "out", text: "Faster than target" });
    expect(gain.verdict).toEqual({ where: "gaining", text: "gaining", tone: "out" });
    expect(gain.lead).toMatch(/^Gaining 0\.2\d kg a week, while your target is a loss\.$/);
    expect(gain.paceNote).toMatch(/Target: lose 0\.40 to 0\.8\d kg a week, gaining\.$/);
    expect(level.lead).toBe("Weight is level, slower than your target.");
    // The interval reaches from a gain to a loss inside the target: nothing is judged yet.
    expect(unsure.pace?.sure).toBe(false);
    expect(unsure.verdict).toEqual({ where: "slow", text: "likely slower than target", tone: "mute" });
    expect(unsure.lead).toMatch(
      /^Losing 0\.\d\d kg a week, likely slower than your target\. The direction is not clear yet\.$/,
    );
    expect(unsure.state).toMatchObject({ tone: "mute", text: "Likely slower than target" });
  });

  it("marks a provisional rate, gives it no colour, and says the count once, in the lead", () => {
    // Arrange: a weigh-in every third day, so 8 in the last 28 days.
    const ds = sparse();

    // Act
    const w = bodyView(analyse(ds)).weight;

    // Assert
    expect(w.full).toBeNull();
    expect(w.pace).toBeNull();
    expect(w.target).toEqual({ minKg: 0.39, maxKg: 0.78, text: "Target: lose 0.39 to 0.78 kg a week" });
    expect(w.verdict).toEqual({ where: "on target", text: "inside target", tone: "mute" });
    expect(w.paceNote).toMatch(
      /^Between -0\.\d\d and -0\.\d\d\. Target: lose 0\.39 to 0\.78 kg a week, inside target\.$/,
    );
    expect(w.lead).toBe("Losing 0.59 kg a week, inside your target. Provisional: 8 of 14 weigh-ins so far.");
    expect(w.state).toMatchObject({ state: "forming", tone: "mute", text: "-0.59 kg a week, provisional" });
    expect(w.paceNote).not.toContain("weigh-ins");
  });

  it("leads with the action and the count while there is no rate, and still gives the target", () => {
    // Arrange: 4 weigh-ins.
    const ds = fixture();
    ds.weights = ds.weights.slice(-4);

    // Act
    const w = bodyView(analyse(ds)).weight;
    const none = bodyView(analyse(fixture({ weighIns: false }))).weight;

    // Assert
    expect(w.lead).toBe("Weigh in each morning: 4 of 14 weigh-ins so far for a weekly rate.");
    expect(w.verdict).toBeNull();
    expect(w.target?.text).toMatch(/^Target: lose 0\.3\d to 0\.7\d kg a week$/);
    expect(w.paceNote).toBe(w.target?.text);
    expect(w.state).toMatchObject({ state: "forming", tone: "mute", text: "4 of 14 weigh-ins so far" });
    // Without a weigh-in there is no trend to take the target from.
    expect(none.lead).toBe("Weigh in each morning: 0 of 14 weigh-ins so far for a weekly rate.");
    expect(none).toMatchObject({ aim: "none", target: null, verdict: null, paceNote: null });
  });

  it("sets no loss target for a goal that is reached, is not a loss, or is not set", () => {
    // Arrange: the trend is 77.9 kg.
    const withGoal = (goal: Profile["goal"]) => bodyView(analyse(fixture({ profile: { goal } }))).weight;

    // Act
    const reached = withGoal({ weightLowKg: 60, weightHighKg: 80, label: "" });
    const gain = withGoal({ weightLowKg: 82, weightHighKg: 83, label: "" });
    const unset = withGoal(null);

    // Assert: no target and no verdict, the rate in plain words, and no colour on it.
    expect(reached).toMatchObject({ aim: "reached", target: null, pace: null, verdict: null });
    expect(reached.lead).toBe("Goal reached. Losing 0.62 kg a week.");
    expect(reached.paceNote).toBe(
      "Between -0.67 and -0.57, from 28 weigh-ins. No loss target: the goal is reached.",
    );
    expect(reached.state).toMatchObject({ state: "in", tone: "good", text: "Goal reached" });
    expect(gain).toMatchObject({ aim: "gain", target: null, pace: null, verdict: null });
    expect(gain.lead).toBe(
      "Losing 0.62 kg a week. Your goal is above your weight, so there is no loss target.",
    );
    expect(gain.paceNote).toMatch(/No loss target: the goal is above the trend\.$/);
    expect(gain.state).toMatchObject({ tone: "mute", text: "-0.62 kg a week" });
    expect(unset).toMatchObject({ aim: "none", target: null, pace: null, verdict: null });
    expect(unset.lead).toBe("Losing 0.62 kg a week. No weight goal is set, so there is no target.");
    expect(unset.paceNote).toMatch(/No target: no weight goal is set\.$/);
    // A goal that is reached keeps its words while the rate is still to come.
    const few = fixture({ profile: { goal: { weightLowKg: 60, weightHighKg: 80, label: "" } } });
    few.weights = few.weights.slice(-4);
    const waiting = bodyView(analyse(few)).weight;
    expect(waiting.lead).toBe(
      "Goal reached. Weigh in each morning: 4 of 14 weigh-ins so far for a weekly rate.",
    );
    expect(waiting.state).toMatchObject({ tone: "good", text: "Goal reached" });
  });

  it("names the target in kg in the method notes", () => {
    const trend = METHODS.weightTrend?.how.join(" ") ?? "";
    const loss = METHODS.lossRate?.how.join(" ") ?? "";
    expect(loss).toContain("the default is 0.5-1.0%");
    expect(loss).toContain("times the trend weight");
    expect(loss).toContain("Only a goal below the trend");
    expect(trend).toContain("in kg a week, which is the target band");
  });
});

describe("Home: the Body tile", () => {
  const tileOf = (ds: DataSet) => homeView(analyse(ds)).tiles.find((t) => t.key === "body");

  it("names its number as the trend", () => {
    expect(tileOf(fixture())).toMatchObject({ value: "77.9", unit: "kg trend" });
  });

  it("gives the pace verdict of the full rate in a few words", () => {
    expect(tileOf(fixture())).toMatchObject({ state: "Inside target", tone: "good" });
  });

  it("gives the provisional rate, marked, in place of the count", () => {
    expect(tileOf(sparse())).toMatchObject({ state: "-0.59 kg a week, provisional", tone: "mute" });
  });

  it("gives the count while there is no rate", () => {
    const ds = fixture();
    ds.weights = ds.weights.slice(-4);
    expect(tileOf(ds)).toMatchObject({ unit: "kg trend", state: "4 of 14 weigh-ins so far", tone: "mute" });
  });
});

describe("Today: the weight panel says the rate as Body does", () => {
  it("gives the full rate with its verdict", () => {
    expect(todayView(analyse(fixture())).weight.rate).toBe("-0.62 kg a week, inside target");
  });

  it("gives the provisional rate, marked", () => {
    expect(todayView(analyse(sparse())).weight.rate).toBe("-0.59 kg a week, provisional");
  });

  it("gives the count while there is no rate", () => {
    const ds = fixture();
    ds.weights = ds.weights.slice(-4);
    expect(todayView(analyse(ds)).weight.rate).toBe("4 of 14 weigh-ins so far");
  });

  it("gives the full rate alone when there is no loss target to hold it against", () => {
    const ds = fixture({ profile: { goal: null } });
    expect(todayView(analyse(ds)).weight.rate).toBe("-0.62 kg a week");
  });
});
