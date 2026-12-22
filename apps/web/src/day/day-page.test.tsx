/**
 * One day of one person, the same page on the phone and on the website: one action and one
 * reason in the hero, the signals in their places, how fresh the data is, and a Google login that
 * needs the person as a quiet row under the hero. A fault of the system is never the first line,
 * and never in the colours of the body.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type DayTrace, type Home, type HomeTile, METHODS, type ObsRow } from "@dincharya/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dataAge, failedTypes, syncFailed } from "../format.ts";
import { setPerson, setSignedIn } from "../person.ts";
import { routeTree } from "../router.tsx";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const at = (iso: string) => Date.parse(iso) / 1000;
const TODAY = "2026-12-02";
const dates = ["2026-11-30", "2026-12-01", TODAY];
/** London in winter, the clock of every person here unless a test says otherwise. */
const LONDON = 0;

type Surface = "phone" | "website";
const SURFACES = ["phone", "website"] as const;

const tile = (key: HomeTile["key"], label: string, over: Partial<HomeTile> = {}): HomeTile => ({
  key,
  label,
  to: `/${key}`,
  value: "1",
  unit: null,
  state: "In your range",
  tone: "ink",
  note: null,
  picture: null,
  ...over,
});

const row = (key: ObsRow["key"], label: string): ObsRow => ({
  key,
  label,
  unit: "/min",
  digits: 1,
  method: "breathing",
  value: "11.0 /min",
  band: "Range forms in 9 nights",
  forming: 9,
  concern: 1,
  points: dates.map((date) => ({ date, v: 11, line: null, band: null, out: null })),
});

const home = (over: Partial<Home> = {}): Home => ({
  date: TODAY,
  isToday: true,
  score: {
    value: 35,
    verdict: "rest",
    provisional: null,
    action: "Rest today.",
    why: "Sleeping heart rate is 6.1 bpm above normal, 4 bpm or more for 2 nights running.",
    meta: "Yesterday 35, 2 of 3 signals",
    calc: ["Score 35."],
    parts: [
      { key: "hrv", label: "HRV", score: null, low: false, wait: "5 of 14 nights so far" },
      { key: "rhr", label: "Sleeping HR", score: 20, low: true, wait: null },
      { key: "sleep", label: "Sleep", score: 94, low: false, wait: null },
    ],
  },
  outside: "2 outside your range or target",
  tiles: [
    tile("sleep", "Sleep", { value: "7 h 30", state: "7 h 30 of 8 h", note: "Asleep by 23:30" }),
    tile("shr", "Sleeping HR", {
      to: "/heart",
      value: "63",
      unit: "bpm",
      state: "Above your range",
      tone: "out",
    }),
    tile("hrv", "HRV", { to: "/heart", value: null, state: "5 of 14 nights so far", tone: "mute" }),
    tile("steps", "Steps", { to: "/move", value: "443", state: "9,557 to goal" }),
    tile("training", "Training", {
      value: "0 of 4",
      unit: "sessions",
      state: "1 missed",
      tone: "out",
      picture: {
        kind: "week",
        days: [
          { date: "2026-11-30", status: "rest", word: "Rest" },
          { date: "2026-12-01", status: "missed", word: "Missed" },
        ],
      },
    }),
    tile("body", "Body", { value: "74.0", unit: "kg", state: "Needs 7 weigh-ins", tone: "mute" }),
  ],
  nights: { dates, rows: [row("breathing", "Breathing rate")] },
  together: null,
  day: null,
  ...over,
});

const trace: DayTrace = {
  date: TODAY,
  isToday: true,
  bucket: 5,
  upTo: 10,
  hr: [55, 56, ...Array<null>(286).fill(null)],
  usual: Array<null>(288).fill(null),
  above: [],
  steps: Array<number>(288).fill(0),
  states: ["asleep", "asleep", ...Array<"unknown">(286).fill("unknown")],
  totals: null,
  sessions: [],
  wait: "3 of 7 days",
  lead: "A calm night.",
};

interface Portal {
  /** The person's day, or what makes it from the date that is asked for. */
  view?: Home | ((date: string | null) => Home | Promise<Home>);
  traced?: boolean;
  /** Everyone's day, which adds a second person to the portal. */
  together?: unknown;
  connected?: boolean;
  needsLogin?: boolean;
  refreshExpiresAt?: number | null;
  lastSync?: { finishedAt: number | null; errors: Record<string, string> } | null;
  offset?: number;
}

