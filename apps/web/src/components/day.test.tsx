import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Home, METHODS, type DayTrace as Trace } from "@dincharya/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getPerson, setPerson, setSignedIn } from "../person.ts";
import { routeTree } from "../router.tsx";
import { session } from "../session.ts";
import { pageAfterSwitch } from "../usePick.ts";
import { useTween } from "../useTween.ts";
import { hourRows } from "./DayHours.tsx";
import { DayTrace, reading, runs, unusual } from "./DayTrace.tsx";

const TODAY = "2026-12-02";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A day that is still running: asleep, then two points above the usual range, then training. */
const trace = (over: Partial<Trace> = {}): Trace => {
  const fill = <T,>(first: T[], rest: T): T[] => [...first, ...Array<T>(288 - first.length).fill(rest)];
  return {
    date: TODAY,
    isToday: true,
    bucket: 5,
    upTo: 25,
    hr: fill<number | null>([55, 90, 91, null, 140], null),
    usual: fill<[number, number] | null>([], [50, 70]),
    above: [[1, 2]],
    steps: fill([0, 0, 40, 0, 600], 0),
    states: fill<Trace["states"][number]>(["asleep", "still", "light", "unknown", "training"], "unknown"),
    totals: null,
    sessions: [{ start: 20, end: 25, label: "Run" }],
    wait: null,
    lead: "Above usual from 00:05 to 00:15 without exercise.",
    ...over,
  };
};

const chart = (people: Parameters<typeof DayTrace>[0]["people"]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DayTrace title="Day so far" people={people} />
    </QueryClientProvider>,
  );

