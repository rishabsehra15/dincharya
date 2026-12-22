import type { Check, WeekView } from "@dincharya/engine";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { weekView } from "./fixtures.ts";
import { cards, fact, open, panel, reset, SURFACES } from "./testing.ts";

afterEach(reset);

const check = (
  key: string,
  label: string,
  state: Check["state"],
  tone: Check["tone"],
  tag: string,
  finding: string,
  action: string | null = null,
): Check => ({ key, label, state, tone, tag, finding, action });

// The order of the view: needs a change, watch, waiting for data, good.
const checks = [
  check(
    "shr",
    "Sleeping heart rate",
    "act",
    "out",
    "Above your range",
    "Sleeping heart rate is 6.1 bpm above normal, 4 bpm or more for 3 nights running.",
    "Rest today.",
  ),
  check(
    "gym",
    "Strength sessions",
    "act",
    "out",
    "Missed",
    "1 missed, 1 of 3 done. Next is Thursday.",
    "Do the missed gym session on Friday.",
  ),
  check(
    "sleep",
    "Sleep",
    "watch",
    "caution",
    "Watch",
    "6 h 55 a night on average against a need of 8 h.",
    "Asleep by 23:30.",
  ),
  check(
    "weight",
    "Weight",
    "unknown",
    "mute",
    "7 of 14 weigh-ins so far",
    "Provisional: -0.50 kg a week, inside the target of 0.41 to 0.81 kg a week.",
    "Weigh in every morning to confirm the rate.",
  ),
  check("run", "Runs", "good", "mute", "Not due yet", "No run due yet. Next is Sunday."),
  check("steps", "Steps", "good", "good", "On track", "10,400 a day on average; 2 of 2 days reached 10,000."),
  check("extra", "Gym, part done", "good", "ink", "On track", "1 of 3 done. Next is Thursday."),
];

/** The Week page of `view`, once it is on screen. */
async function openWeek(view: Partial<WeekView>, title = "This week", path = "/week") {
  const app = open(path, { week: weekView(view) });
  await screen.findByRole("heading", { level: 1, name: title });
  return app;
}
/** The review's card with this name. */
const card = (label: string) => {
  const el = screen.getByRole("heading", { level: 2, name: label }).closest("li") as HTMLElement;
  return { el, ...within(el) };
};

describe("Week: the plan that opens the page", () => {
  it.each(SURFACES)("opens on the %s with what was planned and done, in the plan's own words", async (on) => {
    // Arrange and act
    open("/week", { week: weekView({ checks }) }, { on });
    const plan = await panel("Planned and done");

    // Assert: a badge a day; three walks do not make a gym day done.
    expect(cards()[0]).toBe("Planned and done");
    const day = (word: string) => plan.getByText(word).closest("li") as HTMLElement;
    expect(day("Done")).toHaveAttribute("data-status", "done");
    expect(day("Missed")).toHaveAttribute("data-status", "missed");
    expect(within(day("Missed")).getByTitle("Walk (3)")).toBeInTheDocument();
    expect(day("Due today")).toHaveAttribute("data-today", "true");
  });

  it("uses the same word for a missed session in the plan and in the review", async () => {
    await openWeek({ checks });
    expect((await panel("Planned and done")).getByText("Missed")).toBeInTheDocument();
    expect(card("Strength sessions").getByText("Missed")).toBeInTheDocument();
  });
});

