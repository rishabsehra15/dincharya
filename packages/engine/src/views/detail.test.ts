import { describe, expect, it } from "vitest";
import { analyse } from "../analysis.ts";
import { fixture } from "../fixture.ts";
import { METHODS } from "../science.ts";
import { dateEpoch } from "../time.ts";
import {
  deviceGap,
  HR_AGREE_BPM,
  LOAD_LOOKBACK_DAYS,
  loadAgainst,
  loadReading,
  VIGOROUS_AGREE_MIN,
} from "../training.ts";
import type { DataSet, Workout } from "../types.ts";
import { heartView } from "./heart.ts";
import { patternsSummary, patternsView } from "./patterns.ts";
import { sleepView } from "./sleep.ts";
import { todayView } from "./today.ts";
import { trainingView, weekLead } from "./training.ts";

/** The fixture with each workout's device summary changed by `change`; null removes the summary. */
function withSummaries(change: (w: Workout, i: number) => Workout["tracker"] | null): DataSet {
  const ds = fixture();
  ds.workouts = ds.workouts.map((w, i) => {
    const tracker = change(w, i);
    const { tracker: _old, ...rest } = w;
    return tracker ? { ...rest, tracker } : rest;
  });
  return ds;
}

/** A 20-minute walk on `date` at `hour`, with the heart rate of those minutes set to `bpm`. */
function addWalk(ds: DataSet, date: string, hour: number, bpm: number): void {
  const start = dateEpoch(date) + hour * 3600;
  const end = start + 20 * 60;
  ds.workouts.push({
    id: `walk-${date}-${hour}`,
    start,
    end,
    off: 0,
    type: "WALKING",
    label: "walk",
    distanceM: 1500,
    activeSec: end - start,
    source: "Tracker",
  });
  for (let i = 0; i < ds.hr.length; i++) {
    const t = ds.hr.t[i] as number;
    if (t >= start && t < end) ds.hr.bpm[i] = bpm;
  }
}

