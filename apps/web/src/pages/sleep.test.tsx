import type { SleepView } from "@dincharya/engine";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { signal, sleepView } from "./fixtures.ts";
import { cells, fact, isBefore, open, panel, reset, SURFACES, sheet } from "./testing.ts";

afterEach(reset);

/** The sleep view with a change to its last night. */
const withNight = (night: Partial<NonNullable<SleepView["lastNight"]>>, over: Partial<SleepView> = {}) => {
  const v = sleepView(over);
  return { ...v, lastNight: v.lastNight && { ...v.lastNight, ...night } };
};

describe("Sleep: the night that opens the page", () => {
  it.each(SURFACES)("opens on the %s with last night against the need, before the averages", async (on) => {
    // Arrange and act
    open("/sleep", { sleep: sleepView() }, { on });
    const night = await panel("Last night");

    // Assert: the state gives the colour and the words; the averages come after the card.
    expect(night.getByText("6 h 02")).toHaveAttribute("data-tone", "out");
    expect(night.getByText("of 8 h")).toBeInTheDocument();
    expect(night.getByText("1 h 58 under need")).toHaveAttribute("data-tone", "out");
    expect(night.getByText("Fell asleep").nextElementSibling).toHaveTextContent("01:50");
    expect(night.getByText("Woke").nextElementSibling).toHaveTextContent("08:04");
    expect(night.getByText("Awake").nextElementSibling).toHaveTextContent("12 min");
    expect(night.queryByText("Naps, counted in")).toBeNull();
    expect(
      night.getByRole("img", {
        name: "Asleep from 01:50 to 08:04, awake for 12 min in between. Your target window is 23:30 to 07:30.",
      }),
    ).toBeInTheDocument();
    expect(isBefore(night.getByText("6 h 02"), screen.getByText("Last 7 nights"))).toBe(true);
  });

  it("states the need once when the state's words are only the need", async () => {
    // Arrange and act
    open("/sleep", { sleep: withNight({ state: signal("in", "ink", "7 h 30", "of 8 h") }) });
    const night = await panel("Last night");

    // Assert: no colour, and the number is not said again in the state's words.
    expect(night.getByText("7 h 30")).not.toHaveAttribute("data-tone");
    expect(night.getAllByText("of 8 h")).toHaveLength(1);
    expect(night.queryByText(/7 h 30 of 8 h/)).toBeNull();
  });

  it("keeps the words of a state that says more than the need, and words the need as the view does", async () => {
    // Arrange: a need of seven and a half hours that was met.
    const met = withNight(
      { state: signal("in", "good", "7 h 40", "Need met") },
      { needH: 7.5, need: "7 h 30" },
    );

    // Act
    open("/sleep", { sleep: met });
    const night = await panel("Last night");

    // Assert
    expect(night.getByText("of 7 h 30")).toBeInTheDocument();
    expect(night.getByText("Need met")).toHaveAttribute("data-tone", "good");
    expect(fact("Last 7 nights").getByText("Need 7 h 30")).toBeInTheDocument();
  });

  it("names an earlier night by its day while last night is not in, and says so", async () => {
    open("/sleep", { sleep: withNight({ date: "2026-12-01", late: true }) });
    const night = await panel("Night ending Tue 1 Dec");
    expect(night.getByText("Last night is not in yet.")).toBeInTheDocument();
    expect(screen.queryByText("Last night", { selector: "h2" })).toBeNull();
  });

  it("shows the target window and says what is missing when there is no night", async () => {
    open("/sleep", { sleep: sleepView({ lastNight: null }) });
    const night = await panel("Last night");
    expect(night.getByText("Last night is not in yet.")).toBeInTheDocument();
    expect(night.getByRole("img", { name: "Your target window, 23:30 to 07:30" })).toBeInTheDocument();
    expect(night.queryByText("Fell asleep")).toBeNull();
  });

  it("names a past day's night by its day, and says when that day has none", async () => {
    open("/sleep", { sleep: sleepView({ live: false, lastNight: null }) });
    const night = await panel("Night ending Wed 2 Dec");
    expect(night.getByText("No sleep recorded for this night.")).toBeInTheDocument();
    expect(night.queryByText(/yet/)).toBeNull();
  });

  it("counts naps in, and keeps one 24-hour clock for a long night and a window in the afternoon", async () => {
    // Arrange: a day sleeper with a window from 12:00 to 20:00, a night of 17 hours, and a nap.
    const sleeper = withNight(
      {
        state: signal("in", "good", "9 h 10", "Need met"),
        bed: "11:00",
        wake: "04:00",
        awakeMin: 40,
        napMin: 25,
        night: {
          date: "2026-12-02",
          start: 1020,
          end: 2040,
          asleepMin: 525,
          awake: [],
          naps: [],
          free: true,
        },
      },
      { target: { bed: 1080, wake: 120, bedText: "12:00", wakeText: "20:00" } },
    );

    // Act
    open("/sleep", { sleep: sleeper });
    const night = await panel("Last night");

    // Assert: green is for a need that was met; the dial has its four hours, midnight first.
    expect(night.getByText("9 h 10")).toHaveAttribute("data-tone", "good");
    expect(night.getByText("Naps, counted in").nextElementSibling).toHaveTextContent("25 min");
    const dial = night.getByRole("img", {
      name: "Asleep from 11:00 to 04:00, awake for 40 min in between. Your target window is 12:00 to 20:00.",
    });
    expect([...dial.querySelectorAll("text")].map((x) => x.textContent)).toEqual(["00", "06", "12", "18"]);
    expect(night.getByText("Target 12:00 to 20:00")).toBeInTheDocument();
  });
});