/** The day at `path`, on a phone or on the website, for the person whose portal is as given. */
function open(on: Surface, o: Portal = {}, path = "/") {
  const { connected = true, needsLogin = false, refreshExpiresAt = null, lastSync = null } = o;
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("reduce") || (on === "website" && q.includes("min-width: 900px")),
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const date = new URL(url, "http://portal").searchParams.get("date");
      if (url.startsWith("/api/people"))
        return json({
          people: [
            { id: "me", name: "Alex", connected, tone: "p1" },
            ...(o.together ? [{ id: "maya", name: "Maya", connected: true, tone: "p2" }] : []),
          ],
          defaultId: "me",
        });
      if (url.startsWith("/api/together") && o.together) return json(o.together);
      if (url.startsWith("/api/status"))
        return json({
          person: "me",
          profile: { name: "Alex", timeZone: "Europe/London", offset: o.offset ?? LONDON, today: TODAY },
          login: { connected, needsLogin, daysLeft: null, refreshExpiresAt, sameAccountAs: null },
          sync: { running: false, errors: {} },
          lastSync,
          version: 1,
        });
      if (url.startsWith("/api/home"))
        return json(await (typeof o.view === "function" ? o.view(date) : (o.view ?? home())));
      if (url.startsWith("/api/today"))
        return json({
          chart: { dates, rows: [row("shr", "Sleeping heart rate"), row("breathing", "Breathing rate")] },
        });
      if (url.startsWith("/api/trace") && o.traced) return json(trace);
      if (url.startsWith("/api/methods")) return json({ headroom: METHODS.headroom });
      return json({ error: "not in this test" }, 500);
    }),
  );
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return router;
}

const action = (name = "Rest today.") => screen.findByRole("heading", { level: 1, name });
const hero = async (name?: string) => (await action(name)).closest("section") as HTMLElement;
const tiles = () => [...document.querySelectorAll<HTMLElement>("a[data-tone]")];
const tileOf = (label: string) =>
  tiles().find((a) => a.firstElementChild?.textContent === label) as HTMLElement;
const after = (a: Element, b: Element) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  setPerson(null);
});

afterEach(() => {
  setPerson(null);
  setSignedIn(null, null);
  vi.unstubAllGlobals();
});

describe("how fresh the data is, in words", () => {
  it("gives the time alone for a sync that finished today", () => {
    expect(dataAge(at("2026-12-02T09:13:42Z"), TODAY, LONDON)).toBe("Data to 09:13");
    expect(dataAge(at("2026-12-02T00:00:00Z"), TODAY, LONDON)).toBe("Data to 00:00");
  });

  it("names the day for a sync that finished on an earlier day", () => {
    expect(dataAge(at("2026-12-01T21:40:10Z"), TODAY, LONDON)).toBe("Data to Tue 1 Dec, 21:40");
    expect(dataAge(at("2026-11-25T06:05:00Z"), TODAY, LONDON)).toBe("Data to Wed 25 Nov, 06:05");
  });

  it("names the year, and no time, for a sync of another year", () => {
    expect(dataAge(at("2025-12-01T21:40:00Z"), TODAY, LONDON)).toBe("Data to 1 Dec 2025");
  });

  it("reads the person's own clock, as the portal does for today", () => {
    // 23:30 in London on 1 December is 05:00 on 2 December in Kolkata, and 18:30 in New York.
    const t = at("2026-12-01T23:30:00Z");
    expect(dataAge(t, TODAY, 5.5 * 3600)).toBe("Data to 05:00");
    expect(dataAge(t, TODAY, LONDON)).toBe("Data to Tue 1 Dec, 23:30");
    expect(dataAge(t, "2026-12-01", -5 * 3600)).toBe("Data to 18:30");
    // Summer time: 22:30 UTC is 23:30 in London.
    expect(dataAge(at("2026-07-01T22:30:00Z"), "2026-07-01", 3600)).toBe("Data to 23:30");
  });

  it("says nothing while no sync has finished", () => {
    expect(dataAge(null, TODAY, LONDON)).toBeNull();
    expect(dataAge(undefined, TODAY, LONDON)).toBeNull();
  });

  it("counts the data types a sync did not read, a type and its totals as one", () => {
    expect(failedTypes(undefined)).toBe(0);
    expect(failedTypes({})).toBe(0);
    expect(failedTypes({ steps: "refused" })).toBe(1);
    expect(failedTypes({ steps: "refused", "steps totals": "refused", sleep: "refused" })).toBe(2);
    expect(syncFailed(1)).toBe("Sync failed: 1 data type");
    expect(syncFailed(2)).toBe("Sync failed: 2 data types");
  });
});

