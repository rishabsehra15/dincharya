import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { addDays } from "../format.ts";
import { plan, session, trainingView, walk, weekRow } from "./fixtures.ts";
import { cards, cells, fact, open, panel, reset, SURFACES, sheet } from "./testing.ts";

afterEach(reset);

const NOTHING_PLANNED = {
  ...plan,
  planned: { gym: 0, run: 0, optionalRun: 0 },
  done: { gym: 0, run: 0, other: 0 },
  missed: { gym: 0, run: 0 },
  days: [],
};
const runs = (n: number) =>
  Array.from({ length: n }, (_, i) => session(`run-${i}`, { date: addDays("2026-12-01", -i) }));

describe("Training: the week that opens the page", () => {
  it.each(SURFACES)("opens on the %s with the week against its plan, before the sessions", async (on) => {
    // Arrange and act
    open("/training", { training: trainingView() }, { on });
    const week = await panel("Week of 30 Nov");

    // Assert: the verdict of the view leads; each day says its plan and its status in the plan's words.
    expect(screen.getByText("Behind plan: 1 missed, 2 still to do this week.")).toBeInTheDocument();
    expect(week.getByText("1 of 4 done")).toBeInTheDocument();
    expect(week.getByText("Missed").closest("li")).toHaveAttribute("data-status", "missed");
    expect(week.getByText("Due today").closest("li")).toHaveAttribute("data-today", "true");
    expect(week.getByTitle("Walk (3)").closest("li")).toHaveAttribute("data-status", "missed");
    expect(cards().indexOf("Week of 30 Nov")).toBe(0);
    expect(cards()).toContain("Sessions");
  });

  it("counts nothing against a plan when nothing is planned", async () => {
    const training = trainingView({
      plan: NOTHING_PLANNED,
      planMet: null,
      lead: "No sessions planned this week.",
    });
    open("/training", { training });
    const week = await panel("Week of 30 Nov");
    expect(week.queryByText(/done$/)).toBeNull();
    const bars = await panel("Sessions a week");
    expect(
      bars.getByRole("img", {
        name: "Gym sessions and runs done in each of the last 2 weeks. The table holds the same numbers.",
      }),
    ).toBeInTheDocument();
    expect(bars.queryByText(/Your plan/)).toBeNull();
    expect(screen.queryByText(/Plan (not )?met in/)).toBeNull();
  });
});

describe("Training: load and intensity", () => {
  it("gives fitness and fatigue the reading the view made", async () => {
    open("/training", { training: trainingView() });
    await screen.findByRole("heading", { level: 1, name: "Training" });
    expect(fact("Fitness, 42-day load").getByText("7")).toBeInTheDocument();
    expect(fact("Fitness, 42-day load").getByText("Up from 5 over four weeks")).toBeInTheDocument();
    expect(
      fact("Fatigue, 7-day load").getByText("Above fitness: a harder week than your usual"),
    ).toBeInTheDocument();
  });

  it("says what each number needs while it is not there", async () => {
    open("/training", { training: trainingView({ load: null }) });
    await screen.findByRole("heading", { level: 1, name: "Training" });
    expect(fact("Fitness, 42-day load").getByText("Needs a cardio session")).toBeInTheDocument();
    expect(fact("Fatigue, 7-day load").getByText("Needs a cardio session")).toBeInTheDocument();
    expect(fact("Easy running stays under").getByText("Needs a resting heart rate")).toBeInTheDocument();
    const hard = await panel("How hard you train");
    expect(hard.getByText("Needs 30 minutes of cardio in the last 28 days.")).toBeInTheDocument();
    expect(hard.queryByRole("img")).toBeNull();
  });

  it("splits the cardio of 28 days into easy, moderate and hard", async () => {
    // Arrange
    const training = trainingView({
      distribution: { easy: 0.5, moderate: 0.2, hard: 0.3, minutes: 60 },
      zones: { floors: [106, 119, 133, 146, 166], rest: 52, max: 186, maxSource: "formula" },
    });

    // Act
    open("/training", { training });
    const hard = await panel("How hard you train");

    // Assert
    expect(hard.getByRole("img", { name: "Easy 50%, Moderate 20%, Hard 30%" })).toBeInTheDocument();
    expect(hard.getByText("No split is clearly best")).toBeInTheDocument();
    expect(fact("Easy running stays under").getByText("133 bpm")).toBeInTheDocument();
    expect(fact("Easy running stays under").getByText("Zone 2 starts at 119 bpm")).toBeInTheDocument();
  });
});