describe("a session by the portal and by the device that recorded it", () => {
  it("really differs from 2 bpm and from 2 minutes, as the whole numbers the page shows", () => {
    // Arrange: the two thresholds.
    expect(HR_AGREE_BPM).toBe(1);
    expect(VIGOROUS_AGREE_MIN).toBe(1);

    // Act and assert: the gap is the device's whole number minus the portal's.
    expect(deviceGap(116.4, 116)).toBe(0);
    expect(deviceGap(116.4, 117)).toBe(1);
    expect(deviceGap(152.6, 157)).toBe(4);
    expect(deviceGap(82.4, 80)).toBe(-2);
    expect(deviceGap(null, 80)).toBeNull();
    expect(deviceGap(80, null)).toBeNull();
  });

  it("counts the sessions on which the two agree, and marks only the others", () => {
    // Arrange: 26 gym sessions whose device mean equals the portal's 115 bpm; 8 runs at 150 bpm
    // by the portal, of which the device says 151 for the first and 154 for the rest.
    let runs = 0;
    const ds = withSummaries((w) => {
      const t = w.tracker as NonNullable<Workout["tracker"]>;
      if (w.type !== "RUNNING") return { ...t, meanHr: 115 };
      return { ...t, meanHr: runs++ === 0 ? 151 : 154 };
    });

    // Act
    const v = trainingView(analyse(ds));

    // Assert: one line for all sessions; a gap only on the seven runs that really differ.
    expect(v.compare.hr).toMatchObject({ pairs: 34, agree: 27, within: 1, unit: "bpm", ready: true });
    expect(v.compare.vigorous).toMatchObject({ pairs: 34, agree: 26, within: 1, unit: "min", ready: true });
    expect(v.compare.line).toBe(
      "Mean heart rate agrees with the tracker within 1 bpm on 27 of 34 sessions, vigorous minutes within 1 min on 26 of 34.",
    );
    const gym = v.sessions.filter((s) => s.cls === "strength");
    expect(gym.every((s) => s.hrGap === null && s.vigorousGap === null)).toBe(true);
    const run = v.sessions.filter((s) => s.cls === "run");
    expect(run.map((s) => s.hrGap).sort()).toEqual([4, 4, 4, 4, 4, 4, 4, null]);
    expect(run.every((s) => s.vigorousGap === -10)).toBe(true);
    // Every picture of one number is drawn on one scale: the largest gap, and never under 5.
    expect(v.compare.hr.span).toBe(5);
    expect(v.compare.vigorous.span).toBe(10);
  });

  it("says nothing about a session that has no device summary", () => {
    // Arrange: the runs keep their summary, the gym sessions have none.
    const ds = withSummaries((w) => (w.type === "RUNNING" ? (w.tracker ?? null) : null));

    // Act
    const v = trainingView(analyse(ds));

    // Assert: only the runs are counted, and a gym session carries no gap.
    expect(v.compare.hr).toMatchObject({ pairs: 8, agree: 0 });
    expect(v.compare.line).toBe(
      "Mean heart rate agrees with the tracker within 1 bpm on 0 of 8 sessions, vigorous minutes within 1 min on 0 of 8.",
    );
    expect(v.sessions.filter((s) => s.cls === "strength").every((s) => s.hrGap === null)).toBe(true);
  });

  it("waits for five sessions with a summary, and says so in one line", () => {
    // Arrange: three sessions have a device summary, and all three differ.
    const ds = withSummaries((w, i) => (i < 3 ? { ...(w.tracker as object), meanHr: 190 } : null) as never);

    // Act
    const v = trainingView(analyse(ds));

    // Assert: no gap is drawn before the comparison starts.
    expect(v.compare.hr).toMatchObject({ pairs: 3, ready: false });
    expect(v.compare.line).toBe(
      "The tracker's own summary is on 3 sessions. The comparison with Dincharya starts at 5.",
    );
    expect(v.sessions.every((s) => s.hrGap === null && s.vigorousGap === null)).toBe(true);
    expect(trainingView(analyse({ ...fixture(), workouts: [] })).compare.line).toBeNull();
  });
});

describe("the sessions list", () => {
  it("marks a walk that stays below zone 1, and nothing else, as one to fold", () => {
    // Arrange: one walk at 100 bpm (36% of reserve) and one at 125 bpm (54%, zone 1).
    const ds = fixture();
    addWalk(ds, "2026-11-25", 13, 100);
    addWalk(ds, "2026-11-23", 13, 125);

    // Act
    const v = trainingView(analyse(ds));

    // Assert: a gym session at 115 bpm is below zone 1 as well, and is not folded.
    const walks = v.sessions.filter((s) => s.cls === "walk");
    expect(walks.map((s) => [s.date, s.belowZones])).toEqual([
      ["2026-11-25", true],
      ["2026-11-23", false],
    ]);
    expect(v.sessions.filter((s) => s.cls !== "walk").some((s) => s.belowZones)).toBe(false);
  });

  it("counts a week's gym sessions and runs as the plan counts them: 10 minutes or more", () => {
    // Arrange: a 9-minute strength record on the Monday of the last full week.
    const ds = fixture();
    const start = dateEpoch("2026-11-16") + 12 * 3600;
    ds.workouts.push({
      id: "short",
      start,
      end: start + 9 * 60,
      off: 0,
      type: "STRENGTH_TRAINING",
      label: "gym",
      distanceM: null,
      activeSec: 9 * 60,
      source: "Tracker",
    });

    // Act
    const week = trainingView(analyse(ds)).weeks.at(-2);

    // Assert: the table counts four records, the chart of the weeks three sessions and one run.
    expect(week).toMatchObject({ week: "2026-11-16", strengthSessions: 4, gymDone: 3, runDone: 1 });
  });
});