describe("Sleep: the averages", () => {
  it("takes its lead from the view, and writes every length of sleep as hours and minutes", async () => {
    // Arrange
    const sleep = sleepView();

    // Act
    open("/sleep", { sleep });

    // Assert
    expect(await screen.findByText(sleep.lead)).toBeInTheDocument();
    expect(fact("Last 7 nights").getByText("6 h 42")).not.toHaveAttribute("data-tone");
    expect(fact("Short over 14 days").getByText("20 h 48")).toHaveAttribute("data-tone", "out");
    expect(fact("Regularity index").getByText("78")).toBeInTheDocument();
    expect(fact("Regularity index").getByText("100 is the same times every day")).toBeInTheDocument();
    expect(fact("Bedtime").getByText("Varies by 53 min")).toBeInTheDocument();
    expect(fact("Later on free days").getByText("43 min")).toBeInTheDocument();
    expect(screen.queryByText(/\d\.\d h\b/)).toBeNull();
  });

  it("states each wait as the view gives it, with no number of its own", async () => {
    // Arrange: two nights of history.
    const v = sleepView({ lead: "28-day average: 2 of 14 nights so far." });
    const few = {
      ...v,
      summary: {
        ...v.summary,
        asleep7: null,
        asleep7Wait: "2 of 4 nights so far",
        asleep28: null,
        shortfall14h: null,
        shortfallTone: "ink",
        shortfallWait: "3 of 7 nights so far",
        sri: null,
        sriWait: "1 of 5 days in a row so far",
        bedMean: null,
        wakeMean: null,
        timingWait: "2 of 7 nights so far",
        bedSd: null,
        wakeSd: null,
        socialJetlagMin: null,
      },
    };

    // Act
    open("/sleep", { sleep: few });

    // Assert
    expect(await screen.findByText("28-day average: 2 of 14 nights so far.")).toBeInTheDocument();
    expect(fact("Last 7 nights").getByText("2 of 4 nights so far")).toBeInTheDocument();
    expect(fact("Short over 14 days").getByText("3 of 7 nights so far")).toBeInTheDocument();
    expect(fact("Regularity index").getByText("1 of 5 days in a row so far")).toBeInTheDocument();
    expect(fact("Bedtime").getByText("2 of 7 nights so far")).toBeInTheDocument();
    expect(fact("Wake time").getByText("2 of 7 nights so far")).toBeInTheDocument();
    expect(fact("Later on free days").getByText("Needs free and work nights")).toBeInTheDocument();
    expect(screen.queryByText(/needs \d+ nights/i)).toBeNull();
  });
});

describe("Sleep: the nights behind it", () => {
  it("draws the last nights in one picture, and reads one with the arrow keys", async () => {
    // Arrange
    open("/sleep", { sleep: sleepView() });
    const nights = await panel("Your last 28 nights");
    const picture = nights.getByRole("img", { name: /^Your last 2 nights on the clock/ });
    expect(nights.queryByRole("status")).toBeNull();

    // Act and assert: the newest night first, then the one before it, with its nap.
    fireEvent.keyDown(picture, { key: "ArrowLeft" });
    expect(nights.getByRole("status")).toHaveTextContent("Wed 2 Dec01:50 to 08:046 h 02 asleep");
    fireEvent.keyDown(picture, { key: "ArrowLeft" });
    expect(nights.getByRole("status")).toHaveTextContent("Nap 15:00 to 15:25");
    fireEvent.keyDown(picture, { key: "Escape" });
    expect(nights.queryByRole("status")).toBeNull();
  });

  it("gives the same nights as a table, the newest first", async () => {
    open("/sleep", { sleep: sleepView() });
    const nights = await panel("Your last 28 nights");
    expect(cells(sheet("Your last 28 nights: show as a table", nights))).toEqual([
      ["Night ending", "Bed", "Wake", "Asleep", "Awake 5 min or more", "Naps"],
      ["Wed 2 Dec", "01:50", "08:04", "6 h 02", "1 time", ""],
      ["Tue 1 Dec", "23:40", "07:20", "7 h 25", "", "15:00 to 15:25"],
    ]);
  });

  it("gives the mean of each weekday, and a dash for one without a night", async () => {
    // Arrange and act
    open("/sleep", { sleep: sleepView() });
    const week = await panel("By weekday");

    // Assert
    expect(week.getAllByText("6 h 30")).toHaveLength(6);
    expect(week.getByText("-").closest("li")).toHaveTextContent("Sun");
    const rows = cells(sheet("By weekday, 12 weeks: show as a table", week));
    expect(rows[1]).toEqual(["Monday", "6 h 30", "00:40", "11"]);
    expect(rows[7]).toEqual(["Sunday", "", "", "0"]);
  });
});
