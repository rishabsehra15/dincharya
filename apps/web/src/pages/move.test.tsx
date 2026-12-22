import type { MoveView } from "@dincharya/engine";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { moveView, signal } from "./fixtures.ts";
import { cells, fact, isBefore, measuredAt, open, panel, reset, SURFACES, sheet } from "./testing.ts";

afterEach(reset);

const steps = (over: Partial<MoveView["steps"]>) => ({ ...moveView().steps, ...over });

describe("Move: the steps that open the page", () => {
  it.each(SURFACES)("opens on the %s with the day's steps against the goal", async (on) => {
    // Arrange and act
    open("/move", { move: moveView() }, { on });
    const day = await panel("Steps today");

    // Assert: the number, its state, the goal, and where a usual day would be.
    expect(day.getByText("4,284")).toBeInTheDocument();
    expect(day.getByText("5,716 to goal")).not.toHaveAttribute("data-tone");
    expect(day.getByText("of 10,000")).toBeInTheDocument();
    expect(
      day.getByRole("img", { name: "4,284 steps of a goal of 10,000. A usual day has 4,000 by now" }),
    ).toBeInTheDocument();
    expect(isBefore(day.getByText("4,284"), screen.getByText("Still while awake"))).toBe(true);
    expect(
      screen.getByText("4,284 steps so far, 284 more than a usual day by 14:00. 5,716 to goal."),
    ).toBeInTheDocument();
  });

  it("words the goal of a day that is over from the day's state, in its colour", async () => {
    // Arrange: a past day under its goal.
    const move = moveView({
      live: false,
      steps: steps({
        today: 9057,
        usualByNow: null,
        toGoal: 943,
        state: signal("out", "out", "9,057", "943 under goal"),
      }),
    });

    // Act
    open("/move", { move });

    // Assert
    expect(await screen.findByText("9,057 steps. 943 under goal.")).toBeInTheDocument();
    const day = await panel("Steps");
    expect(day.getByText("943 under goal")).toHaveAttribute("data-tone", "out");
    expect(day.getByRole("img", { name: "9,057 steps of a goal of 10,000" })).toBeInTheDocument();
  });

  it("says that no steps are counted yet on the day itself", async () => {
    const none = steps({
      today: null,
      toGoal: null,
      usualByNow: null,
      state: signal("none", "mute", null, "No steps yet"),
    });
    open("/move", { move: moveView({ steps: none }) });
    expect(await screen.findByText("No steps counted yet today.")).toBeInTheDocument();
    const day = await panel("Steps today");
    expect(day.getByRole("img", { name: "No steps counted" })).toBeInTheDocument();
    expect(day.getByText("-")).toBeInTheDocument();
    expect(day.getByText("No steps yet")).toBeInTheDocument();
  });

  it("does not say today on a day that is over", async () => {
    // Arrange: a past day without a step count.
    const none = steps({
      today: null,
      toGoal: null,
      usualByNow: null,
      state: signal("none", "mute", null, "No steps counted"),
    });

    // Act
    open("/move", { move: moveView({ live: false, steps: none }) });

    // Assert
    expect(await screen.findByText("No steps were counted on this day.")).toBeInTheDocument();
    expect(fact("Brisk minutes").getByText("12")).toBeInTheDocument();
    // The sidebar keeps its link to Today; the page itself has no such word.
    expect(within(screen.getByRole("main")).queryByText(/today/i)).toBeNull();
  });
});

describe("Move: the facts", () => {
  it("writes still time as hours and minutes, and the wait of a usual day as the view gives it", async () => {
    // Arrange
    const move = moveView({
      steps: steps({ median28: null, usualWait: "4 of 10 days so far" }),
      still: { hours: 15.2, longest: 120, bouts30: 1, median28h: null, wait: null },
    });

    // Act
    open("/move", { move });
    await screen.findByRole("heading", { level: 1, name: "Move" });

    // Assert
    const still = fact("Still while awake");
    expect(still.getByText("15 h 12")).toBeInTheDocument();
    expect(still.getByText("Longest stretch 2 h 00. 1 stretch of 30 min or more")).toBeInTheDocument();
    expect(fact("A usual day").getByText("4 of 10 days so far")).toBeInTheDocument();
    expect(screen.queryByText(/Needs 10 days|15\.2/)).toBeNull();
    expect(fact("Brisk minutes today").getByText("12")).toBeInTheDocument();
  });

  it("says why still time is not counted, in the words of the view", async () => {
    const wait = "The tracker was worn for 3 h so far";
    const move = moveView({ still: { hours: null, longest: null, bouts30: null, median28h: null, wait } });
    open("/move", { move });
    await screen.findByRole("heading", { level: 1, name: "Move" });
    expect(fact("Still while awake").getByText(wait)).toBeInTheDocument();
  });

  it("colours the week's activity minutes as the view says", async () => {
    const week = { ...moveView().week, activityMin: 160, tone: "good" as const };
    open("/move", { move: moveView({ week }) });
    await screen.findByRole("heading", { level: 1, name: "Move" });
    expect(fact("Activity minutes this week").getByText("160")).toHaveAttribute("data-tone", "good");
  });

  it("leaves the tracker's activity minutes to the chart once the comparison has started", async () => {
    const week = { ...moveView().week, shared: { days: 3, portal: 139, tracker: 123 } };
    open("/move", { move: moveView({ week, comparableDays: 7 }) });
    await screen.findByRole("heading", { level: 1, name: "Move" });
    const cell = fact("Activity minutes this week");
    expect(cell.getByText("Guideline 150-300")).toBeInTheDocument();
    expect(cell.queryByText(/123/)).toBeNull();
  });

  it("says in one line when the comparison starts", async () => {
    open("/move", { move: moveView({ comparableDays: 6 }) });
    await screen.findByRole("heading", { level: 1, name: "Move" });
    expect(
      fact("Activity minutes this week").getByText(
        "Guideline 150-300. Test Band has counted 6 days; the comparison starts at 7",
      ),
    ).toBeInTheDocument();
  });
});