describe("Training: the sessions list", () => {
  /** The rows of the list: each names its day and the tracker that recorded it. */
  const rows = (list: ReturnType<typeof within>) => list.getAllByText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/);

  it("gives each session its day, its tracker and its numbers, each under its name", async () => {
    // Arrange: a run with every number, and a gym session without a heart rate.
    const gym = session("gym", {
      cls: "strength",
      date: "2026-11-30",
      minutes: 45,
      distanceKm: null,
      meanHr: null,
      vigorousMin: null,
      load: null,
      zones: null,
    });

    // Act
    open("/training", { training: trainingView({ sessions: [session("run"), gym] }) });
    const list = await panel("Sessions");

    // Assert
    const run = within(list.getByText("Tue 1 Dec, Test Band").closest("li") as HTMLElement);
    expect(run.getByText("Run")).toBeInTheDocument();
    expect(fact("Time", run).getByText("30 min")).toBeInTheDocument();
    expect(fact("Distance", run).getByText("5.0 km")).toBeInTheDocument();
    expect(fact("Mean heart rate", run).getByText("150")).toBeInTheDocument();
    expect(fact("Vigorous", run).getByText("25 min")).toBeInTheDocument();
    expect(fact("Load", run).getByText("40")).toBeInTheDocument();
    expect(
      run.getByRole("img", {
        name: "zone 1: 0 min, zone 2: 10 min, zone 3: 10 min, zone 4: 5 min, zone 5: 0 min",
      }),
    ).toBeInTheDocument();
    const lift = within(list.getByText("Mon 30 Nov, Test Band").closest("li") as HTMLElement);
    expect(lift.getByText("Strength")).toBeInTheDocument();
    expect(lift.getAllByRole("term").map((t) => t.textContent)).toEqual(["Time"]);
    expect(lift.getByText("HR unavailable")).toBeInTheDocument();
  });

  it("says in one line how far the tracker agrees, and draws only a session that really differs", async () => {
    // Arrange: one session agrees, one differs by 4 bpm, one has no summary of the tracker.
    const line =
      "Mean heart rate agrees with the tracker within 1 bpm on 1 of 2 sessions, vigorous minutes within 1 min on 2 of 2.";
    const v = trainingView();
    const sessions = [
      session("agrees"),
      session("differs", {
        date: "2026-11-22",
        meanHr: 153.2,
        trackerMeanHr: 157,
        hrGap: 4,
        source: "Woodway",
      }),
      session("alone", { date: "2026-11-17", trackerMeanHr: null, trackerVigorousMin: null }),
    ];

    // Act
    open("/training", { training: { ...v, sessions, compare: { ...v.compare, line } } });
    const list = await panel("Sessions");

    // Assert: the comparison is one line, and one picture is drawn.
    expect(list.getByText(line)).toBeInTheDocument();
    const pictures = list.getAllByRole("img", { name: /^Dincharya / });
    expect(pictures).toHaveLength(1);
    expect(pictures[0]).toHaveAccessibleName("Dincharya 153 bpm, Woodway 157 bpm");
    expect(pictures[0]?.closest("li")).toHaveTextContent("Sun 22 Nov, Woodway");
    expect(list.getByText("The tracker's own number, where the two differ")).toBeInTheDocument();
  });

  it("explains no ring while no session differs", async () => {
    open("/training", { training: trainingView() });
    const list = await panel("Sessions");
    expect(list.queryByText(/where the two differ/)).toBeNull();
    expect(list.queryByRole("img", { name: /^Dincharya / })).toBeNull();
  });

  it("puts each of two numbers on the side of its own mark", async () => {
    // Arrange: the tracker says 4 bpm more and 2 vigorous minutes fewer.
    const run = session("run", { meanHr: 153, hrGap: 4, vigorousMin: 2, vigorousGap: -2, source: "Woodway" });

    // Act
    open("/training", { training: trainingView({ sessions: [run] }) }, { on: "phone" });
    const pictures = (await panel("Sessions")).getAllByRole("img", { name: /^Dincharya / });

    // Assert: Dincharya's number is first when the tracker says more, last when it says fewer.
    expect(pictures.map((x) => x.getAttribute("aria-label"))).toEqual([
      "Dincharya 153 bpm, Woodway 157 bpm",
      "Dincharya 2 min, Woodway 0 min",
    ]);
    expect(pictures.map((x) => x.textContent)).toEqual(["153157", "02"]);
  });

  it.each([
    ["website", 10, 12],
    ["phone", 5, 7],
  ] as const)(
    "lists on the %s the newest %i sessions, then all of them, then the walks",
    async (on, first, all) => {
      // Arrange: more runs than the list starts with, and one walk below zone 1.
      const sessions = [...runs(all), walk("walk", { date: "2026-11-01" })];

      // Act
      open("/training", { training: trainingView({ sessions }) }, { on });
      const list = await panel("Sessions");

      // Assert: the walks' control comes after the list is whole.
      expect(rows(list)).toHaveLength(first);
      expect(list.queryByRole("button", { name: /below zone 1/ })).toBeNull();
      fireEvent.click(list.getByRole("button", { name: `Show all ${all} sessions` }));
      expect(rows(list)).toHaveLength(all);
      fireEvent.click(list.getByRole("button", { name: "Show 1 walk below zone 1" }));
      expect(rows(list)).toHaveLength(all + 1);
    },
  );

  it("shows a list that fits whole, with no control", async () => {
    open("/training", { training: trainingView({ sessions: runs(10) }) });
    const list = await panel("Sessions");
    expect(rows(list)).toHaveLength(10);
    expect(list.queryByRole("button", { name: /^Show/ })).toBeNull();
  });

  it("folds the walks that stay below zone 1 behind one control", async () => {
    // Arrange: a run, and two walks below zone 1.
    const sessions = [session("run"), walk("walk-1"), walk("walk-2")];
    open("/training", { training: trainingView({ sessions }) });
    const list = await panel("Sessions");
    expect(rows(list)).toHaveLength(1);

    // Act and assert: shown, then folded again.
    fireEvent.click(list.getByRole("button", { name: "Show 2 walks below zone 1" }));
    expect(rows(list)).toHaveLength(3);
    expect(list.getAllByText("below zone 1")).toHaveLength(2);
    const hide = list.getByRole("button", { name: "Hide 2 walks below zone 1" });
    expect(hide).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(hide);
    expect(rows(list)).toHaveLength(1);
  });

  it("says so when every session is a walk below zone 1, and offers them", async () => {
    open("/training", { training: trainingView({ sessions: [walk("walk")] }) });
    const list = await panel("Sessions");
    expect(list.getByText("No run or strength session in the last 60 days.")).toBeInTheDocument();
    expect(list.getByRole("button", { name: "Show 1 walk below zone 1" })).toBeInTheDocument();
  });

  it("says that there were no workouts, with no legend and no control", async () => {
    open("/training", { training: trainingView({ sessions: [] }) });
    const list = await panel("Sessions");
    expect(list.getByText("No workouts in the last 60 days.")).toBeInTheDocument();
    expect(list.queryByText("Minutes in zones 1 to 5")).toBeNull();
  });
});