describe("the week in one line", () => {
  it("names only the kinds of session that are planned or were done", () => {
    const lead = (weekly: Record<number, "gym" | "run" | "rest">) =>
      weekLead(trainingView(analyse(fixture({ profile: { weekly } }))).plan);
    // A plan with both kinds names both.
    expect(lead({ 0: "rest", 1: "gym", 2: "rest", 3: "gym", 4: "rest", 5: "gym", 6: "run" })).toBe(
      "On plan: 2 of 3 gym sessions, 0 of 1 run done, next is Saturday.",
    );
    // No run in the plan: runs are not named.
    expect(lead({ 0: "rest", 1: "gym", 2: "rest", 3: "gym", 4: "rest", 5: "gym", 6: "rest" })).toBe(
      "On plan: 2 of 3 gym sessions done, next is Saturday.",
    );
    // Nothing planned.
    expect(lead({ 0: "rest", 1: "rest", 2: "rest", 3: "rest", 4: "rest", 5: "rest", 6: "rest" })).toBe(
      "No sessions planned this week.",
    );
  });
});

describe("fitness and fatigue", () => {
  it("reads two load numbers as level inside 10% or one point, and as above or below outside", () => {
    expect(loadAgainst(15, 7)).toBe("above");
    expect(loadAgainst(7, 15)).toBe("below");
    expect(loadAgainst(7.4, 6.5)).toBe("level");
    expect(loadAgainst(52, 48)).toBe("level");
    expect(loadAgainst(60, 48)).toBe("above");
  });

  it("gives each a plain reading from the numbers it already has", () => {
    // Arrange
    const point = (fitness: number, fatigue: number) => ({ load: 0, fitness, fatigue, form: 0 });

    // Act and assert: fitness against itself four weeks before, fatigue against fitness.
    expect(loadReading(point(6.7, 15.5), point(4.6, 3))).toEqual({
      fitness: "Up from 5 over four weeks",
      fatigue: "Above fitness: a harder week than your usual",
    });
    expect(loadReading(point(32, 21), point(40, 30))).toEqual({
      fitness: "Down from 40 over four weeks",
      fatigue: "Below fitness: an easier week than your usual",
    });
    expect(loadReading(point(32, 32.4), point(31.6, 30))).toEqual({
      fitness: "Level over four weeks",
      fatigue: "Level with fitness: a usual week for you",
    });
    expect(loadReading(point(3, 9), undefined).fitness).toBe("Four weeks of load are not on record yet");
    expect(LOAD_LOOKBACK_DAYS).toBe(28);
  });

  it("carries the reading in the training view, and names the rule in the method note", () => {
    // Arrange and act
    const load = trainingView(analyse(fixture())).load;

    // Assert
    expect(load?.fitnessText).toMatch(/^(Up from \d+|Down from \d+|Level) over four weeks$/);
    expect(load?.fatigueText).toMatch(/^(Above|Below|Level with) fitness: /);
    const note = METHODS.trainingLoad?.how.join(" ");
    expect(note).toContain("28 days before");
    expect(note).toContain("10%");
    expect(METHODS.hrZones?.how.join(" ")).toContain(
      "agree when they are at most 1 bpm apart, and vigorous minutes at most 1 minute apart",
    );
  });
});

describe("last night on the Sleep page", () => {
  it("holds the night's time asleep against the need, its clock times and the time awake", () => {
    // Arrange
    const a = analyse(fixture());

    // Act
    const v = sleepView(a);
    const today = todayView(a);

    // Assert: the same state and the same times as on Today; the fixture is awake for 30 minutes.
    expect(v.live).toBe(true);
    expect(v.lastNight).toMatchObject({
      date: "2026-11-27",
      late: false,
      bed: today.lastNight?.bed,
      wake: today.lastNight?.wake,
      napMin: 0,
    });
    expect(v.lastNight?.state).toEqual(today.states.sleep);
    expect(v.lastNight?.awakeMin).toBeCloseTo(30);
    expect(v.lastNight?.night).toEqual(v.ribbon.at(-1));
  });

  it("shows the newest earlier night while today's is not in, and none for a past day without one", () => {
    // Arrange: the night that ended today is missing.
    const full = fixture();
    const last = Math.max(...full.sleeps.map((x) => x.end));
    const ds = { ...full, sleeps: full.sleeps.filter((x) => x.end !== last) };

    // Act
    const live = sleepView(analyse(ds));
    const past = sleepView(analyse({ ...ds, now: ds.now + 3 * 86_400 }));

    // Assert
    expect(live.lastNight).toMatchObject({ date: "2026-11-26", late: true });
    expect(past.live).toBe(false);
    expect(past.lastNight).toBeNull();
    expect(sleepView(analyse({ ...full, sleeps: [] })).lastNight).toBeNull();
  });
});