describe("Week: the review as the view gives it", () => {
  it("counts an orange card that has no action as one outside its range, so the lead agrees with the colours", async () => {
    // Arrange: one card needs a change; a second one is outside its range with no action.
    const rows = [
      checks[1] as Check,
      check("shr", "Sleeping heart rate", "watch", "out", "Above your range", "Above it on 2 nights."),
    ];

    // Act
    await openWeek({ checks: rows });

    // Assert
    expect(screen.getByText(/1 thing needs a change, 1 more is outside its range\.$/)).toBeInTheDocument();
  });

  it("lists the cards in the order of the view, the ones that need a change first", async () => {
    await openWeek({ checks });
    const review = within(screen.getByRole("list", { name: "Review" }));
    expect(review.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(
      checks.map((c) => c.label),
    );
    expect(screen.getByText("30 Nov to 6 Dec, in progress. 2 things need a change.")).toBeInTheDocument();
  });

  it("draws each card in the one tone the view gives, with its tag", async () => {
    // Arrange and act
    await openWeek({ checks });

    // Assert: every card, whatever its state.
    for (const c of checks) {
      expect(card(c.label).el, c.key).toHaveAttribute("data-tone", c.tone);
      expect(card(c.label).getByText(c.tag), c.key).toBeInTheDocument();
      expect(card(c.label).getByText(c.finding), c.key).toBeInTheDocument();
    }
    // A card with nothing due yet is not green, and says so.
    expect(card("Runs").el).not.toHaveAttribute("data-tone", "good");
    expect(card("Runs").queryByText("On track")).toBeNull();
  });

  it("shows the one action of each card that has one, before what was found", async () => {
    // Arrange and act
    await openWeek({ checks });

    // Assert
    for (const c of checks) {
      const said = [...card(c.label).el.querySelectorAll("p")].map((p) => p.textContent);
      expect(said, c.key).toEqual(c.action ? [c.action, c.finding] : [c.finding]);
    }
  });

  it("says that nothing needs a change when no card does", async () => {
    await openWeek({ checks: checks.filter((c) => c.state !== "act") });
    expect(screen.getByText(/in progress\. Nothing needs a change\.$/)).toBeInTheDocument();
  });
});

describe("Week: the averages", () => {
  it("takes the counts and the waits from the view, and writes time as hours and minutes", async () => {
    // Arrange and act
    await openWeek({});

    // Assert: 6.54 h a night is 6 h 32, and 0.45 h more than the week before is 27 min.
    expect(fact("Sleep a night").getByText("6 h 32")).toBeInTheDocument();
    expect(
      fact("Sleep a night").getByText("3 nights. +27 min on the same days the week before"),
    ).toBeInTheDocument();
    expect(fact("Average weight").getByText("1 weigh-in. Nothing to compare with")).toBeInTheDocument();
    // A value that waits says what there is against what it needs, once.
    expect(fact("Steps a day").getByText("1 of 3 finished days so far")).toBeInTheDocument();
    expect(fact("Sleeping heart rate").getByText("2 of 3 nights so far")).toBeInTheDocument();
    expect(screen.queryByText(/1 finished days|1 nights|Needs 3/)).toBeNull();
    expect(screen.getAllByText(/finished day/)).toHaveLength(1);
  });

  it("writes a week level with the one before, and one with fewer steps, in the same way", async () => {
    // Arrange: the same sleep as the week before, and fewer steps.
    const v = weekView();
    await openWeek({
      sleep: { ...v.sleep, avgH: { now: 6.54, before: 6.541 } },
      steps: { avg: { now: 8000, before: 9000 }, days: 3, goalDays: 1, count: "3 finished days", wait: null },
      shr: { now: 58.2, before: 58.2, wait: null },
    });

    // Assert
    expect(
      fact("Sleep a night").getByText("3 nights. Level with the same days the week before"),
    ).toBeInTheDocument();
    expect(
      fact("Steps a day").getByText("3 finished days. -1,000 steps on the same days the week before"),
    ).toBeInTheDocument();
    expect(
      fact("Sleeping heart rate").getByText("Level with the same days the week before"),
    ).toBeInTheDocument();
  });

  it("sets a finished week against the whole week before, a shorter one in minutes too", async () => {
    // Arrange: 1 h 05 less sleep a night than the week before.
    const v = weekView();
    await openWeek({ complete: true, sleep: { ...v.sleep, avgH: { now: 6.5, before: 7.58 } } });

    // Assert
    expect(fact("Sleep a night").getByText("3 nights. -1 h 05 on the week before")).toBeInTheDocument();
  });
});

describe("Week: another week", () => {
  it("opens the week before on its Sunday, and has nothing after this week", async () => {
    // Arrange
    const { router } = await openWeek({});
    const turn = within(screen.getByRole("group", { name: "Week" }));
    expect(turn.getByRole("button", { name: "Week after" })).toBeDisabled();
    expect(turn.getByRole("button", { name: "This week" })).toBeDisabled();

    // Act
    fireEvent.click(turn.getByRole("button", { name: "Week before" }));

    // Assert
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-11-29" }));
  });

  it("names a past week by its Monday, and leads back to this week without a date", async () => {
    // Arrange: the finished week before this one.
    const past = { week: "2026-11-23", end: "2026-11-29", complete: true, isCurrent: false };
    const { router } = await openWeek(past, "Week of 23 Nov", "/week?date=2026-11-29");
    expect(screen.getByText("23 Nov to 29 Nov. Nothing needs a change.")).toBeInTheDocument();

    // Act: the week after is this one.
    fireEvent.click(screen.getByRole("button", { name: "Week after" }));

    // Assert
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });
});