describe("Move: the hours of two weeks", () => {
  it("says each hour in words: its steps, or that it was slept through", async () => {
    // Arrange and act
    open("/move", { move: moveView() });
    const hours = await panel("When you move");

    // Assert: a row a day, with 24 hours after its name.
    const table = within(hours.getByRole("table", { name: "Steps in each hour of the last 14 days" }));
    const day = within(table.getByRole("row", { name: /^We 2/ }));
    const said = day.getAllByRole("cell").map((c) => c.textContent);
    expect(said).toHaveLength(24);
    expect(said.slice(5, 11)).toEqual(["asleep", "asleep", "0 steps", "1,200 steps", "1 step", "0 steps"]);
  });
});

describe("Move: the day against a usual day", () => {
  const TITLE = "Today against a usual day";
  const picture = (day: { getByRole: typeof screen.getByRole }) =>
    day.getByRole("img", { name: /^Steps through the day/ });
  const shape = (over: Partial<MoveView["shape"]>) => ({ ...moveView().shape, ...over });

  it("draws the chart at the width it was measured, not as a picture that is scaled", async () => {
    // Arrange: a phone-wide panel.
    measuredAt(326);

    // Act
    open("/move", { move: moveView() });
    const chart = picture(await panel(TITLE));

    // Assert: the drawing is as wide as its box, so its text keeps its own size at every width.
    expect(chart.getAttribute("width")).toBe("326");
    expect(chart.hasAttribute("viewBox")).toBe(false);
    const ticks = [...chart.querySelectorAll("text[class*='tick']")].map((t) => t.textContent);
    expect(ticks).toEqual(expect.arrayContaining(["0", "2,000", "10,000", "00:00", "12:00", "Goal 10,000"]));
    // The y axis says its unit once, as the other charts do.
    expect([...chart.querySelectorAll("text[class*='axisUnit']")].map((t) => t.textContent)).toEqual([
      "steps",
    ]);
  });

  it("keeps every y label inside the drawing", async () => {
    // Arrange and act
    measuredAt(240);
    open("/move", { move: moveView() });
    const chart = picture(await panel(TITLE));
    const labels = [...chart.querySelectorAll("text[text-anchor='end'][class*='tick']")].filter((t) =>
      /^[\d,]+$/.test(t.textContent ?? ""),
    );

    // Assert: without a canvas a character is taken to be at most 7.6 px wide at this size.
    expect(labels.length).toBeGreaterThan(2);
    for (const t of labels) {
      expect(Number(t.getAttribute("x")) - (t.textContent ?? "").length * 7.6).toBeGreaterThanOrEqual(0);
    }
    // A plot this narrow has room for three times of day, not five.
    const times = [...chart.querySelectorAll("text[class*='tick']")]
      .map((t) => t.textContent ?? "")
      .filter((t) => /^\d\d:00$/.test(t));
    expect(times).toEqual(["00:00", "12:00", "00:00"]);
  });

  it("gives the chart's numbers as a table in a sheet, an hour in each row", async () => {
    // Arrange and act
    open("/move", { move: moveView() });
    const rows = cells(sheet("Steps by hour: show as a table", await panel(TITLE)));

    // Assert: a head and 24 hours; an hour still to come has no count for this day.
    expect(rows).toHaveLength(25);
    expect(rows[0]).toEqual(["By", "This day", "Usual day"]);
    expect(rows[1]).toEqual(["01:00", "0", "0"]);
    expect(rows[14]).toEqual(["14:00", "4,284", "4,000"]);
    expect(rows[15]).toEqual(["15:00", "", "4,500"]);
    expect(rows[24]).toEqual(["24:00", "", "9,000"]);
  });

  it("leaves the usual day out of the table while there is none", async () => {
    open("/move", { move: moveView({ shape: shape({ usual: null }) }) });
    const rows = cells(sheet("Steps by hour: show as a table", await panel(TITLE)));
    expect(rows[0]).toEqual(["By", "This day"]);
    // Only the hours that have a count are rows.
    expect(rows).toHaveLength(15);
  });

  it("has no table and no reading for a day without a count", async () => {
    open("/move", { move: moveView({ shape: { hours: [], today: [], usual: null } }) });
    const day = await panel(TITLE);
    expect(day.queryByRole("button", { name: /show as a table/ })).toBeNull();
    fireEvent.keyDown(picture(day), { key: "ArrowLeft" });
    expect(day.queryByRole("status")).toBeNull();
    fireEvent.pointerMove(picture(day), { clientX: 100, pointerType: "mouse" });
    expect(day.queryByRole("status")).toBeNull();
  });

  it("starts at the newest counted hour, whichever arrow key comes first", async () => {
    open("/move", { move: moveView() });
    const day = await panel(TITLE);
    fireEvent.keyDown(picture(day), { key: "ArrowRight" });
    expect(within(day.getByRole("status")).getByText("By 14:00")).toBeInTheDocument();
    fireEvent.keyDown(picture(day), { key: "ArrowRight" });
    expect(within(day.getByRole("status")).getByText("By 15:00")).toBeInTheDocument();
  });

  it("reads an hour with the arrow keys, and says so while it has keyboard focus", async () => {
    // Arrange
    const user = userEvent.setup();
    open("/move", { move: moveView() });
    const day = await panel(TITLE);
    const chart = picture(day);
    expect(day.queryByText("Arrow keys read an hour")).toBeNull();

    // Act: the keyboard reaches the chart; Left reads the newest counted hour.
    chart.focus();
    fireEvent.keyDown(chart, { key: "ArrowLeft" });

    // Assert
    expect(day.getByText("Arrow keys read an hour")).not.toHaveClass("visually-hidden");
    expect(chart).toHaveAccessibleDescription(/left and right arrow keys/);
    const readout = () => within(day.getByRole("status"));
    expect(readout().getByText("By 14:00")).toBeInTheDocument();
    expect(readout().getByText("4,284 steps")).toBeInTheDocument();
    expect(readout().getByText("4,000 steps")).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(readout().getByText("By 13:00")).toBeInTheDocument();
    await user.keyboard("{End}");
    // The last hour has no count for this day yet: only the usual day is read.
    expect(readout().getByText("By 24:00")).toBeInTheDocument();
    expect(readout().getByText("9,000 steps")).toBeInTheDocument();
    expect(readout().queryByText("This day")).toBeNull();
    await user.keyboard("{Home}");
    expect(readout().getByText("By 01:00")).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    expect(readout().getByText("By 02:00")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(day.queryByRole("status")).toBeNull();
    // Another key is left to the page.
    await user.keyboard("a");
    expect(day.queryByRole("status")).toBeNull();
    fireEvent.blur(chart);
    expect(day.queryByText("Arrow keys read an hour")).toBeNull();
  });

  it("reads the hour under the pointer, and keeps a touch reading until a tap elsewhere", async () => {
    // Arrange: a drawing 326 px wide that starts at the left edge of the screen.
    measuredAt(326);
    open("/move", { move: moveView() });
    const day = await panel(TITLE);
    const chart = picture(day);
    vi.spyOn(chart, "getBoundingClientRect").mockReturnValue({ left: 0, width: 326 } as DOMRect);

    // Act and assert: the right edge is the last hour; a mouse that leaves ends the reading.
    fireEvent.pointerMove(chart, { clientX: 320, pointerType: "mouse" });
    expect(within(day.getByRole("status")).getByText("By 24:00")).toBeInTheDocument();
    fireEvent.pointerLeave(chart, { pointerType: "mouse" });
    expect(day.queryByRole("status")).toBeNull();
    // A finger leaves after every tap, so its reading stays, until a tap outside the chart.
    fireEvent.pointerDown(chart, { clientX: 0, pointerType: "touch" });
    fireEvent.pointerLeave(chart, { pointerType: "touch" });
    expect(within(day.getByRole("status")).getByText("By 01:00")).toBeInTheDocument();
    fireEvent.pointerDown(chart, { clientX: 0, pointerType: "mouse" });
    expect(day.getByRole("status")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(day.queryByRole("status")).toBeNull();
  });

  it("names the card for a day that is over, and says when a usual day will appear", async () => {
    open("/move", { move: moveView({ live: false, shape: shape({ usual: null }) }) });
    const day = await panel("This day against a usual day");
    expect(day.getByText("A usual day appears after 4 comparable days")).toBeInTheDocument();
    expect(day.getByRole("img", { name: "Steps through the day: 4,284 so far." })).toBeInTheDocument();
  });
});