describe("patterns and zone limits in one line or one picture", () => {
  it("sums the tested questions up in one line", () => {
    // Arrange and act
    const held = patternsView(analyse(fixture()));
    const none = patternsView(analyse({ ...fixture({ days: 3 }), workouts: [] }));

    // Assert
    expect(held.summary).toBe(`${held.tested} tested, ${held.findings.length} held up.`);
    expect(held.findings.length).toBeGreaterThan(0);
    expect(none.summary).toBe("No question has enough days yet.");
    expect(patternsSummary(10, 0)).toBe("10 tested, none held up.");
    expect(patternsSummary(10, 2)).toBe("10 tested, 2 held up.");
  });

  it("gives each zone limit the device's gap from the portal, on one scale", () => {
    // Arrange and act
    const v = heartView(analyse(fixture()));
    const none = heartView(analyse({ ...fixture(), trackerZones: [] }));

    // Assert: the device's limit minus the portal's; the scale holds the largest gap and at least 5.
    expect(v.thresholds.map((t) => t.gap)).toEqual(
      v.thresholds.map((t) => (t.tracker as number) - (t.portal as number)),
    );
    expect(v.thresholds.every((t) => t.gap !== null)).toBe(true);
    expect(v.thresholdSpan).toBe(Math.max(5, ...v.thresholds.map((t) => Math.abs(t.gap as number))));
    expect(none.thresholds.every((t) => t.gap === null)).toBe(true);
  });
});

describe("activity minutes by week, portal against the device", () => {
  it("gives the weeks one scale for the gap on the days both counted", () => {
    // Arrange and act
    const v = trainingView(analyse(fixture()));
    const gaps = v.weeks.map((w) =>
      w.shared ? Math.abs(Math.round(w.shared.tracker) - Math.round(w.shared.portal)) : 0,
    );

    // Assert: the largest gap of any week, and at least 10 minutes.
    expect(Math.max(...gaps)).toBeGreaterThan(10);
    expect(v.sharedSpan).toBe(Math.max(...gaps));
    expect(trainingView(analyse({ ...fixture(), zoneMinutesDaily: new Map() })).sharedSpan).toBe(10);
  });
});

describe("the one line of the comparison, in each case", () => {
  it("names only the number that has enough sessions, and counts one session as one", () => {
    // Arrange: the device's summary of a workout, with one of its numbers taken out.
    const summary = (w: Workout) => w.tracker as NonNullable<Workout["tracker"]>;
    const hrOnly = withSummaries((w) => ({ ...summary(w), vigorousMin: null }));
    const zonesOnly = withSummaries((w) => ({ ...summary(w), meanHr: null }));
    const few = withSummaries((w, i) => (i < 3 ? { ...summary(w), meanHr: null } : null));
    const one = withSummaries((w, i) => (i === 0 ? summary(w) : null));

    // Act
    const line = (ds: DataSet) => trainingView(analyse(ds)).compare.line;

    // Assert
    expect(line(hrOnly)).toBe("Mean heart rate agrees with the tracker within 1 bpm on 0 of 34 sessions.");
    expect(line(zonesOnly)).toBe(
      "Vigorous minutes agree with the tracker within 1 min on 26 of 34 sessions.",
    );
    expect(line(few)).toBe(
      "The tracker's own summary is on 3 sessions. The comparison with Dincharya starts at 5.",
    );
    expect(line(one)).toBe(
      "The tracker's own summary is on 1 session. The comparison with Dincharya starts at 5.",
    );
  });
});
