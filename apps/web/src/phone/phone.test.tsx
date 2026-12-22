import { readFileSync } from "node:fs";
import { join } from "node:path";
import { METHODS, type ObsRow } from "@dincharya/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Method } from "../components/Method.tsx";
import { ObsChart } from "../components/ObsChart.tsx";
import { getPerson, setPerson, setSignedIn } from "../person.ts";
import { routeTree } from "../router.tsx";
import { Routed } from "../test/routed.tsx";

/** A style sheet as it is written: a test has no layout, so the rules are read as text. */
const styles = (file: string) =>
  readFileSync(join(import.meta.dirname, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = styles("../styles/tokens.css");
const phoneCss = styles("PhoneShell.module.css");

/** The contrast of two colours that hide what is behind them, as WCAG counts it. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x = 0, y = 0] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A narrow screen with motion reduced, so that a sheet closes at once. */
function phone() {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("scrollTo", () => {});
}

interface Portal {
  /** How many of Alex, Maya and Noor there are: from three on the bar has a sheet in the place of the pair. */
  people?: 1 | 2 | 3;
  canAdd?: boolean;
  connected?: boolean;
  running?: boolean;
  lastSync?: { finishedAt: number; errors: Record<string, string> } | null;
  /** How far the person's clock is from UTC, in seconds. */
  offset?: number;
}

const TODAY = "2026-11-30";

function portal(o: Portal = {}) {
  const { people = 2, canAdd = true, connected = true, running = false, lastSync = null, offset = 0 } = o;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      const who = init.headers["X-Dincharya-Person"] ?? "me";
      if (url.startsWith("/api/people"))
        return json({
          people: [
            { id: "me", name: "Alex", connected: true, tone: "p1" },
            { id: "maya", name: "Maya", connected: false, tone: "p2" },
            { id: "noor", name: "Noor", connected: true, tone: "p3" },
          ].slice(0, people),
          defaultId: "me",
          canAdd,
        });
      if (url.startsWith("/api/status"))
        return json({
          person: who,
          profile: { name: who, timeZone: "Europe/London", offset, today: TODAY },
          login: { connected, daysLeft: null, refreshExpiresAt: null, sameAccountAs: null },
          sync: { running, errors: {} },
          lastSync,
          version: 1,
        });
      if (url.startsWith("/api/methods")) return json({ sri: METHODS.sri });
      // The screens' own data is not what these tests look at.
      return json({ error: "not in this test" }, 500);
    }),
  );
}

function open(path: string) {
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  phone();
  portal();
});

afterEach(() => {
  setPerson(null);
  setSignedIn(null, null);
  vi.unstubAllGlobals();
});