describe.each(SURFACES)("the day on the %s", (on) => {
  it("gives one action, one reason and one line of meta in the hero, and the bedtime with the Sleep tile", async () => {
    // Arrange and act
    open(on);
    const card = within(await hero());

    // Assert: the hero holds the score, the action, the reason, the meta and the info button.
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(card.getByRole("img", { name: "Headroom 35 out of 100" })).toBeInTheDocument();
    expect(card.getByText(/^Sleeping heart rate is 6\.1.bpm above normal/)).toHaveTextContent(
      "Sleeping heart rate is 6.1 bpm above normal, 4 bpm or more for 2 nights running.",
    );
    expect(card.getByText("Yesterday 35, 2 of 3 signals")).toBeInTheDocument();
    expect(card.getByRole("button", { name: /^How the score is made/ })).toBeInTheDocument();
    expect(card.queryByText("Asleep by 23:30")).toBeNull();
    const sleep = within(tileOf("Sleep"));
    expect(sleep.getByText("Asleep by 23:30")).toBeInTheDocument();
    expect(sleep.getByText("7 h 30 of 8 h")).toBeInTheDocument();
  });

  it("shows the parts of the score with their numbers, and what a part still waits for", async () => {
    // Arrange and act
    open(on);
    const card = within(await hero());

    // Assert
    const part = (label: string) => card.getByText(label).parentElement as HTMLElement;
    expect(part("Sleep")).toHaveTextContent("Sleep94");
    expect(part("Sleep")).not.toHaveAttribute("data-low");
    expect(part("Sleeping HR")).toHaveTextContent("Sleeping HR20");
    expect(part("Sleeping HR")).toHaveAttribute("data-low");
    expect(part("HRV")).toHaveTextContent("HRV5 of 14 nights so far");
  });

  it("opens how the score is made in a sheet, today's own numbers first, and gives the focus back", async () => {
    // Arrange
    const user = userEvent.setup();
    open(on);
    const info = within(await hero()).getByRole("button", { name: /^How the score is made/ });

    // Act
    await user.click(info);

    // Assert
    const sheet = within(screen.getByRole("dialog", { name: "How the score is made" }));
    const own = await sheet.findByText("Score 35.");
    expect(after(own, sheet.getByText(METHODS.headroom?.sources[0]?.finding as string))).toBe(true);
    await user.click(sheet.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(info).toHaveFocus();
  });

  it("keeps the tiles in their places, each with its state and the way to its page", async () => {
    // Arrange and act
    open(on);
    await action();

    // Assert: the tiles come in the order of the view, whatever their state.
    expect(tiles().map((a) => a.firstElementChild?.textContent)).toEqual([
      "Sleep",
      "Sleeping HR",
      "HRV",
      "Steps",
      "Training",
      "Body",
    ]);
    expect(tiles().map((a) => a.getAttribute("href"))).toEqual([
      "/sleep",
      "/heart",
      "/heart",
      "/move",
      "/training",
      "/body",
    ]);
    expect(tileOf("Sleeping HR")).toHaveAttribute("data-tone", "out");
    expect(tileOf("Sleeping HR")).toHaveTextContent("63bpmAbove your range");
    expect(tileOf("Sleep")).toHaveAttribute("data-tone", "ink");
    // A tile without a number says once what is missing, where the number would be.
    expect(within(tileOf("HRV")).getAllByText("5 of 14 nights so far")).toHaveLength(1);
  });

  it("shows the week once, in the Training tile, with each day in words", async () => {
    open(on);
    await action();
    expect(screen.queryByRole("heading", { name: "This week" })).toBeNull();
    const training = within(tileOf("Training"));
    expect(training.getByText(/: Missed$/)).toBeInTheDocument();
    expect(training.getAllByRole("listitem")[1]).toHaveAttribute("data-status", "missed");
  });

  it("shows the other person's day in one line, and marks a provisional score there too", async () => {
    // Arrange: two people; the second one's score rests on nine nights.
    const person = (id: string, name: string, tone: string, score: number, provisional: object | null) => ({
      id,
      name,
      tone,
      today: { score, provisional, action: "Planned rest day." },
    });
    open(on, {
      together: {
        date: TODAY,
        people: [
          person("me", "Alex", "p1", 35, null),
          person("maya", "Maya", "p2", 87, { nights: 9, needed: 5 }),
        ],
        charts: [],
      },
    });

    // Assert
    const line = await screen.findByRole("link", { name: /^Maya 87/ });
    expect(line).toHaveAttribute("href", "/together");
    expect(within(line).getByText("87")).toHaveAttribute("data-provisional");
    expect(within(line).getByText("Provisional score")).toBeInTheDocument();
    // One's own score stands in the hero and is not said again.
    expect(screen.queryByRole("link", { name: /^Alex/ })).toBeNull();
  });

  it("marks a provisional score, draws it without a verdict colour, and keeps the plan as the action", async () => {
    // Arrange: a score on a range of nine nights.
    const view = home();
    open(on, {
      view: {
        ...view,
        score: {
          ...view.score,
          value: 87,
          verdict: null,
          provisional: { nights: 9, needed: 5 },
          action: "Planned rest day.",
          why: "Heart rate range needs 5 more nights.",
          meta: "2 of 3 signals",
        },
      },
    });

    // Assert
    expect(await action("Planned rest day.")).toBeInTheDocument();
    const vessel = screen.getByRole("img", { name: "Headroom 87 out of 100, provisional" });
    expect(vessel).toHaveAttribute("data-verdict", "provisional");
    expect(within(vessel).getAllByText("Provisional").length).toBeGreaterThan(0);
    expect(within(vessel).queryByText("Headroom")).toBeNull();
    expect(screen.getByText("Heart rate range needs 5 more nights.")).toBeInTheDocument();
  });

  it.each([
    ["Not yet", "today", true],
    ["No score", "a day that is over", false],
  ])("says '%s' where the score would be on %s", async (text, _day, isToday) => {
    // Arrange and act
    const view = home();
    const score = { ...view.score, value: null, verdict: null, parts: [], meta: null, action: "Rest day." };
    open(on, { view: { ...view, isToday, score } });
    await action("Rest day.");

    // Assert: no number, no parts and no empty line of meta.
    const vessel = screen.getByRole("img", { name: `Headroom: ${text.toLowerCase()}` });
    expect(vessel).toHaveAttribute("data-verdict", "none");
    expect(vessel).toHaveTextContent(`${text}Headroom`);
    expect(within(await hero("Rest day.")).queryByText("Sleeping HR")).toBeNull();
  });

  it("draws the line of the day under a name that says how much of the day it holds", async () => {
    // Arrange: the readings are behind the clock.
    open(on, { traced: true, view: home({ day: { budget: {} as never, upTo: 545, to: "09:05" } }) });

    // Assert
    const line = await screen.findByRole("region", { name: "Day to 09:05" });
    expect(within(line).getByRole("slider")).toBeInTheDocument();
    expect(within(line).getByText("A calm night.")).toBeInTheDocument();
  });

  it.each([
    ["Day so far", true],
    ["The day", false],
  ])("names the line of the day '%s' where today is %s", async (name, isToday) => {
    open(on, { traced: true, view: home({ isToday }) });
    expect(await screen.findByRole("region", { name })).toBeInTheDocument();
  });

  it("leaves out the line of a day that has none", async () => {
    open(on);
    await action();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/trace", expect.anything()));
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("says that it loads, and then what failed, with a way to try again", async () => {
    // Arrange: the first answer fails, the second one comes.
    let fail = true;
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    open(on, {
      view: async () => {
        await held;
        if (fail) throw new Error("The view failed.");
        return home();
      },
    });

    // Act and assert
    expect(await screen.findByRole("status", { name: "Loading" })).toHaveAttribute("aria-busy", "true");
    answer();
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("heading", { level: 1 })).toHaveTextContent("could not be loaded");
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await action()).toBeInTheDocument();
  });

  it("keeps the day on screen, marked, while another one loads", async () => {
    // Arrange: the day before is held back.
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const router = open(on, {
      view: async (date) => {
        if (!date) return home();
        await held;
        return home({ date, isToday: false, score: { ...home().score, action: "A day for the gym." } });
      },
    });
    const section = await hero();
    expect(section.closest("[data-stale]")).toBeNull();

    // Act
    await act(() => router.navigate({ to: "/", search: { date: "2026-12-01" } }));

    // Assert
    await waitFor(() => expect(section.closest("[data-stale]")).not.toBeNull());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Rest today.");
    answer();
    expect((await hero("A day for the gym.")).closest("[data-stale]")).toBeNull();
  });
});

describe("the nights of a day", () => {
  it("shows on the phone the night signals that no tile has", async () => {
    open("phone");
    const card = await screen.findByRole("region", { name: "Other night signals" });
    expect(within(card).getAllByText("Breathing rate").length).toBeGreaterThan(0);
    expect(within(card).queryByText("Sleeping heart rate")).toBeNull();
  });

  it("shows no card on the phone when every signal has a tile", async () => {
    open("phone", { view: home({ outside: null, nights: { dates, rows: [] } }) });
    await action();
    expect(screen.queryByRole("application")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Other night signals" })).toBeNull();
  });

  it("shows every night signal on the website, where there is room for them", async () => {
    open("website");
    const card = await screen.findByRole("region", { name: "Your last 14 nights" });
    expect((await within(card).findAllByText("Sleeping heart rate")).length).toBeGreaterThan(0);
    expect(within(card).getAllByText("Breathing rate").length).toBeGreaterThan(0);
  });

  it.each(SURFACES)("opens the day of a night on the %s", async (on) => {
    // Arrange
    const router = open(on);
    const chart = await screen.findByRole("application");

    // Act: one night back, and Enter.
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    fireEvent.keyDown(chart, { key: "Enter" });

    // Assert
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-12-01" }));
  });
});

describe("the way to another day", () => {
  it("names the day on the website, and turns it back, on and to today", async () => {
    // Arrange
    const router = open("website", { view: (date) => home({ date: date ?? TODAY, isToday: !date }) });
    await action();
    const main = within(screen.getByRole("main"));
    const turn = within(main.getByRole("group", { name: "Day" }));

    // Assert: today is named so, and there is nothing after it.
    expect(main.getByText("Wednesday 2 December")).toHaveAttribute("datetime", TODAY);
    expect(turn.getByRole("button", { name: "Day after" })).toBeDisabled();
    expect(turn.getByRole("button", { name: "Today" })).toBeDisabled();

    // Act and assert: a day back.
    fireEvent.click(turn.getByRole("button", { name: "Day before" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-12-01" }));
    expect(await main.findByText("Tuesday")).toBeInTheDocument();
    expect(main.getByText("Tuesday 1 December")).toHaveAttribute("datetime", "2026-12-01");
    // One day on is today, which has no date in its address.
    fireEvent.click(turn.getByRole("button", { name: "Day after" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await act(() => router.navigate({ to: "/", search: { date: "2026-11-20" } }));
    fireEvent.click(await turn.findByRole("button", { name: "Today" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("keeps the way to another day on the website when a day could not be loaded", async () => {
    open("website", { view: () => Promise.reject(new Error("The view failed.")) }, "/?date=2026-12-01");
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Day before" })).toBeEnabled();
    expect(screen.getByText("Tuesday 1 December")).toBeInTheDocument();
  });

  it("leaves the name of the day and the way to another to the bar on the phone", async () => {
    open("phone");
    await action();
    expect(within(screen.getByRole("main")).queryByRole("group", { name: "Day" })).toBeNull();
    expect(within(screen.getByRole("banner")).getByRole("group", { name: "Day" })).toBeInTheDocument();
  });

  it("turns with a finger, follows it, and stops at today", async () => {
    // Arrange
    const router = open("phone");
    const section = await hero();
    const day = section.closest('[style*="touch-action"]') as HTMLElement;
    const swipe = (from: number, to: number) => {
      fireEvent.touchStart(section, { touches: [{ clientX: from, clientY: 300 }] });
      fireEvent.touchMove(section, { touches: [{ clientX: to, clientY: 300 }] });
      const shift = Number.parseFloat(day.style.translate);
      fireEvent.touchEnd(section, { changedTouches: [{ clientX: to, clientY: 300 }] });
      return shift;
    };

    // Act and assert: there is no day after today, so the page gives way less than it follows.
    expect(Math.abs(swipe(300, 180))).toBeLessThan(60);
    expect(router.state.location.search).toEqual({});
    expect(swipe(180, 300)).toBe(60);
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-12-01" }));
  });

  it("does not turn while a finger moves in the sheet over the page", async () => {
    // Arrange
    const router = open("phone");
    fireEvent.click(within(await hero()).getByRole("button", { name: /^How the score is made/ }));
    const text = await within(screen.getByRole("dialog")).findByText("Score 35.");

    // Act
    fireEvent.touchStart(text, { touches: [{ clientX: 100, clientY: 300 }] });
    fireEvent.touchMove(text, { touches: [{ clientX: 260, clientY: 300 }] });
    fireEvent.touchEnd(text, { changedTouches: [{ clientX: 260, clientY: 300 }] });
    await act(async () => {});

    // Assert
    expect(router.state.location.search).toEqual({});
  });
});

describe("a tile and the page it opens", () => {
  it("grows into its page, and lands back in its place on the way back", async () => {
    // Arrange
    const router = open("phone");
    await action();
    const named = () => tiles().filter((a) => a.style.viewTransitionName === "hero");
    const tapped = tileOf("Sleep");
    expect(named()).toHaveLength(0);

    // Act and assert: the tapped tile shares its name with the first card of the page.
    fireEvent.click(tapped);
    expect(tapped.style.viewTransitionName).toBe("hero");
    await waitFor(() => expect(router.state.location.pathname).toBe("/sleep"));
    await waitFor(() => expect(tiles()).toHaveLength(0));
    await act(() => router.navigate({ to: "/" }));
    await action();
    expect(named()).toEqual([tileOf("Sleep")]);
    await waitFor(() => expect(named()).toHaveLength(0), { timeout: 1500 });
  });
});

describe.each(SURFACES)("the data age on the %s", (on) => {
  it("ends with one line that says how fresh the data is, and shows no notice while Google is connected", async () => {
    // Arrange and act
    open(on, { lastSync: { finishedAt: at("2026-12-02T09:13:42Z"), errors: {} } });
    const section = await hero();

    // Assert: the line is the last part of the page, after the last card.
    const line = await screen.findByText("Data to 09:13");
    expect(line.tagName).toBe("P");
    expect(line.parentElement?.lastElementChild).toBe(line);
    expect(line.parentElement).toContainElement(section);
    expect(after(tileOf("Body"), line)).toBe(true);
    expect(screen.queryByText("Google not connected")).toBeNull();
    expect(screen.queryByText(/Sync failed/)).toBeNull();
  });

  it("names the day when the last sync finished on an earlier day", async () => {
    open(on, { lastSync: { finishedAt: at("2026-12-01T21:40:00Z"), errors: {} } });
    await action();
    expect(await screen.findByText("Data to Tue 1 Dec, 21:40")).toBeInTheDocument();
  });

  it("reads the clock of the person, wherever the browser is", async () => {
    open(on, { offset: 5.5 * 3600, lastSync: { finishedAt: at("2026-12-01T23:30:00Z"), errors: {} } });
    await action();
    expect(await screen.findByText("Data to 05:00")).toBeInTheDocument();
  });

  it.each([
    ["no sync at all", null],
    ["a sync with no end", { finishedAt: null, errors: {} }],
  ])("shows no line while no sync has finished: %s", async (_name, lastSync) => {
    open(on, { lastSync });
    await action();
    expect(screen.queryByText(/^Data to/)).toBeNull();
  });

  it("says under the data age that the last sync did not read every data type", async () => {
    // Arrange and act
    open(on, {
      lastSync: {
        finishedAt: at("2026-12-02T09:13:00Z"),
        errors: { steps: "refused", "steps totals": "refused", sleep: "refused" },
      },
    });
    await action();

    // Assert: one quiet line, the data age first.
    const line = await screen.findByText(/^Data to 09:13/);
    expect(line.firstChild).toHaveTextContent("Data to 09:13");
    expect(within(line).getByText("Sync failed: 2 data types")).toBeInTheDocument();
  });
});

describe.each(SURFACES)("a Google login that needs the person, on the %s", (on) => {
  /** The row about the login, inside the page: the frame of the website names the login too. */
  const inPage = async () => {
    await action();
    return within(screen.getByRole("main"));
  };

  it("is a quiet row under the hero, with the data age, as a link to Settings", async () => {
    // Arrange and act
    open(on, { connected: false, lastSync: { finishedAt: at("2026-12-01T21:40:00Z"), errors: {} } });
    const main = await inPage();
    const section = await hero();

    // Assert: the hero comes first, the row right after it, the tiles after the row.
    const notice = await main.findByRole("link", { name: /^Google not connected/ });
    expect(notice).toHaveAttribute("href", "/settings");
    expect(section.nextElementSibling).toBe(notice);
    expect(after(notice, tileOf("Sleep"))).toBe(true);
    expect(notice).toHaveAccessibleName("Google not connected Data to Tue 1 Dec, 21:40 Connect");
    // The age stands once on the screen: the row has it, so the page does not end with it again.
    expect(screen.getAllByText("Data to Tue 1 Dec, 21:40")).toHaveLength(1);
    // A sync that failed before the login ended is not the news: the row says what to settle.
    expect(main.queryByText(/Sync failed/)).toBeNull();
  });

  it("is renewed from the row itself when the login has ended", async () => {
    // Arrange
    open(on, {
      connected: false,
      needsLogin: true,
      lastSync: { finishedAt: at("2026-12-02T08:00:00Z"), errors: { login: "The Google login has ended." } },
    });
    const main = await inPage();
    const notice = await main.findByRole("button", { name: /^Google not connected/ });
    expect(within(notice).getByText("Data to 08:00")).toBeInTheDocument();
    expect(within(notice).getByText("Sign in again")).toBeInTheDocument();
    expect(main.queryByText(/Sync failed/)).toBeNull();

    // Act: with no way through Settings.
    fireEvent.click(notice);

    // Assert
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith("/api/login", expect.objectContaining({ method: "POST" })),
    );
    // Where that fails, the row says so in the place of the data age.
    expect(await within(notice).findByText("not in this test")).toBeInTheDocument();
    expect(within(notice).queryByText("Data to 08:00")).toBeNull();
    expect(notice).toBeEnabled();
  });

  it("offers to renew a login two days before Google ends it", async () => {
    open(on, { refreshExpiresAt: Math.floor(Date.now() / 1000) + 20 * 3600 + 60 });
    const main = await inPage();
    expect(await main.findByRole("button", { name: /^Google login ends in 20 h/ })).toBeInTheDocument();
  });

  it("says nothing of a login that ends later than that", async () => {
    open(on, { refreshExpiresAt: Math.floor(Date.now() / 1000) + 60 * 3600 });
    await action();
    expect(screen.queryByText(/Google login/)).toBeNull();
  });

  it("says only that Google is not connected while no sync has finished", async () => {
    open(on, { connected: false });
    const main = await inPage();
    const notice = await main.findByRole("link", { name: "Google not connected Connect" });
    expect(notice).toHaveTextContent(/^Google not connected Connect$/);
    expect(screen.queryByText(/^Data to/)).toBeNull();
  });
});

describe("the colours of a notice", () => {
  it("are ink with a caution mark: red and orange are for the body", () => {
    // Arrange: the rules of the row, as they are written in the style sheet.
    const css = readFileSync(join(import.meta.dirname, "Day.module.css"), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head = "", body = ""]) => ({
      selectors: head.split(",").map((x) => x.trim()),
      body,
    }));
    const of = (pick: (selector: string) => boolean) =>
      rules
        .filter((r) => r.selectors.some(pick))
        .map((r) => r.body)
        .join("\n");
    const all = of((x) => x.startsWith(".notice"));

    // Assert
    expect(of((x) => x === ".notice")).toMatch(/[^-]color:\s*var\(--ink\)/);
    expect(of((x) => x === ".notice")).toMatch(/min-height:\s*62px/);
    expect(of((x) => x === ".noticeText::before")).toMatch(/background:\s*var\(--caution\)/);
    expect(of((x) => x === ".notice small")).toMatch(/color:\s*var\(--ink-2\)/);
    expect(all).not.toMatch(/--alert|--out/);
  });
});