describe("Training: the weeks", () => {
  it("draws the sessions of the weeks against the plan, and says in how many it was met", async () => {
    // Arrange and act
    const v = trainingView();
    open("/training", { training: v });
    const weeks = await panel("Sessions a week");

    // Assert: the picture, the plan's line in the legend, and one line of words.
    expect(
      weeks.getByRole("img", {
        name: "Gym sessions and runs done in each of the last 2 weeks, against a plan of 4 a week. This week: 1 of 4. The table holds the same numbers.",
      }),
    ).toBeInTheDocument();
    expect(weeks.getByText("Your plan, 4 a week")).toBeInTheDocument();
    expect(screen.getAllByText("Plan met in 1 of the last 11 weeks.")).toHaveLength(1);
    expect(weeks.getByText("Plan met in 1 of the last 11 weeks.")).toBeInTheDocument();
    // What a past week is held against stands in the note behind the card.
    const note = await weeks.findByRole("button", { name: /^How a week is counted/ });
    fireEvent.click(note);
    expect(within(screen.getByRole("dialog")).getByText(v.planMet?.note ?? "")).toBeInTheDocument();
  });

  it("counts the weeks in the table as the chart does, sessions of 10 minutes or more", async () => {
    // Arrange: seven strength sessions and four runs, of which five and three count for the plan.
    const week = weekRow("2026-11-23", {
      strengthMin: 300,
      strengthSessions: 7,
      runs: 4,
      runKm: 12,
      gymDone: 5,
      runDone: 3,
      activityMin: 200,
    });

    // Act
    open("/training", { training: trainingView({ weeks: [week] }) });
    const table = sheet("Week by week: show as a table", await panel("Sessions a week"));

    // Assert: the count is the plan's count; the time and the distance are of all sessions.
    expect(cells(table)).toEqual([
      ["Week of", "Gym", "Runs", "Cardio load", "Activity min", "Zones 1 to 5"],
      ["23 Nov", "5 (5 h 00)", "3 (12.0 km)", "0", "200", "no cardio"],
    ]);
  });

  it("draws the two sums of the shared days as one picture in each week's row", async () => {
    // Arrange: one week in which both counted four days, and one in which the two agree.
    const training = trainingView({
      weeks: [
        weekRow("2026-11-16", { shared: { days: 7, portal: 200, tracker: 200 } }),
        weekRow("2026-11-23", { cardioLoad: 64, shared: { days: 4, portal: 148.2, tracker: 64 } }),
      ],
      sharedSpan: 84,
      comparableDays: 7,
    });

    // Act
    open("/training", { training });
    const table = sheet("Week by week: show as a table", await panel("Sessions a week"));

    // Assert: one picture holds both numbers; the days that both counted have a column.
    expect(table.getByRole("columnheader", { name: "Days counted by both" })).toBeInTheDocument();
    expect(
      table.getByRole("columnheader", { name: "Dincharya and Test Band on those days" }),
    ).toBeInTheDocument();
    const newest = within(table.getByRole("row", { name: /^23 Nov/ }));
    expect(newest.getByRole("img", { name: "Dincharya 148 min, Test Band 64 min" })).toBeInTheDocument();
    expect(newest.getByText("below zone 1")).toBeInTheDocument();
    const same = within(table.getByRole("row", { name: /^16 Nov/ }));
    expect(same.getByRole("img", { name: "Dincharya 200 min, Test Band 200 min" })).toHaveTextContent(
      "200200",
    );
  });

  it("explains the tracker's ring once a week was counted in full by both", async () => {
    // Arrange
    const shared = { days: 7, portal: 160, tracker: 130 };
    const training = trainingView({
      weeks: [
        weekRow("2026-11-23", { activityMin: 160, shared }),
        weekRow("2026-11-30", { activityMin: 40 }),
      ],
      comparableDays: 9,
    });

    // Act
    open("/training", { training });
    const minutes = await panel("Activity minutes a week");

    // Assert
    expect(
      minutes.getByRole("img", {
        name: "Activity minutes in each of the last 2 weeks, against the guideline of 150. This week: 40. The table holds the same numbers.",
      }),
    ).toBeInTheDocument();
    expect(minutes.getByText("Test Band")).toBeInTheDocument();
    expect(minutes.getByText(/^The ring is Test Band's own count/)).toBeInTheDocument();
  });

  it("says when the comparison starts while the tracker has counted too few days", async () => {
    const training = trainingView({ comparableDays: 1 });
    open("/training", { training });
    const minutes = await panel("Activity minutes a week");
    expect(
      minutes.getByText(
        "Test Band has counted zone minutes on 1 day. The comparison with Dincharya starts at 7.",
      ),
    ).toBeInTheDocument();
    expect(minutes.queryByText("Test Band")).toBeNull();
  });
});