describe("phone app", () => {
  it("has five tabs, marks More for a screen reached from there, and offers the way back", async () => {
    open("/heart");
    const tabs = within(await screen.findByRole("navigation", { name: "Sections" }));
    await tabs.findByRole("link", { name: "Together" });
    expect(tabs.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Today",
      "Together",
      "Sleep",
      "Training",
      "More",
    ]);
    expect(tabs.getByRole("link", { name: "More" })).toHaveAttribute("aria-current", "page");
    expect(tabs.getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
    // Opened with nothing before it, the screen goes back to More.
    const banner = within(screen.getByRole("banner"));
    expect(banner.getByRole("link", { name: "More" })).toHaveAttribute("href", "/more");
  });

  it("goes back to Today from a screen that a tile on Today opened", async () => {
    const router = open("/");
    await screen.findByRole("navigation", { name: "Sections" });
    await router.navigate({ to: "/heart" });
    const banner = within(screen.getByRole("banner"));
    expect(await banner.findByRole("link", { name: "Today" })).toHaveAttribute("href", "/");
  });

  it("marks a tab's own screen and shows no way back there", async () => {
    open("/sleep");
    const tabs = within(await screen.findByRole("navigation", { name: "Sections" }));
    expect(tabs.getByRole("link", { name: "Sleep" })).toHaveAttribute("aria-current", "page");
    expect(within(screen.getByRole("banner")).queryByRole("link")).toBeNull();
  });

  it("switches person in a sheet that holds the focus and gives it back", async () => {
    const user = userEvent.setup();
    portal({ people: 3 });
    open("/sleep");
    const who = await screen.findByRole("button", { name: "Showing Alex. Switch person" });
    await user.click(who);
    const sheet = screen.getByRole("dialog", { name: "Show" });
    expect(sheet).toHaveFocus();
    expect(within(sheet).getByRole("button", { name: /Alex/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(sheet).getByText("Google not connected")).toBeInTheDocument();
    // Tab stays inside the sheet: from the last control it goes to the first.
    const inside = within(sheet).getAllByRole("button").concat(within(sheet).getAllByRole("link"));
    (inside.at(-1) as HTMLElement).focus();
    await user.tab();
    expect(within(sheet).getByRole("button", { name: "Close" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(who).toHaveFocus();

    await user.click(who);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Maya/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(getPerson()).toBe("maya");
    await screen.findByRole("button", { name: "Showing Maya. Switch person" });
  });

  it("shows the other of two people with one tap, on the same screen", async () => {
    const user = userEvent.setup();
    const router = open("/sleep");
    const pair = within(await screen.findByRole("group", { name: "Who is shown" }));
    expect(pair.getByRole("button", { name: "Alex" })).toHaveAttribute("aria-pressed", "true");
    await user.click(pair.getByRole("button", { name: "Maya" }));
    expect(getPerson()).toBe("maya");
    await waitFor(() =>
      expect(pair.getByRole("button", { name: "Maya" })).toHaveAttribute("aria-pressed", "true"),
    );
    expect(router.state.location.pathname).toBe("/sleep");
  });

  it("opens a method note in a sheet", async () => {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Routed>
          <Method id="sri" label="How regularity is measured" />
        </Routed>
      </QueryClientProvider>,
    );
    const trigger = await screen.findByRole("button", { name: /^How regularity is measured/ });
    await user.click(trigger);
    const sheet = screen.getByRole("dialog", { name: "How regularity is measured" });
    expect(within(sheet).getByText(METHODS.sri?.what as string)).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("reads a night in the chart's own rows, with no floating readout", () => {
    const dates = ["2026-11-28", "2026-11-29", "2026-11-30"];
    const row: ObsRow = {
      key: "shr",
      label: "Sleeping heart rate",
      unit: "bpm",
      digits: 0,
      method: "sleepingHr",
      value: "61 bpm",
      band: "Range 54-60 bpm",
      forming: 0,
      concern: 1,
      tracker: "Test Band resting 63",
      points: [
        { date: dates[0] as string, v: 55, line: null, band: [54, 60], out: null, t: 57, tBy: "Test Band" },
        { date: dates[1] as string, v: 58, line: null, band: [54, 60], out: null },
        { date: dates[2] as string, v: 61, line: null, band: [54, 60], out: "high" },
      ],
    };
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <ObsChart
          dates={dates}
          rows={[row]}
          selected="2026-11-30"
          title="Your nights"
          caption="Your last 3 nights"
        />
      </QueryClientProvider>,
    );
    expect(container.querySelector("figure")).toHaveAttribute("data-stacked");
    // At rest the row shows the day the page is on.
    expect(screen.getByText("61 bpm")).toBeInTheDocument();
    expect(screen.getByText("Night ending Mon 30 Nov")).toBeInTheDocument();
    const chart = screen.getByRole("application");
    fireEvent.keyDown(chart, { key: "Home" });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Night ending Sat 28 Nov")).toBeInTheDocument();
    // The row itself reads the night.
    expect(within(chart).getByText("55 bpm")).toBeInTheDocument();
    expect(screen.getByText("Test Band 57")).toBeInTheDocument();
    fireEvent.keyDown(chart, { key: "End" });
    expect(screen.getByText("Above your range")).toBeInTheDocument();
    // The table holds the same number.
    fireEvent.click(screen.getByRole("button", { name: "Your last 3 nights: show as a table" }));
    const sheet = within(screen.getByRole("dialog", { name: "Your last 3 nights" }));
    expect(sheet.getByRole("row", { name: /^Sat.28.Nov/ })).toHaveTextContent(/55.bpm/);
  });
});

describe("the bar over a day on the phone", () => {
  const day = async () =>
    within(await within(await screen.findByRole("banner")).findByRole("group", { name: "Day" }));

  it.each(["/", "/together"])("names the day at %s and turns it, never past today", async (path) => {
    // Arrange
    const router = open(path);
    const control = await day();
    expect(control.getByText("Today").closest("time")).toHaveAttribute("datetime", TODAY);
    expect(control.getByRole("button", { name: "Next day, Tue 1 Dec" })).toBeDisabled();
    // On the day itself there is no way back to it.
    expect(control.queryByRole("button", { name: "Today" })).toBeNull();

    // Act and assert: two days back, one on, and to today.
    fireEvent.click(control.getByRole("button", { name: "Previous day, Sun 29 Nov" }));
    fireEvent.click(await control.findByRole("button", { name: "Previous day, Sat 28 Nov" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-11-28" }));
    fireEvent.click(await control.findByRole("button", { name: "Next day, Sun 29 Nov" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-11-29" }));
    expect((await control.findByText("Sun 29 Nov")).closest("time")).toHaveAttribute(
      "datetime",
      "2026-11-29",
    );
    fireEvent.click(control.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(router.state.location.pathname).toBe(path);
  });

  it("holds no day over a screen that is not about one day", async () => {
    open("/sleep");
    await screen.findByRole("group", { name: "Who is shown" });
    expect(within(screen.getByRole("banner")).queryByRole("group", { name: "Day" })).toBeNull();
  });
});

describe("the person on the phone", () => {
  it("has one button for a person alone, with the way to add another", async () => {
    portal({ people: 1 });
    open("/sleep");
    fireEvent.click(await screen.findByRole("button", { name: "Showing Alex. Switch person" }));
    const sheet = within(screen.getByRole("dialog", { name: "Show" }));
    expect(sheet.getByRole("link", { name: "Add a person" })).toHaveAttribute("href", "/settings#people");
  });

  it("offers nobody to add where the portal takes no more", async () => {
    portal({ people: 3, canAdd: false });
    open("/sleep");
    fireEvent.click(await screen.findByRole("button", { name: "Showing Alex. Switch person" }));
    const sheet = within(screen.getByRole("dialog", { name: "Show" }));
    expect(sheet.getByRole("button", { name: /Noor/ })).toBeInTheDocument();
    expect(sheet.queryByRole("link", { name: "Add a person" })).toBeNull();
  });

  it("has a letter that is readable on its colour, by day and by night (4.5:1)", () => {
    const at = tokens.indexOf("@media (prefers-color-scheme: dark)");
    const colours = (css: string) =>
      Object.fromEntries([...css.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
    const light = colours(tokens.slice(0, at));
    const letter = /^\.avatar \{[^}]*[^-]color:\s*var\(--([\w-]+)\)/m.exec(phoneCss)?.[1] ?? "";
    for (const theme of [light, { ...light, ...colours(tokens.slice(at)) }])
      for (const tone of ["p1-ink", "p2-ink", "p3-ink", "p4-ink"])
        expect(contrast(theme[letter] as string, theme[tone] as string), tone).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the tab bar", () => {
  it("draws itself in while the page goes down, and is whole again on the way up", async () => {
    // Arrange
    open("/sleep");
    const tabs = await screen.findByRole("navigation", { name: "Sections" });
    const scrollTo = (y: number) => {
      vi.stubGlobal("scrollY", y);
      fireEvent.scroll(window);
    };

    // Act and assert: every tab keeps its name for a screen reader all the way.
    scrollTo(40);
    expect(tabs).not.toHaveAttribute("data-small");
    scrollTo(400);
    expect(tabs).toHaveAttribute("data-small");
    expect(within(tabs).getByRole("link", { name: "Training" })).toBeInTheDocument();
    scrollTo(396);
    expect(tabs).toHaveAttribute("data-small");
    scrollTo(300);
    expect(tabs).not.toHaveAttribute("data-small");
  });

  it("waits until the portal has said how many people there are", async () => {
    // Arrange: the list of people is held back.
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const real = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).startsWith("/api/people")) await held;
      return real?.(url, init) as Promise<Response>;
    });
    open("/more");
    const tabs = await screen.findByRole("navigation", { name: "Sections" });
    expect(tabs).toHaveAttribute("data-waiting");

    // Act
    answer();

    // Assert
    await waitFor(() => expect(tabs).not.toHaveAttribute("data-waiting"));
    expect(within(tabs).getByRole("link", { name: "Together" })).toBeInTheDocument();
  });
});

describe("More", () => {
  const main = async () => within(await screen.findByRole("main"));
  /** The tiles, each as its address and its words. */
  const tiles = (list: HTMLElement) =>
    within(list)
      .getAllByRole("link")
      .map((a) => [
        a.getAttribute("href"),
        a.querySelector("b")?.textContent,
        a.querySelector("small")?.textContent,
      ]);

  it("has a tile for every other screen, with what is behind it", async () => {
    // Arrange and act
    open("/more");
    const page = await main();
    await page.findByRole("link", { name: /^Body/ });

    // Assert
    expect(tiles(page.getByRole("list"))).toEqual([
      ["/week", "Week", "Plan and review"],
      ["/heart", "Heart", "Night signals and zones"],
      ["/move", "Move", "Steps and still time"],
      ["/patterns", "Patterns", "What goes together"],
      ["/body", "Body", "Weight and scans"],
      ["/research", "Research", "The studies behind it"],
      ["/record", "Record", "Blood tests and tape"],
      ["/settings", "Settings", "Targets, Google, people"],
    ]);
  });

  it("leaves out Body for one person, who has a tab for it", async () => {
    portal({ people: 1 });
    open("/more");
    const page = await main();
    await page.findByRole("button", { name: /^Sync now/ });
    expect(tiles(page.getByRole("list")).map(([to]) => to)).toEqual([
      "/week",
      "/heart",
      "/move",
      "/patterns",
      "/research",
      "/record",
      "/settings",
    ]);
    const tabs = within(screen.getByRole("navigation", { name: "Sections" }));
    expect(tabs.getByRole("link", { name: "Body" })).toBeInTheDocument();
  });

  it("opens the screen of a tile, and asks for its numbers as soon as a finger is on it", async () => {
    // Arrange
    const router = open("/more");
    const page = await main();
    await page.findByRole("button", { name: /^Sync now/ });
    const heart = page.getByRole("link", { name: /^Heart/ });
    expect(fetch).not.toHaveBeenCalledWith("/api/heart", expect.anything());

    // Act and assert
    fireEvent.touchStart(heart);
    expect(fetch).toHaveBeenCalledWith("/api/heart", expect.anything());
    fireEvent.click(heart);
    await waitFor(() => expect(router.state.location.pathname).toBe("/heart"));
    const back = within(screen.getByRole("banner")).getByRole("link", { name: "More" });
    expect(back).toHaveAttribute("href", "/more");
  });

  it("starts a sync", async () => {
    // Arrange
    open("/more");
    const sync = await (await main()).findByRole("button", { name: /^Sync now/ });
    expect(sync).toHaveTextContent("Not synced yet");

    // Act
    fireEvent.click(sync);

    // Assert
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith("/api/sync", expect.objectContaining({ method: "POST" })),
    );
  });

  it("says when the last sync ended, on the person's own clock, and how many data types it missed", async () => {
    // Arrange: a sync of three hours ago, for a person whose clock is five and a half hours on.
    const ended = Math.floor(Date.now() / 1000) - 3 * 3600;
    const clock = new Date((ended + 19_800) * 1000).toISOString().slice(11, 16);
    portal({
      offset: 19_800,
      lastSync: {
        finishedAt: ended,
        errors: { steps: "refused", "steps totals": "refused", sleep: "refused" },
      },
    });

    // Act
    open("/more");

    // Assert: the text is read out when it changes.
    const note = await (await main()).findByText(`Synced at ${clock}, 2 failed`);
    expect(note).toHaveAttribute("aria-live", "polite");
  });

  it("says that a sync is running, and offers to start no other", async () => {
    portal({ running: true, lastSync: { finishedAt: 1, errors: { steps: "refused" } } });
    open("/more");
    const sync = await (await main()).findByRole("button", { name: /^Sync now/ });
    expect(sync).toBeDisabled();
    // The failures of the sync before are not said while a new one runs.
    expect(sync).toHaveTextContent(/^Sync nowSyncing$/);
  });

  it("offers to connect Google in the place of the sync while there is no login", async () => {
    portal({
      connected: false,
      lastSync: { finishedAt: 1, errors: { login: "The Google login has ended." } },
    });
    open("/more");
    const page = await main();
    const connect = await page.findByRole("link", { name: /^Connect Google/ });
    expect(connect).toHaveAttribute("href", "/settings");
    expect(within(connect).getByText("Google not connected")).toBeInTheDocument();
    expect(page.queryByRole("button", { name: /Sync now/ })).toBeNull();
  });
});
