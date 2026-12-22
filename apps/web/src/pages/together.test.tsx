import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { getPerson } from "../person.ts";
import { chart, togetherView, trace } from "./fixtures.ts";
import { cards, cells, open, panel, reset, SURFACES, sheet } from "./testing.ts";

afterEach(reset);

const region = (name: string) => within(screen.getByRole("region", { name }));

describe("Together: the day of two people", () => {
  it.each(SURFACES)("opens on the %s with both people side by side", async (on) => {
    // Arrange
    const together = togetherView();

    // Act
    open("/together", { together }, { on });

    // Assert: what they share, then each person's score, action and reason.
    expect(await screen.findByText(together.lead)).toBeInTheDocument();
    const alex = region("Alex");
    expect(alex.getByRole("img", { name: "Headroom 35 out of 100" })).toBeInTheDocument();
    expect(alex.getByText("Rest today.")).toBeInTheDocument();
    expect(alex.getByText("Alex's reason.")).toBeInTheDocument();
    const maya = region("Maya");
    expect(maya.getByRole("img", { name: "Headroom 87 out of 100, provisional" })).toBeInTheDocument();
    expect(maya.getByText("Maya's reason.")).toBeInTheDocument();
  });

  it("puts both people in one card for each signal, in the words of their own states", async () => {
    // Arrange and act
    open("/together", { together: togetherView() });
    await screen.findByRole("region", { name: "Sleeping HR" });

    // Assert
    const cellsOf = region("Sleeping HR").getAllByRole("button");
    expect(cellsOf.map((b) => [b.getAttribute("aria-label"), b.dataset.tone])).toEqual([
      ["Alex, Sleeping HR: 63 bpm, Above own range", "out"],
      ["Maya, Sleeping HR: No night recorded", "mute"],
    ]);
  });

  it("takes the day that has come for everyone as today", async () => {
    // Arrange and act: it is 2 December where Alex lives, and still the 1st for Maya.
    const v = togetherView({ date: "2026-12-01" });
    const { router } = open("/together", { together: v });
    await screen.findByText(v.lead);

    // Assert: no later day can be opened, and the day before is 30 November, not the 1st again.
    const turn = within(screen.getByRole("group", { name: "Day" }));
    const [before, after] = turn.getAllByRole("button").filter((b) => /day/i.test(b.title));
    expect(after).toBeDisabled();
    fireEvent.click(before as HTMLElement);
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-11-30" }));
  });

  it("opens a signal's own page for the person it is about", async () => {
    const { router } = open("/together", { together: togetherView() });
    fireEvent.click(await screen.findByRole("button", { name: /^Maya, Sleeping HR:/ }));
    expect(getPerson()).toBe("maya");
    await waitFor(() => expect(router.state.location.pathname).toBe("/heart"));
  });

  it("opens a person's own day on the day that is on screen", async () => {
    const { router } = open("/together?date=2026-12-01", { together: togetherView({ isToday: false }) });
    await screen.findByRole("region", { name: "Maya" });
    fireEvent.click(region("Maya").getByRole("button"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(router.state.location.search).toEqual({ date: "2026-12-01" });
    expect(getPerson()).toBe("maya");
  });

  it("says under a person that their Google account is not connected, and leads to their Settings", async () => {
    // Arrange
    const people = [
      { id: "me", name: "Alex", connected: true, tone: "p1" },
      // The last sync ended at 21:40 on the day before, on the clock of the person on screen.
      {
        id: "maya",
        name: "Maya",
        connected: false,
        tone: "p2",
        syncedAt: Date.UTC(2026, 11, 1, 21, 40) / 1000,
      },
    ];

    // Act
    const { router } = open("/together", { together: togetherView() }, { people: { people } });
    await screen.findByRole("region", { name: "Maya" });

    // Assert
    expect(region("Alex").queryByText("Google not connected")).toBeNull();
    const notice = await region("Maya").findByRole("button", { name: /^Google not connected/ });
    expect(within(notice).getByText("Data to Tue 1 Dec, 21:40")).toBeInTheDocument();
    fireEvent.click(notice);
    expect(getPerson()).toBe("maya");
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings"));
  });

  it("moves everyone to the day before", async () => {
    open("/together", { together: togetherView() });
    fireEvent.click(await screen.findByRole("button", { name: "Day before" }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith("/api/together?date=2026-12-01", expect.anything()),
    );
  });

  it("turns everyone's day with a finger on the phone, and stops at today", async () => {
    // Arrange
    const { router } = open("/together", { together: togetherView() }, { on: "phone" });
    const card = await screen.findByRole("region", { name: "Sleep" });
    const swipe = (from: number, to: number) => {
      fireEvent.touchStart(card, { touches: [{ clientX: from, clientY: 300 }] });
      fireEvent.touchMove(card, { touches: [{ clientX: to, clientY: 300 }] });
      fireEvent.touchEnd(card, { changedTouches: [{ clientX: to, clientY: 300 }] });
    };

    // Act and assert: nothing comes after today; the other way is the day before.
    swipe(300, 150);
    expect(router.state.location.search).toEqual({});
    swipe(150, 300);
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-12-01" }));
  });

  it("names the card of the day's line for two people, and for more", async () => {
    const v = togetherView();
    const first = open("/together", { together: v });
    expect(await panel("Two hearts, one day")).toBeDefined();
    first.unmount();
    const third = {
      ...(v.people[0] as (typeof v.people)[number]),
      id: "kit",
      name: "Kit",
      tone: "p3" as const,
    };
    open("/together", { together: togetherView({ people: [...v.people, { ...third, trace }], nights: [] }) });
    expect(await panel("Your hearts through the day")).toBeDefined();
  });
});

describe("Together: the nights on one clock", () => {
  const TITLE = "Your nights on one clock";

  it("lists everyone's nights with how long they were in bed together, the newest first", async () => {
    open("/together", { together: togetherView() });
    const nights = await panel(TITLE);
    expect(
      nights.getByRole("img", { name: /^The nights of Alex and Maya on one clock\./ }),
    ).toBeInTheDocument();
    expect(cells(sheet(`${TITLE}: show as a table`, nights))).toEqual([
      ["Night ending", "Alex", "Maya", "In bed together"],
      ["Wed 2 Dec", "23:30 to 07:20", "00:00 to 06:10", "6 h 10"],
      ["Tue 1 Dec", "23:30 to 07:20", "No night", ""],
    ]);
  });

  it("reads one night of everyone with the arrow keys", async () => {
    open("/together", { together: togetherView() });
    const nights = await panel(TITLE);
    fireEvent.keyDown(nights.getByRole("img", { name: /^The nights of/ }), { key: "ArrowLeft" });
    const said = nights.getByRole("status");
    expect(said).toHaveTextContent("Alex: 23:30 to 07:20");
    expect(said).toHaveTextContent("Maya: 00:00 to 06:10");
    expect(said).toHaveTextContent("In bed together 6 h 10");
  });

  it("has no card while nobody has a night", async () => {
    open("/together", {
      together: togetherView({ nights: [{ date: "2026-12-02", spans: [null, null], overlapMin: null }] }),
    });
    await panel("Two hearts, one day");
    expect(cards()).not.toContain(TITLE);
  });
});

describe("Together: over time", () => {
  it("draws the shared charts for the range that is picked", async () => {
    // Arrange
    open("/together", { together: togetherView({ charts: [chart("score", "Headroom")] }) });
    expect(await panel("Headroom")).toBeDefined();

    // Act
    fireEvent.click(screen.getByRole("button", { name: "90 days" }));

    // Assert
    expect(screen.getByRole("button", { name: "90 days" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "false");
  });
});