afterEach(() => {
  session.setUnsaved(false);
  setPerson(null);
  setSignedIn(null, null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // Set by the test of the strip that scrolls: jsdom itself has none.
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

describe("the line of a day", () => {
  it("reads a moment in words: the state, the usual range and the steps", () => {
    const t = trace();
    expect(reading(t, 0)).toEqual({ value: "55 bpm", rest: "Asleep, usual 50 to 70" });
    expect(reading(t, 2)).toEqual({ value: "91 bpm", rest: "Light movement, usual 50 to 70, 40 steps" });
    // A session goes by its own name; a time after the last reading is not "not worn".
    expect(reading(t, 4).rest).toBe("Run, usual 50 to 70, 600 steps");
    expect(reading(t, 3)).toEqual({ value: "", rest: "Not worn" });
    expect(reading(t, 100)).toEqual({ value: "", rest: "Still to come" });
  });

  it("marks what the engine called above usual, and nothing else", () => {
    const t = trace();
    expect([0, 1, 2, 3, 4].map((i) => unusual(t, i))).toEqual([false, true, true, false, false]);
    expect(unusual(trace({ above: [] }), 1)).toBe(false);
  });

  it("breaks the line where there is no reading", () => {
    expect(runs([1, 2, null, 3, null, null], (v) => v !== null)).toEqual([
      [0, 1],
      [3, 3],
    ]);
    expect(runs([], Boolean)).toEqual([]);
  });

  it("leads with the day's result, and reads the line with the arrow keys", () => {
    chart([{ trace: trace() }]);
    const line = screen.getByRole("slider", { name: /Heart rate through the day/ });
    expect(screen.getByText(/^Above usual from 00:05/)).toBeInTheDocument();
    // The first key starts from the newest reading.
    fireEvent.keyDown(line, { key: "ArrowLeft" });
    expect(line).toHaveAttribute("aria-valuetext", "00:15. Not worn");
    fireEvent.keyDown(line, { key: "ArrowLeft" });
    expect(screen.getByText("91 bpm")).toHaveAttribute("data-out", "true");
    fireEvent.keyDown(line, { key: "Home" });
    fireEvent.keyDown(line, { key: "ArrowLeft" });
    expect(line).toHaveAttribute("aria-valuenow", "0");
    fireEvent.keyDown(line, { key: "ArrowRight", shiftKey: true });
    expect(line).toHaveAttribute("aria-valuenow", "60");
    fireEvent.keyDown(line, { key: "Escape" });
    expect(screen.getByText(/^Above usual from 00:05/)).toBeInTheDocument();
  });

  it("reads both people at the same moment, and tells them apart by name", () => {
    chart([
      { trace: trace(), name: "Alex", tone: "p1" },
      { trace: trace({ lead: "A calm day." }), name: "Maya", tone: "p2" },
    ]);
    expect(screen.getByText("Maya")).toBeInTheDocument();
    const line = screen.getByRole("slider");
    fireEvent.keyDown(line, { key: "Home" });
    expect(line.getAttribute("aria-valuetext")).toBe(
      "00:00. Alex: 55 bpm, Asleep, usual 50 to 70. Maya: 55 bpm, Asleep, usual 50 to 70",
    );
  });

  it("moves an hour at a time with Page Up and Page Down, and lets go when the focus leaves", () => {
    chart([{ trace: trace() }]);
    const line = screen.getByRole("slider");
    fireEvent.keyDown(line, { key: "Home" });
    fireEvent.keyDown(line, { key: "PageUp" });
    fireEvent.keyDown(line, { key: "PageUp" });
    expect(line).toHaveAttribute("aria-valuenow", "120");
    fireEvent.keyDown(line, { key: "PageDown" });
    expect(line).toHaveAttribute("aria-valuenow", "60");
    // End is the newest reading, not the end of the day.
    fireEvent.keyDown(line, { key: "End" });
    expect(line).toHaveAttribute("aria-valuenow", "20");
    expect(screen.getByText("140 bpm")).not.toHaveAttribute("data-out");
    fireEvent.blur(line);
    expect(screen.getByText(/^Above usual from 00:05/)).toBeInTheDocument();
  });

  it("says under the line what its colours mean, with the time spent in each state", () => {
    // Arrange and act
    const totals = { asleep: 390, workout: 45, brisk: 0, light: 100, still: 300, unknown: 20 };
    chart([{ trace: trace({ totals: totals as unknown as Trace["totals"] }) }]);

    // Assert
    const key = screen.getAllByRole("listitem").map((x) => x.textContent?.trim());
    expect(key).toEqual([
      "Usual at this time",
      "Above usual, without exercise",
      "Asleep since midnight6 h 30",
      "Still5 h 00",
      "Light movement1 h 40",
      "Training45 min",
      "Not worn 20 min",
    ]);
  });

  it("says how long the usual range still takes, and names no colour that the day does not have", () => {
    chart([{ trace: trace({ above: [], wait: "3 of 7 days so far" }) }]);
    expect(screen.getByText("Usual range: 3 of 7 days so far")).toBeInTheDocument();
    expect(screen.queryByText("Above usual, without exercise")).toBeNull();
    expect(screen.queryByText("Brisk walking")).toBeNull();
  });

  it("gives the hours that have been in a sheet, each on its usual range, with its steps", () => {
    chart([{ trace: trace() }]);
    fireEvent.click(screen.getByRole("button", { name: "Day so far: show as a table" }));
    const sheet = within(screen.getByRole("dialog", { name: "Day so far" }));
    const rows = sheet.getAllByRole("row");
    expect(rows[0]).toHaveTextContent("HourHeart ratebpmSteps");
    expect(rows[1]).toHaveTextContent("55 to 140");
    expect(rows[1]).toHaveTextContent("640");
    // An hour that is still to come has no row.
    expect(rows).toHaveLength(2);
    expect(sheet.getByText("Your usual range at that hour")).toBeInTheDocument();
  });

  it("names whose numbers a column of the table holds when there are more people", () => {
    chart([
      { trace: trace(), name: "Alex", tone: "p1" },
      { trace: trace(), name: "Maya", tone: "p2" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Day so far: show as a table" }));
    const heads = within(screen.getByRole("dialog")).getAllByRole("columnheader");
    expect(heads.map((x) => x.textContent)).toEqual([
      "Hour",
      "Heart rate",
      "Alex, bpm",
      "Maya, bpm",
      "Alex, steps",
      "Maya, steps",
    ]);
  });
});

describe("the hours of a day", () => {
  /** A day of 5-minute points: each hour is one state at one heart rate. */
  const day = (states: Array<Trace["states"][number]>, over: Partial<Trace> = {}): Trace => ({
    ...trace(),
    bucket: 5,
    upTo: states.length * 60,
    hr: Array.from({ length: 288 }, (_, i) => (i < states.length * 12 ? 60 + Math.floor(i / 12) : null)),
    usual: Array.from({ length: 288 }, (): [number, number] => [55, 70]),
    states: Array.from({ length: 288 }, (_, i) => states[Math.floor(i / 12)] ?? "unknown"),
    steps: Array.from({ length: 288 }, () => 10),
    above: [],
    sessions: [],
    ...over,
  });

  it("puts the hours in which everyone slept into one row, and no other", () => {
    const rows = hourRows([day(["asleep", "asleep", "asleep", "still", "still"])]);
    expect(rows.map((r) => [r.from, r.to])).toEqual([
      [0, 3],
      [3, 4],
      [4, 5],
    ]);
    expect(rows[0]?.parts[0]).toMatchObject({ lo: 60, hi: 62, steps: 360, state: "asleep" });
    // One of two is awake: the hours stay apart.
    const two = hourRows([day(["asleep", "asleep"]), day(["asleep", "still"])]);
    expect(two).toHaveLength(2);
  });

  it("colours an hour for a quarter of an hour above usual, and not for less", () => {
    const at = (points: number) =>
      hourRows([day(["still"], { above: [[0, points - 1]] })])[0]?.parts[0]?.above;
    expect([at(2), at(3)]).toEqual([false, true]);
  });

  it("names the training that an hour holds", () => {
    const rows = hourRows([
      day(["still", "training"], { sessions: [{ start: 65, end: 100, label: "Run" }] }),
    ]);
    expect(rows.map((r) => r.parts[0]?.session)).toEqual([null, "Run"]);
  });
});

describe("reading by touch", () => {
  const box = { left: 0, top: 0, width: 316, height: 168, right: 316, bottom: 168, x: 0, y: 0, toJSON() {} };

  it("reads the moment under the finger and keeps it when the finger leaves; a mouse that leaves lets go", () => {
    chart([{ trace: trace() }]);
    const line = screen.getByRole("slider");
    vi.spyOn(line, "getBoundingClientRect").mockReturnValue(box);
    // 28 px of axis, then a point for each pixel of the 288 that are left.
    fireEvent.pointerDown(line, { clientX: 28 + 1, pointerType: "touch" });
    expect(line).toHaveAttribute("aria-valuenow", "5");
    fireEvent.pointerMove(line, { clientX: 28 + 60, pointerType: "touch" });
    expect(line).toHaveAttribute("aria-valuenow", "300");
    fireEvent.pointerLeave(line, { pointerType: "touch" });
    expect(line).toHaveAttribute("aria-valuenow", "300");
    // Over the axis it stays on the first moment, past the end on the last.
    fireEvent.pointerMove(line, { clientX: 3, pointerType: "mouse" });
    expect(line).toHaveAttribute("aria-valuenow", "0");
    fireEvent.pointerMove(line, { clientX: 900, pointerType: "mouse" });
    expect(line).toHaveAttribute("aria-valuenow", "1435");
    fireEvent.pointerLeave(line, { pointerType: "mouse" });
    expect(screen.getByText(/^Above usual from 00:05/)).toBeInTheDocument();
  });
});

describe("a number that runs to its new value", () => {
  const motion = (reduced: boolean) =>
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce") }));

  it("ends exactly on the new value, on the way through values between", () => {
    motion(false);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const t0 = performance.now();
    const { result, rerender } = renderHook(({ v }) => useTween(v), {
      initialProps: { v: 30 as number | null },
    });
    // The first value is there at once: a page does not count up when it opens.
    expect(result.current).toBe(30);
    rerender({ v: 90 });
    act(() => frames.shift()?.(t0 + 150));
    expect(result.current).toBeGreaterThan(30);
    expect(result.current).toBeLessThan(90);
    act(() => frames.shift()?.(t0 + 60_000));
    expect(result.current).toBe(90);
    expect(frames).toHaveLength(0);
    // No score is not a number to run to.
    rerender({ v: null });
    expect(result.current).toBeNull();
  });

  it("jumps when motion is reduced", () => {
    motion(true);
    const { result, rerender } = renderHook(({ v }) => useTween(v), { initialProps: { v: 30 } });
    rerender({ v: 90 });
    expect(result.current).toBe(90);
  });
});

describe("the page after a switch of person", () => {
  it("is the same page and day, and never a form", () => {
    expect(pageAfterSwitch("/sleep")).toEqual({ to: "/sleep", search: {} });
    expect(pageAfterSwitch("/week/", "2026-11-20")).toEqual({ to: "/week", search: { date: "2026-11-20" } });
    // Together shows everyone: the person who was picked is shown on their own day.
    expect(pageAfterSwitch("/together", "2026-11-20")).toEqual({ to: "/", search: { date: "2026-11-20" } });
    expect(pageAfterSwitch("/settings")).toEqual({ to: "/", search: {} });
    expect(pageAfterSwitch("/record")).toEqual({ to: "/", search: {} });
  });
});

/** The day of one person, as short as the page takes it. */
const home: Home = {
  date: TODAY,
  isToday: true,
  score: {
    value: 35,
    verdict: "rest",
    provisional: null,
    action: "Rest today.",
    why: "Two short nights.",
    meta: null,
    calc: [],
    parts: [],
  },
  outside: null,
  tiles: [],
  nights: { dates: [], rows: [] },
  together: null,
  day: null,
};

/** The website or the phone at `path`, for two people, with a strip of three days. */
function open(path: string, phone = false) {
  if (phone)
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduce"),
      addEventListener() {},
      removeEventListener() {},
    }));
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/people"))
        return json({
          people: [
            { id: "me", name: "Alex", connected: true, tone: "p1" },
            { id: "maya", name: "Maya", connected: true, tone: "p2" },
          ],
          defaultId: "me",
        });
      if (url.startsWith("/api/status"))
        return json({
          person: new Headers(init?.headers).get("x-dincharya-person") ?? "me",
          profile: { name: "Alex", timeZone: "Europe/London", today: TODAY },
          login: { connected: true, daysLeft: null, refreshExpiresAt: null, sameAccountAs: null },
          sync: { running: false, errors: {} },
          lastSync: null,
          version: 1,
        });
      if (url.startsWith("/api/days"))
        return json({
          days: [
            { date: "2026-11-30", score: 80, verdict: "go", provisional: false },
            { date: "2026-12-01", score: null, verdict: null, provisional: false },
            { date: TODAY, score: 35, verdict: "rest", provisional: false },
          ],
        });
      if (url.startsWith("/api/home")) {
        const date = new URL(url, "http://portal").searchParams.get("date");
        return json({ ...home, date: date ?? TODAY, isToday: !date });
      }
      if (url.startsWith("/api/trace")) return json(trace());
      if (url.startsWith("/api/methods")) return json(METHODS);
      if (url.startsWith("/api/together")) return json(together);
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

/** Everyone's day: only what the strip of days takes from it. */
const together = {
  date: TODAY,
  isToday: true,
  lead: "Lead.",
  people: [],
  nights: [],
  charts: [
    {
      id: "score",
      title: "Headroom",
      series: [
        { name: "Alex", tone: "p1", kind: "line", data: [["2026-11-30", 80]] },
        {
          name: "Maya",
          tone: "p2",
          kind: "line",
          data: [
            ["2026-11-30", 64],
            [TODAY, 71],
          ],
        },
      ],
    },
  ],
};

describe("the strip of days", () => {
  it("names each day with its score, marks the one on screen, and opens another", async () => {
    const router = open("/?date=2026-11-30");
    const strip = within(await screen.findByRole("navigation", { name: "Days" }));
    expect(strip.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Mon 30 Nov, Headroom 80",
      "Tue 1 Dec, no score",
      "Wed 2 Dec, Headroom 35",
    ]);
    expect(strip.getAllByRole("link").map((a) => a.hasAttribute("aria-current"))).toEqual([
      true,
      false,
      false,
    ]);
    fireEvent.click(strip.getByRole("link", { name: /^Tue 1 Dec/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-12-01" }));
    // Today has no date in its address, so a page that is left open moves on at midnight.
    fireEvent.click(strip.getByRole("link", { name: /^Wed 2 Dec/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("marks one day only, and names the first of a month", async () => {
    open("/");
    const strip = within(await screen.findByRole("navigation", { name: "Days" }));
    expect(strip.getAllByRole("link", { current: "page" })).toEqual([
      strip.getByRole("link", { name: /^Wed 2 Dec/ }),
    ]);
    expect(strip.getAllByRole("link").map((a) => a.textContent)).toEqual(["30", "Dec", "2"]);
  });

  it("says everyone's score of a day on Together, and stays there when another day is opened", async () => {
    // Arrange
    const router = open("/together");
    const strip = within(await screen.findByRole("navigation", { name: "Days" }));

    // Assert
    await waitFor(() =>
      expect(strip.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
        "Mon 30 Nov, Alex 80, Maya 64",
        "Tue 1 Dec, Alex no score, Maya no score",
        "Wed 2 Dec, Alex no score, Maya 71",
      ]),
    );
    fireEvent.click(strip.getByRole("link", { name: /^Mon 30 Nov/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-11-30" }));
    expect(router.state.location.pathname).toBe("/together");
  });

  it("brings the day on screen to its middle, and moves nothing else", async () => {
    // Arrange: a strip that shows 300 px, with the day on screen 900 px in.
    const scrolled = vi.fn();
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(44);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(900);
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: scrolled });

    // Act
    open("/");
    await screen.findByRole("navigation", { name: "Days" });

    // Assert
    expect(scrolled).toHaveBeenCalledWith({ left: 900 - 150 + 22, behavior: "auto" });
  });
});

describe("the day on Together", () => {
  it("is named by the control that turns it, and is turned back, on and to today", async () => {
    // Arrange
    const router = open("/together?date=2026-11-20");
    const turn = within(await screen.findByRole("group", { name: "Day" }));

    // Act and assert
    const now = turn.getByRole("button", { name: "Fri 20 Nov" });
    fireEvent.click(turn.getByRole("button", { name: "Day after" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-11-21" }));
    fireEvent.click(turn.getByRole("button", { name: "Day before" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-11-20" }));
    fireEvent.click(now);
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(router.state.location.pathname).toBe("/together");
    expect(await turn.findByRole("button", { name: "Today" })).toBeDisabled();
    expect(turn.getByRole("button", { name: "Day after" })).toBeDisabled();
  });
});

describe("the keyboard on the website", () => {
  const key = (k: string, more: object = {}) => fireEvent.keyDown(document.body, { key: k, ...more });

  it("turns the day with the arrow keys, and never past today", async () => {
    const router = open("/");
    await screen.findByRole("navigation", { name: "Days" });
    key("ArrowRight");
    expect(router.state.location.search).toEqual({});
    key("ArrowLeft");
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-12-01" }));
    key("ArrowRight");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("leaves the arrow keys to a page that is not about one day", async () => {
    const router = open("/sleep");
    await screen.findByRole("group", { name: "Who is shown" });
    key("ArrowLeft");
    expect(router.state.location.search).toEqual({});
  });

  it("leaves the arrow keys to the line of the day while it has the focus", async () => {
    // Arrange
    const router = open("/");
    const line = await screen.findByRole("slider");
    line.focus();

    // Act
    fireEvent.keyDown(line, { key: "Home" });
    fireEvent.keyDown(line, { key: "ArrowRight" });
    fireEvent.keyDown(line, { key: "ArrowLeft" });

    // Assert
    expect(line).toHaveAttribute("aria-valuenow", "0");
    expect(router.state.location.search).toEqual({});
  });

  it("does nothing on the page while a sheet is open over it", async () => {
    // Arrange
    const router = open("/");
    fireEvent.click(await screen.findByRole("button", { name: /^How the score is made/ }));
    const sheet = screen.getByRole("dialog", { name: "How the score is made" });

    // Act
    for (const k of ["ArrowLeft", "p", "/"]) fireEvent.keyDown(sheet, { key: k });

    // Assert
    expect(router.state.location.search).toEqual({});
    expect(getPerson()).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Go to" })).toBeNull();
  });
});

describe("a swipe on the phone", () => {
  const swipe = (el: Element, from: [number, number], to: [number, number]) => {
    fireEvent.touchStart(el, { touches: [{ clientX: from[0], clientY: from[1] }] });
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: to[0], clientY: to[1] }] });
  };

  it("turns the day, and leaves a scroll, a short move and the screen's edge alone", async () => {
    const router = open("/together", true);
    const strip = await screen.findByRole("navigation", { name: "Days" });
    const page = strip.parentElement as HTMLElement;
    swipe(page, [100, 300], [200, 420]);
    swipe(page, [100, 300], [140, 300]);
    swipe(page, [10, 300], [200, 300]);
    swipe(strip, [100, 300], [220, 300]);
    expect(router.state.location.search).toEqual({});
    swipe(page, [100, 300], [220, 310]);
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-12-01" }));
    swipe(page, [220, 300], [100, 300]);
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });
});

describe("both themes", () => {
  type Rgb = [r: number, g: number, b: number];
  type Rgba = [...Rgb, alpha: number];
  type Tokens = Record<string, string>;
  const MOODS = ["none", "go", "easy", "rest"] as const;
  /** The base of the air and its three lights: each can lie under a card, at one place or another. */
  const AIR = ["air", "air-1", "air-2", "air-3"];

  const styles = (file: string) =>
    readFileSync(join(import.meta.dirname, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const css = styles("../styles/tokens.css");
  const at = css.indexOf("@media (prefers-color-scheme: dark)");
  /** Every token that the rules of `selector` set in `text`. */
  const read = (text: string, selector: string): Tokens =>
    Object.fromEntries(
      [...text.matchAll(/(:root[^\s{]*) \{([^{}]*)\}/g)]
        .filter(([, head]) => head === selector)
        .flatMap(([, , body = ""]) => [...body.matchAll(/--([\w-]+):\s*([^;]+);/g)])
        .map(([, name = "", value = ""]) => [name, value]),
    );
  const [day, night] = [css.slice(0, at), css.slice(at)];
  const mood = (text: string, m: string) => read(text, `:root[data-mood="${m}"]`);
  const themes = (["light", "dark"] as const).map((name) => ({
    name,
    moods: MOODS.map((m) => ({
      mood: m,
      t: {
        ...read(day, ":root"),
        ...(name === "light" ? mood(day, m) : { ...read(night, ":root"), ...mood(night, m) }),
      } as Tokens,
    })),
  }));

  const colour = (t: Tokens, value: string | undefined): Rgba => {
    const text = (value ?? "").replace(/var\(--([\w-]+)\)/g, (_, name: string) => t[name] ?? "").trim();
    if (/^#[0-9a-f]{6}$/.test(text))
      return [...([1, 3, 5].map((i) => Number.parseInt(text.slice(i, i + 2), 16)) as Rgb), 1];
    const [r, g, b, alpha = 1] = (/^rgba?\(/.test(text) ? (text.match(/[\d.]+/g) ?? []) : []).map(Number);
    if (r === undefined || g === undefined || b === undefined) throw new Error(`Not a colour: "${value}"`);
    return [r, g, b, alpha];
  };
  /** What the eye sees of the tokens in `layers`, each laid over the one before it. */
  const laid = (t: Tokens, layers: string[]): Rgb =>
    layers.reduce<Rgb>(
      (under, name) => {
        const [r, g, b, alpha] = colour(t, t[name]);
        return [r, g, b].map((c, i) => c * alpha + (under[i] as number) * (1 - alpha)) as Rgb;
      },
      [0, 0, 0],
    );
  const lum = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: Rgb, b: Rgb) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
    return (x + 0.05) / (y + 0.05);
  };

  /** The lightest and the darkest colour of the air, over the four moods of a theme. */
  const extremes = (moods: Array<{ mood: string; t: Tokens }>) => {
    const all = moods
      .flatMap(({ mood: m, t }) => AIR.map((air) => ({ where: `${m}, ${air}`, t, air })))
      .sort((a, b) => lum(laid(a.t, [a.air])) - lum(laid(b.t, [b.air])));
    return [all[0], all.at(-1)] as Array<(typeof all)[number]>;
  };
  /** Each pair that is under `least` over the lightest or the darkest air, in words. */
  const faint = (theme: (typeof themes)[number], pairs: Array<[string, string[]]>, least: number) =>
    extremes(theme.moods).flatMap(({ where, t, air }) =>
      pairs.flatMap(([mark, surface]) => {
        const under = laid(t, [air, ...surface]);
        const r = ratio(laid(t, [air, ...surface, mark]), under);
        return r >= least
          ? []
          : [`${mark} on ${surface.join(" + ") || "air"} over ${where}: ${r.toFixed(2)}`];
      }),
    );
  const each = (inks: string[], surfaces: string[][]) =>
    inks.flatMap((ink) => surfaces.map((surface): [string, string[]] => [ink, surface]));

  it.each(themes)(
    "$name: text on a card is readable over the lightest and the darkest air (4.5:1)",
    (theme) => {
      expect(
        faint(
          theme,
          [
            ...each(
              ["ink", "ink-2", "ink-3", "out-ink", "good-ink", "alert-ink"],
              [["card"], ["card-2"], ["sheet"], ["sheet", "card"], ["glass-solid"], ["panel"]],
            ),
            // A well in a card: the parts of the score, small numbers, fields.
            ...each(["ink", "ink-2", "ink-3"], [["card", "well"]]),
            ["ink", ["card", "tint"]],
            ["ink", ["card", "tint-2"]],
            ["ink", ["card", "raised"]],
            ["ink", ["card", "caution-tint"]],
            ["ink", ["card", "alert-tint"]],
            ["out-ink", ["card", "out-tint"]],
            ["good-ink", ["card", "good-tint"]],
            ["alert-ink", ["card", "alert-tint"]],
          ],
          4.5,
        ),
      ).toEqual([]);
    },
  );

  it.each(themes)("$name: text on the glass of the sidebar is readable (4.5:1)", (theme) => {
    expect(
      faint(
        theme,
        [
          ...each(["ink", "ink-2", "ink-3"], [["glass"]]),
          ...each(["ink", "ink-2"], [["glass", "well"]]),
          ["ink", ["glass", "tint-2"]],
          ["ink", ["glass", "raised"]],
        ],
        4.5,
      ),
    ).toEqual([]);
  });

  it.each(themes)("$name: text on the air itself is readable, with no card under it (4.5:1)", (theme) => {
    // The strip of days and the line at the end of a day stand on the air.
    const inkOf = (file: string, selector: string) =>
      new RegExp(`(?:^|\\})\\s*\\${selector} \\{[^}]*[^-]color:\\s*var\\(--([\\w-]+)\\)`).exec(
        styles(file),
      )?.[1] ?? "";
    const strip = inkOf("DayStrip.module.css", ".day");
    const age = inkOf("../day/Day.module.css", ".fresh");
    expect(faint(theme, each(["ink", "ink-2", strip, age], [[]]), 4.5)).toEqual([]);
    expect(faint(theme, [["ink", ["raised"]]], 4.5)).toEqual([]);
  });

  it.each(themes)("$name: text on the ink of a button is readable (4.5:1)", (theme) => {
    expect(faint(theme, each(["on-ink"], [["ink"], ["ink-press"]]), 4.5)).toEqual([]);
  });

  it.each(themes)("$name: marks and edges stand out from a card (3:1)", (theme) => {
    const marks = [
      "band-edge",
      "out",
      "alert",
      "caution",
      "s1",
      "s2",
      "s3",
      "s-mute",
      "p1",
      "p2",
      "p3",
      "p4",
      "focus",
    ];
    expect(faint(theme, each(marks, [["card"], ["panel"]]), 3)).toEqual([]);
  });

  it("gives every colour of the light theme that is a surface or an ink a dark one", () => {
    const dark = read(night, ":root");
    for (const name of [
      "air",
      "air-1",
      "air-2",
      "air-3",
      "ground",
      "panel",
      "card",
      "card-2",
      "well",
      "glass",
      "glass-solid",
      "sheet",
      "ink",
      "ink-2",
      "ink-3",
      "rule",
      "rule-soft",
      "band",
      "out",
      "sunk",
      "tint",
    ])
      expect([name, name in dark]).toEqual([name, true]);
  });

  it("gives the air of every mood a dark one", () => {
    for (const m of ["go", "easy", "rest"])
      expect([m, Object.keys(mood(night, m)).sort()]).toEqual([m, Object.keys(mood(day, m)).sort()]);
  });
});
