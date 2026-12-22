import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPerson, setPerson, setSignedIn } from "../person.ts";
import { routeTree } from "../router.tsx";
import { session } from "../session.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

interface Portal {
  /** How many of Alex, Maya and Noor there are: two are a pair of names, more have a menu. */
  people?: 1 | 2 | 3;
  canAdd?: boolean;
  /** The Google login of the person on screen. */
  connected?: boolean;
  running?: boolean;
  lastSync?: { finishedAt: number; errors: Record<string, string> } | null;
  /** How far the person's clock is from UTC, in seconds. */
  offset?: number;
}

/** The website view at `path`. */
function open(path: string, o: Portal = {}) {
  const { people = 2, canAdd = true, connected = true, running = false, lastSync = null, offset = 0 } = o;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/people"))
        return json({
          people: [
            { id: "me", name: "Alex", connected, tone: "p1" },
            { id: "maya", name: "Maya", connected: true, tone: "p2" },
            { id: "noor", name: "Noor", connected: true, tone: "p3" },
          ].slice(0, people),
          defaultId: "me",
          canAdd,
        });
      if (url.startsWith("/api/status"))
        return json({
          person: new Headers(init?.headers).get("x-dincharya-person") ?? "me",
          profile: { name: "Alex", timeZone: "Europe/London", offset, today: "2026-12-02" },
          login: { connected, daysLeft: null, refreshExpiresAt: null, sameAccountAs: null },
          sync: { running, errors: {} },
          lastSync,
          version: 1,
        });
      // The pages' own data is not what these tests look at.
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

const ALL = ["Today", "Week", "Sleep", "Heart", "Training", "Body", "Move", "Patterns", "Record", "Research"];
/** The sidebar, once it is on screen. */
const sidebar = async () => within(await screen.findByRole("banner"));
const sections = () => within(screen.getByRole("navigation", { name: "Sections" }));
const shown = () =>
  sections()
    .getAllByRole("link")
    .map((a) => a.textContent);

beforeEach(() => {
  vi.stubGlobal("scrollTo", () => {});
});

afterEach(() => {
  setPerson(null);
  setSignedIn(null, null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the sections in the sidebar", () => {
  it("are all in view, in order, with no menu that hides some and no day control", async () => {
    // Arrange and act
    open("/body");
    const bar = await sidebar();

    await waitFor(() => expect(shown()).toEqual(ALL));
    expect(bar.queryByRole("button", { name: "More" })).toBeNull();
    expect(bar.queryByRole("group", { name: "Day" })).toBeNull();
  });

  it("are the same for one person, who has no switch", async () => {
    open("/body", { people: 1 });
    await (await sidebar()).findByRole("button", { name: "Showing Alex. Switch person" });
    expect(shown()).toEqual(ALL);
    expect(screen.queryByRole("group", { name: "Who is shown" })).toBeNull();
  });

  it.each([
    ["/body", "Body"],
    ["/?date=2026-11-20", "Today"],
  ])("mark the page on screen, whichever day it shows: %s", async (path, name) => {
    open(path);
    await sidebar();
    expect(sections().getAllByRole("link", { current: "page" })).toEqual([
      sections().getByRole("link", { name }),
    ]);
  });

  it("open their page, and mark it", async () => {
    // Arrange
    const router = open("/body");
    await sidebar();

    // Act
    fireEvent.click(sections().getByRole("link", { name: "Patterns" }));

    // Assert
    await waitFor(() => expect(router.state.location.pathname).toBe("/patterns"));
    await waitFor(() =>
      expect(sections().getByRole("link", { name: "Patterns" })).toHaveAttribute("aria-current", "page"),
    );
    expect(sections().getByRole("link", { name: "Body" })).not.toHaveAttribute("aria-current");
  });

  it("ask for a page's numbers as soon as the pointer or the focus is on its link", async () => {
    // Arrange
    open("/body");
    await (await sidebar()).findByRole("button", { name: "Sync now" });
    const asked = (view: string) => vi.mocked(fetch).mock.calls.some(([url]) => url === `/api/${view}`);

    // Act and assert
    expect([asked("sleep"), asked("heart")]).toEqual([false, false]);
    fireEvent.pointerEnter(sections().getByRole("link", { name: "Sleep" }));
    expect([asked("sleep"), asked("heart")]).toEqual([true, false]);
    fireEvent.focus(sections().getByRole("link", { name: "Heart" }));
    expect(asked("heart")).toBe(true);
  });
});

describe("the foot of the sidebar", () => {
  it("leads to Settings, and marks it while it is on screen", async () => {
    // Arrange
    const router = open("/body");
    const bar = await sidebar();
    const link = bar.getByRole("link", { name: "Settings" });
    expect(link).not.toHaveAttribute("aria-current");

    // Act
    fireEvent.click(link);

    // Assert
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings"));
    await waitFor(() => expect(link).toHaveAttribute("aria-current", "page"));
    expect(sections().queryByRole("link", { current: "page" })).toBeNull();
  });
});

describe("the switch of two people", () => {
  const who = async () => within(await (await sidebar()).findByRole("group", { name: "Who is shown" }));
  const pressed = (g: Awaited<ReturnType<typeof who>>) =>
    g
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-pressed") === "true")
      .map((b) => b.getAttribute("aria-label"));

  it("goes from one person to both and on to the other, and keeps the day", async () => {
    // Arrange
    const router = open("/?date=2026-11-20");
    const group = await who();
    expect(group.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Alex",
      "Together",
      "Maya",
    ]);
    await waitFor(() => expect(pressed(group)).toEqual(["Alex"]));

    // Act and assert
    fireEvent.click(group.getByRole("button", { name: "Together" }));
    await waitFor(() =>
      expect(router.state.location).toMatchObject({
        pathname: "/together",
        search: { date: "2026-11-20" },
      }),
    );
    await waitFor(() => expect(pressed(group)).toEqual(["Together"]));
    // The page of both is nobody's section.
    expect(sections().queryByRole("link", { current: "page" })).toBeNull();
    fireEvent.click(group.getByRole("button", { name: "Maya" }));
    await waitFor(() =>
      expect(router.state.location).toMatchObject({ pathname: "/", search: { date: "2026-11-20" } }),
    );
    expect(getPerson()).toBe("maya");
    await waitFor(() => expect(pressed(group)).toEqual(["Maya"]));
  });

  it("asks before it leaves changes that are not saved", async () => {
    const router = open("/body");
    const group = await who();
    session.setUnsaved(true);
    vi.stubGlobal("confirm", () => false);
    fireEvent.click(group.getByRole("button", { name: "Together" }));
    expect(router.state.location.pathname).toBe("/body");
    session.setUnsaved(false);
  });

  it("is a line of the menu where there are more than two", async () => {
    const router = open("/body", { people: 3 });
    fireEvent.click(await (await sidebar()).findByRole("button", { name: "Showing Alex. Switch person" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Together" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/together"));
    expect(
      await (await sidebar()).findByRole("button", { name: "Showing everyone together. Switch person" }),
    ).toHaveTextContent("Together");
  });
});

describe("the person in the sidebar", () => {
  it("opens the menu on the person on screen, and closes it on a click outside or when the focus moves on", async () => {
    // Arrange
    open("/body", { people: 3 });
    const bar = await sidebar();
    const name = await bar.findByRole("button", { name: "Showing Alex. Switch person" });
    expect(name).toHaveAttribute("aria-haspopup", "menu");
    expect(name).toHaveAttribute("aria-expanded", "false");

    // Act
    fireEvent.click(name);

    // Assert: the people as radio items, the one on screen checked and in focus, then the way to add one.
    expect(name).toHaveAttribute("aria-expanded", "true");
    const menu = () => within(screen.getByRole("menu"));
    expect(menu().getByRole("menuitemradio", { name: /Alex/ })).toHaveAttribute("aria-checked", "true");
    expect(menu().getByRole("menuitemradio", { name: /Alex/ })).toHaveFocus();
    expect(menu().getByRole("menuitemradio", { name: /Maya/ })).toHaveAttribute("aria-checked", "false");
    expect(menu().getByRole("menuitem", { name: "Add a person" })).toHaveAttribute(
      "href",
      "/settings#people",
    );
    // The focus moving inside the menu keeps it open; moving on to another control closes it.
    fireEvent.focusOut(menu().getByRole("menuitemradio", { name: /Alex/ }), {
      relatedTarget: menu().getByRole("menuitemradio", { name: /Maya/ }),
    });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.focusOut(menu().getByRole("menuitemradio", { name: /Alex/ }), {
      relatedTarget: bar.getByRole("link", { name: "Settings" }),
    });
    expect(screen.queryByRole("menu")).toBeNull();
    // A click outside closes it too; a click inside does not.
    fireEvent.click(name);
    fireEvent.pointerDown(menu().getByRole("menuitemradio", { name: /Maya/ }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    // The way to add a person closes the menu as it opens Settings.
    fireEvent.click(name);
    fireEvent.click(menu().getByRole("menuitem", { name: "Add a person" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("moves through the menu with the keys, round at both ends, and closes it with Escape", async () => {
    // Arrange: the person on screen is the second of three.
    setPerson("maya");
    open("/body", { people: 3 });
    const name = await (await sidebar()).findByRole("button", { name: "Showing Maya. Switch person" });

    // Act: a button opens on Enter or Space as a click.
    name.focus();
    fireEvent.click(name);
    const menu = screen.getByRole("menu");
    const person = (who: RegExp) => within(menu).getByRole("menuitemradio", { name: who });
    const add = within(menu).getByRole("menuitem", { name: "Add a person" });

    // Assert
    expect(person(/Maya/)).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(person(/Noor/)).toHaveFocus();
    fireEvent.keyDown(menu, { key: "End" });
    expect(add).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(within(menu).getByRole("menuitem", { name: "Together" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(person(/Alex/)).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(add).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Home" });
    expect(within(menu).getByRole("menuitem", { name: "Together" })).toHaveFocus();
    // Any other key is not the menu's: the focus stays.
    fireEvent.keyDown(menu, { key: "a" });
    expect(within(menu).getByRole("menuitem", { name: "Together" })).toHaveFocus();
    // Escape closes it and gives the focus back to the button.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(name).toHaveFocus();
  });

  it("shows another person from the menu, on the page that is on screen", async () => {
    // Arrange
    const router = open("/body", { people: 3 });
    fireEvent.click(await (await sidebar()).findByRole("button", { name: "Showing Alex. Switch person" }));
    const other = await screen.findByRole("menuitemradio", { name: /Maya/ });

    // Act
    fireEvent.click(other);

    // Assert
    expect(getPerson()).toBe("maya");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(await screen.findByRole("button", { name: "Showing Maya. Switch person" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/body");
  });

  it("shows two people as a pair of names, and keeps the page and the day on a switch", async () => {
    // Arrange
    const router = open("/week?date=2026-11-20");
    const pair = within(await (await sidebar()).findByRole("group", { name: "Who is shown" }));
    expect(pair.getByRole("button", { name: "Alex" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: /Switch person/ })).toBeNull();

    // Act
    fireEvent.click(pair.getByRole("button", { name: "Maya" }));

    // Assert
    expect(getPerson()).toBe("maya");
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-11-20" }));
    expect(router.state.location.pathname).toBe("/week");
  });

  it("is a name and no control where there is nobody else and nobody to add", async () => {
    open("/body", { people: 1, canAdd: false });
    const bar = await sidebar();
    expect(await bar.findByText("Alex")).toBeInTheDocument();
    await waitFor(() => expect(bar.queryByRole("button", { name: /Switch person/ })).toBeNull());
    expect(bar.queryByRole("group", { name: "Who is shown" })).toBeNull();
  });

  it("offers nobody to add where the portal takes no more", async () => {
    open("/body", { people: 3, canAdd: false });
    fireEvent.click(await (await sidebar()).findByRole("button", { name: "Showing Alex. Switch person" }));
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(3);
    expect(screen.queryByRole("menuitem", { name: "Add a person" })).toBeNull();
  });
});

describe("the sync in the sidebar", () => {
  it("starts from the round arrow", async () => {
    // Arrange
    open("/body");
    const bar = await sidebar();

    // Act
    fireEvent.click(await bar.findByRole("button", { name: "Sync now" }));

    // Assert
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith("/api/sync", expect.objectContaining({ method: "POST" })),
    );
  });

  it("says that Google is not connected as a link to Settings", async () => {
    // Arrange and act
    open("/body", { people: 3, connected: false });
    const bar = await sidebar();

    // Assert
    const link = await bar.findByRole("link", { name: "Google not connected" });
    expect(link).toHaveAttribute("href", "/settings");
    expect(bar.getByRole("button", { name: "Sync now" })).toBeDisabled();
    // The person menu says it for each person it is true of.
    fireEvent.click(bar.getByRole("button", { name: "Showing Alex. Switch person" }));
    const people = within(screen.getByRole("menu"));
    expect(
      within(people.getByRole("menuitemradio", { name: /Alex/ })).getByText("Google not connected"),
    ).toBeInTheDocument();
    expect(
      within(people.getByRole("menuitemradio", { name: /Maya/ })).queryByText("Google not connected"),
    ).toBeNull();
  });

  it("says when the last one finished and how many parts failed, also as the title of its button", async () => {
    // Arrange: a sync that finished 10 minutes ago with one part failed.
    const finishedAt = Math.floor(Date.now() / 1000) - 600;

    // Act
    open("/body", { lastSync: { finishedAt, errors: { steps: "refused" } } });
    const bar = await sidebar();

    // Assert
    expect(await bar.findByText("Synced 10 min ago, 1 failed")).toBeInTheDocument();
    expect(bar.getByRole("button", { name: "Sync failed: 1 data type. Sync now" })).toHaveAttribute(
      "title",
      "Synced 10 min ago, 1 failed. Sync now",
    );
  });

  it("gives the time of an earlier one on the person's own clock", async () => {
    // Arrange: three hours ago, for a person whose clock is five and a half hours ahead of UTC.
    const finishedAt = Math.floor(Date.now() / 1000) - 3 * 3600;
    const clock = new Date((finishedAt + 19_800) * 1000).toISOString().slice(11, 16);

    // Act
    open("/body", { offset: 19_800, lastSync: { finishedAt, errors: {} } });

    // Assert
    expect(await (await sidebar()).findByText(`Synced at ${clock}`)).toBeInTheDocument();
  });

  it("says that one is running, and does not offer to start another", async () => {
    // Arrange and act
    open("/body", { running: true, lastSync: { finishedAt: 1, errors: { steps: "refused" } } });
    const bar = await sidebar();

    // Assert: the failures of the sync before are not said while a new one runs.
    expect(await bar.findByText("Syncing")).toBeInTheDocument();
    expect(bar.getByRole("button", { name: "Sync now" })).toBeDisabled();
  });

  it("says its state as plain text while Google is connected", async () => {
    // Arrange and act
    open("/body");
    const bar = await sidebar();

    // Assert
    expect(await bar.findByText("Not synced yet")).toBeInTheDocument();
    expect(bar.queryByRole("link", { name: "Google not connected" })).toBeNull();
    expect(bar.getByRole("button", { name: "Sync now" })).toBeEnabled();
  });
});
