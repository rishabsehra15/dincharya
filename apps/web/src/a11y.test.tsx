/**
 * Keyboard, screen-reader and touch basics: a way past the sidebar, a title for each page, the focus
 * on the new page after a route change, a failed sync that is seen at every width, Settings that
 * marks each wrong value and asks before changes are dropped, a failure screen in plain words,
 * and 44 px controls for every coarse pointer.
 */

import { readFileSync } from "node:fs";
import type { Home, Profile } from "@dincharya/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Failed } from "./components/Page.tsx";
import { getPerson, setPerson, setSignedIn } from "./person.ts";
import { LEAVE_QUESTION, mayLeave, pageTitle } from "./route.tsx";
import { routeTree } from "./router.tsx";
import { session } from "./session.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const DATE = "2026-12-02";

const profile: Profile = {
  name: "Alex",
  sex: "male",
  birthDate: "1990-01-01",
  heightCm: 170,
  timeZone: "Europe/London",
  bmiBands: "standard",
  sleepNeedH: 8,
  bedtime: "23:30",
  wakeTime: "07:30",
  stepGoal: 10_000,
  workdays: [0, 1, 2, 3, 4],
  weekly: { 0: "rest", 1: "gym", 2: "rest", 3: "gym", 4: "rest", 5: "gym", 6: "run" },
  goal: { weightLowKg: 71, weightHighKg: 72, label: "Goal" },
  lossRatePct: { min: 0.5, max: 1 },
  plannedIntakeKcal: 2100,
  phases: [],
  hrMaxOverride: null,
  email: "",
};

/** The day of one person, as short as the page takes it. */
const home: Home = {
  date: DATE,
  isToday: true,
  score: {
    value: 80,
    verdict: null,
    provisional: null,
    action: "Train as planned.",
    why: "All signals are in your range.",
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

interface Portal {
  connected?: boolean;
  running?: boolean;
  lastSync?: { finishedAt: number; errors: Record<string, string> } | null;
  /** What the portal answers for a view, by its name. A promise holds the answer back. */
  views?: Record<string, unknown>;
}

/** `path` on a portal of two people: the website view, or the phone app. */
function open(path: string, on: "website" | "phone" = "website", o: Portal = {}) {
  const { connected = true, running = false, lastSync = null, views = {} } = o;
  if (on === "phone") {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduce"),
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal("scrollTo", () => {});
  }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const who = (init?.headers as Record<string, string> | undefined)?.["X-Dincharya-Person"] ?? "me";
      // A person who is added: the portal answers with the new person's id.
      if (url === "/api/people" && init?.method === "POST") return json({ id: "maya" });
      if (url.startsWith("/api/people"))
        return json({
          people: [
            { id: "me", name: "Alex", connected, tone: "p1" },
            { id: "maya", name: "Maya", connected: true, tone: "p2" },
          ],
          defaultId: "me",
        });
      if (url.startsWith("/api/status"))
        return json({
          person: who,
          profile: {
            name: who === "me" ? "Alex" : "Maya",
            timeZone: "Europe/London",
            offset: 0,
            today: DATE,
          },
          login: { connected, daysLeft: null, refreshExpiresAt: null, sameAccountAs: null },
          sync: { running, errors: {} },
          lastSync,
          version: 1,
        });
      if (url.startsWith("/api/profile") && init?.method !== "PUT")
        return json({ ...profile, name: who === "me" ? "Alex" : "Maya" });
      const name = /^\/api\/([a-z]+)/.exec(url)?.[1] ?? "";
      if (name in views) return json(await views[name]);
      return json({ error: "Request failed (500)" }, 500);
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

/** A style sheet as it is written: a test has no layout, so the rules are read as text. */
const sheet = (file: string) =>
  readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The text inside every `@media` block of `css` whose condition is exactly `condition`. */
function media(css: string, condition: string): string {
  const out: string[] = [];
  const head = `@media ${condition} {`;
  for (let from = css.indexOf(head); from >= 0; from = css.indexOf(head, from + 1)) {
    let depth = 1;
    let i = from + head.length;
    for (; i < css.length && depth > 0; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    out.push(css.slice(from + head.length, i - 1));
  }
  return out.join("\n");
}

/** The declarations of every rule that has a selector which passes `pick`, as one text. */
const declarations = (css: string, pick: (selector: string) => boolean) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors = ""]) => selectors.split(",").some((x) => pick(x.trim())))
    .map(([, , body]) => body)
    .join("\n");
const rule = (css: string, selector: string) => declarations(css, (x) => x === selector);

/** The sidebar of the website, once it is on screen. A page's own header comes after it. */
const sidebar = async () => within((await screen.findAllByRole("banner"))[0] as HTMLElement);
const TITLE = document.title;

afterEach(() => {
  session.setUnsaved(false);
  setPerson(null);
  setSignedIn(null, null);
  document.title = TITLE;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("skip link", () => {
  it.each([
    ["website", "/settings"],
    ["phone", "/more"],
  ] as const)("is the first control of the %s and moves the focus to the content", async (on, path) => {
    // Arrange
    const user = userEvent.setup();
    const router = open(path, on);
    await screen.findByRole("heading", { level: 1 });

    // Act: the first Tab of the page.
    await user.tab();

    // Assert
    const skip = screen.getByRole("link", { name: "Skip to content" });
    expect(skip).toHaveFocus();
    expect(document.querySelector("a, button")).toBe(skip);
    expect(skip).toHaveClass("skip-link");
    await user.keyboard("{Enter}");
    const main = screen.getByRole("main");
    expect(main).toHaveFocus();
    expect(main).toHaveAttribute("tabindex", "-1");
    // The address is as it was: the router reads nothing from this.
    expect(router.state.location.pathname).toBe(path);
    expect(router.state.location.hash).toBe("");
  });

  it("is seen only while it has the focus, and the content draws no ring from it", () => {
    const base = sheet("./styles/base.css");
    expect(rule(base, ".skip-link")).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(rule(base, ".skip-link:focus")).toMatch(/clip-path:\s*none/);
    expect(rule(base, "main:focus")).toMatch(/outline:\s*none/);
  });
});

describe("document title", () => {
  it("names the page, then the site", () => {
    expect(pageTitle("/sleep", true)).toBe("Sleep - Dincharya");
    expect(pageTitle("/settings", false)).toBe("Settings - Dincharya");
    expect(pageTitle("/more", false)).toBe("More - Dincharya");
  });

  it("names the first screen Today on the website and on the phone", () => {
    expect(pageTitle("/", true)).toBe("Today - Dincharya");
    expect(pageTitle("/", false)).toBe("Today - Dincharya");
  });

  it("is the site's name alone where no page is on screen", () => {
    expect(pageTitle(undefined, true)).toBe("Dincharya");
    expect(pageTitle("__root__", false)).toBe("Dincharya");
  });

  it("gives every route a name of words only: no number and no person's name", () => {
    const router = createRouter({ routeTree, history: createMemoryHistory() });
    const pages = Object.keys(router.routesById).filter((id) => id !== "__root__");
    expect(pages).toHaveLength(13);
    for (const id of pages)
      for (const wide of [true, false])
        expect(pageTitle(id, wide), `${id}, ${wide ? "website" : "phone"}`).toMatch(
          /^[A-Z][a-z]+ - Dincharya$/,
        );
  });

  it("follows the page on screen on the website", async () => {
    // Arrange and act
    const router = open("/sleep");

    // Assert
    await waitFor(() => expect(document.title).toBe("Sleep - Dincharya"));
    await act(() => router.navigate({ to: "/settings" }));
    await waitFor(() => expect(document.title).toBe("Settings - Dincharya"));
    await act(() => router.navigate({ to: "/" }));
    await waitFor(() => expect(document.title).toBe("Today - Dincharya"));
    // A day in the address is not in the title.
    await act(() => router.navigate({ to: "/", search: { date: "2026-11-30" } }));
    await screen.findAllByRole("heading", { level: 1 });
    expect(document.title).toBe("Today - Dincharya");
  });

  it("follows the screen on the phone", async () => {
    const router = open("/", "phone");
    await waitFor(() => expect(document.title).toBe("Today - Dincharya"));
    await act(() => router.navigate({ to: "/more" }));
    await waitFor(() => expect(document.title).toBe("More - Dincharya"));
  });
});

describe("focus after a route change", () => {
  it("leaves the focus alone on the first load", async () => {
    // Arrange and act
    open("/settings");
    const title = await screen.findByRole("heading", { level: 1, name: "Settings" });
    await screen.findByLabelText("Steps a day");

    // Assert
    expect(title).toHaveAttribute("tabindex", "-1");
    expect(title).not.toHaveFocus();
    expect(document.body).toHaveFocus();
  });

  it("moves to the title of the new page", async () => {
    // Arrange: a page whose data fails, so its failure screen is what is on screen first.
    const user = userEvent.setup();
    open("/body");
    await screen.findByRole("heading", { level: 1, name: "The page could not be loaded." });

    // Act
    await user.click((await sidebar()).getByRole("link", { name: "Settings" }));

    // Assert
    const title = await screen.findByRole("heading", { level: 1, name: "Settings" });
    await waitFor(() => expect(title).toHaveFocus());
    expect(title).toHaveAttribute("tabindex", "-1");
  });

  it("waits for a title that comes with the page's data, on the failure screen too", async () => {
    // Arrange
    const router = open("/settings");
    await screen.findByRole("heading", { level: 1, name: "Settings" });

    // Act: the Body page has no title until its view has answered, here with a failure.
    await act(() => router.navigate({ to: "/body" }));

    // Assert
    const failed = await screen.findByRole("heading", { level: 1, name: "The page could not be loaded." });
    await waitFor(() => expect(failed).toHaveFocus());
    expect(failed).toHaveAttribute("tabindex", "-1");
  });

  it("gives a title that has no tabindex of its own one, so that it can take the focus", async () => {
    // Arrange: Today draws its own titles, here the one of a day that could not be loaded.
    const router = open("/settings");
    await screen.findByRole("heading", { level: 1, name: "Settings" });

    // Act
    await act(() => router.navigate({ to: "/" }));

    // Assert
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).not.toHaveTextContent("Settings"));
    const title = screen.getByRole("heading", { level: 1 });
    await waitFor(() => expect(title).toHaveFocus());
    expect(title).toHaveAttribute("tabindex", "-1");
  });

  it("lands on the action line of the day, which is its title, once the day has its data", async () => {
    // Arrange: the More screen of the phone first, then Today, whose view is held back.
    let answer = (_view: unknown) => {};
    const held = new Promise((resolve) => {
      answer = resolve;
    });
    const router = open("/more", "phone", { views: { home: held } });
    await screen.findByRole("heading", { level: 1, name: "More" });

    // Act: the day is on its way. A change of the screen that brings no title is waited through.
    await act(() => router.navigate({ to: "/" }));
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    await act(async () => {
      screen.getByRole("main").append(document.createElement("i"));
    });
    expect(document.body).toHaveFocus();
    await act(async () => {
      answer(home);
    });

    // Assert
    const title = await screen.findByRole("heading", { level: 1, name: "Train as planned." });
    await waitFor(() => expect(title).toHaveFocus());
  });

  it("does not take the focus from a control the person moved to while the page loaded", async () => {
    // Arrange
    let answer = (_view: unknown) => {};
    const held = new Promise((resolve) => {
      answer = resolve;
    });
    const router = open("/more", "phone", { views: { home: held } });
    await screen.findByRole("heading", { level: 1, name: "More" });
    await act(() => router.navigate({ to: "/" }));

    // Act: the person goes on to the tab bar before the day has its data.
    const tab = within(screen.getByRole("navigation", { name: "Sections" })).getByRole("link", {
      name: "Sleep",
    });
    tab.focus();
    await act(async () => {
      answer(home);
    });

    // Assert
    await screen.findByRole("heading", { level: 1, name: "Train as planned." });
    expect(tab).toHaveFocus();
  });

  it("stays where it is when only the address of the same page changes", async () => {
    // Arrange
    const router = open("/settings");
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    const field = await screen.findByLabelText("Steps a day");
    field.focus();

    // Act
    await act(() => router.navigate({ to: "/settings", search: { person: "me" } }));

    // Assert
    await waitFor(() => expect(router.state.location.search).toEqual({ person: "me" }));
    expect(field).toHaveFocus();
  });

  it("stays on the control that turns the day, so that it can be used again", async () => {
    // Arrange
    const user = userEvent.setup();
    const router = open("/", "website", { views: { home } });
    await screen.findByRole("heading", { level: 1, name: "Train as planned." });
    const before = screen.getByRole("button", { name: "Day before" });

    // Act
    await user.click(before);

    // Assert
    await waitFor(() => expect(router.state.location.search).toEqual({ date: "2026-12-01" }));
    expect(before).toHaveFocus();
  });

  it("draws no focus ring on a title", () => {
    expect(rule(sheet("./styles/base.css"), 'h1[tabindex="-1"]:focus')).toMatch(/outline:\s*none/);
  });
});

describe("a failed sync in the sidebar of the website", () => {
  const finishedAt = Math.floor(Date.now() / 1000) - 600;

  it("marks the sync button and says in its name what failed", async () => {
    // Arrange and act: steps and its totals failed, and sleep: two data types.
    open("/body", "website", {
      lastSync: { finishedAt, errors: { steps: "refused", "steps totals": "refused", sleep: "refused" } },
    });

    // Assert
    const button = await (await sidebar()).findByRole("button", {
      name: "Sync failed: 2 data types. Sync now",
    });
    expect(button).toHaveAttribute("data-failed");
    expect(button).toBeEnabled();
    expect(button.querySelector("[data-mark]")).not.toBeNull();
    expect(button).toHaveAttribute("title", "Synced 10 min ago, 2 failed. Sync now");
    // The text beside it says the same count, in the region that is read out when it changes.
    const text = (await sidebar()).getByText("Synced 10 min ago, 2 failed");
    expect(text.closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
  });

  it("says one data type in the singular", async () => {
    open("/body", "website", { lastSync: { finishedAt, errors: { steps: "refused" } } });
    expect(
      await (await sidebar()).findByRole("button", { name: "Sync failed: 1 data type. Sync now" }),
    ).toBeEnabled();
  });

  it("carries no mark after a sync that read everything", async () => {
    open("/body", "website", { lastSync: { finishedAt, errors: {} } });
    const button = await (await sidebar()).findByRole("button", { name: "Sync now" });
    expect(button).not.toHaveAttribute("data-failed");
    expect(button.querySelector("[data-mark]")).toBeNull();
  });

  it("carries no mark while a new sync runs, or while Google is not connected", async () => {
    // A running sync: the failures of the one before are not said.
    open("/body", "website", { running: true, lastSync: { finishedAt, errors: { steps: "refused" } } });
    const running = await (await sidebar()).findByRole("button", { name: "Sync now" });
    expect(running).not.toHaveAttribute("data-failed");
    cleanup();

    // Not connected: the sidebar says that instead, as a link to Settings.
    open("/body", "website", { connected: false, lastSync: { finishedAt, errors: { steps: "refused" } } });
    await screen.findByRole("link", { name: "Google not connected" });
    expect((await sidebar()).getByRole("button", { name: "Sync now" })).not.toHaveAttribute("data-failed");
  });

  it("keeps the mark and the text at every width", () => {
    // Arrange: the rules of the sidebar, and the ones that hold for some widths only.
    const css = sheet("./components/Shell.module.css");
    const some = [...css.matchAll(/@media ([^{]+?) \{/g)].map(([, on = ""]) => media(css, on)).join("\n");

    // Assert: no width hides anything of the sync, from the eye or from a screen reader.
    expect(some).toMatch(/\.side/);
    expect(some).not.toMatch(/syncMark|syncLink|data-failed|display:\s*none|clip-path|visibility/);
    // The mark is in the colour of what failed.
    expect(rule(css, ".iconBtn[data-failed]")).toMatch(/color:\s*var\(--alert-ink\)/);
    expect(rule(css, ".syncMark")).toMatch(/background:\s*var\(--alert\)/);
  });
});

/** Opens one group of Settings by its name: from the list of the website, or by its row on a phone. */
async function group(user: ReturnType<typeof userEvent.setup>, name: string) {
  const list = screen.queryByRole("navigation", { name: "Settings" });
  if (list) return user.click(within(list).getByRole("button", { name }));
  await user.click(row(name));
}
/** The row of a group on a phone: its name, then its values in a few words. */
const row = (name: string) =>
  within(screen.getByRole("main")).getByRole("button", { name: new RegExp(`^${name}(?![a-z])`) });

describe("Settings: wrong values", () => {
  const put = () =>
    vi.mocked(fetch).mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PUT");
  /** The text of the message a field is tied to. */
  const said = (field: HTMLElement) =>
    document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent ?? null;

  const save = () => screen.getByRole("button", { name: "Save settings" });
  const LOSS = "Enter the loss target as two numbers from 0 to 1, the lower one first.";

  it("marks each wrong field, ties its message to it and moves the focus to the first one", async () => {
    // Arrange: no step goal and no name, each in a group of its own.
    const user = userEvent.setup();
    open("/settings");
    const steps = await screen.findByLabelText("Steps a day");
    await user.clear(steps);
    await group(user, "You");
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    expect(steps).not.toBeVisible();

    // Act
    await user.click(save());

    // Assert: both fields are marked, each with its own message. The first in the form has the
    // focus, and its group is the one on screen.
    expect(steps).toHaveAttribute("aria-invalid", "true");
    expect(said(steps)).toBe("Step goal must be between 1,000 and 40,000.");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(said(name)).toBe("Enter a name.");
    expect(steps).toBeVisible();
    expect(steps).toHaveFocus();
    expect(screen.getByLabelText("Sleep need")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Sleep need")).not.toHaveAttribute("aria-describedby");
    // The save row keeps one line.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "2 values need a change. Step goal must be between 1,000 and 40,000.",
    );
    expect(put()).toBe(false);
  });

  it("takes the mark off a field once its value is right, and saves when none is left", async () => {
    // Arrange
    const user = userEvent.setup();
    open("/settings");
    const steps = await screen.findByLabelText("Steps a day");
    await user.clear(steps);
    await group(user, "You");
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.click(save());

    // Act and assert: one value is put right.
    await user.type(steps, "12000");
    expect(steps).not.toHaveAttribute("aria-invalid");
    expect(steps).not.toHaveAttribute("aria-describedby");
    expect(screen.getByRole("alert")).toHaveTextContent(/^Enter a name\.$/);
    // The other one too: no message is left, and the form says that it is not saved yet.
    await group(user, "You");
    await user.type(name, "Alex");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Changes are not saved yet.")).toBeInTheDocument();
    await user.click(save());
    await waitFor(() => expect(put()).toBe(true));
  });

  it("marks both fields of a pair that is wrong together, with one message", async () => {
    // Arrange: a loss target with the higher number first, and a goal weight that cannot be right.
    const user = userEvent.setup();
    open("/settings");
    await screen.findByLabelText("Steps a day");
    await group(user, "Weight goal");
    const from = screen.getByLabelText("Loss a week, from");
    const to = screen.getByLabelText("Loss a week, up to");
    const goal = screen.getByLabelText("Goal weight");
    const upTo = screen.getByLabelText("Up to, for a range");
    await user.clear(from);
    await user.type(from, "1");
    await user.clear(to);
    await user.type(to, "0.5");
    await user.clear(goal);
    await user.type(goal, "5");

    // Act
    await user.click(save());

    // Assert
    expect(from).toHaveAttribute("aria-invalid", "true");
    expect(to).toHaveAttribute("aria-invalid", "true");
    expect([said(from), said(to)]).toEqual([LOSS, LOSS]);
    expect(screen.getAllByText(LOSS)).toHaveLength(1);
    expect(goal).toHaveAttribute("aria-invalid", "true");
    expect(said(goal)).toBe("A goal weight must be between 30 and 250 kg.");
    // The other goal field holds a weight that can be right.
    expect(upTo).not.toHaveAttribute("aria-invalid");
    expect(goal).toHaveFocus();
    expect(put()).toBe(false);
  });

  it("names every value that can be wrong", async () => {
    // Arrange: every field of the form with a value outside its limits, group by group.
    const user = userEvent.setup();
    open("/settings");
    const field = (label: string) => screen.getByLabelText(label);
    await screen.findByLabelText("Steps a day");
    for (const [name, fields] of [
      [
        "Targets",
        [
          ["Sleep need", "12"],
          ["Steps a day", "50"],
          ["Maximum heart rate, measured", "90"],
        ],
      ],
      [
        "Weight goal",
        [
          ["Up to, for a range", "500"],
          ["Planned intake a day", "30000"],
          ["Loss a week, up to", "9"],
        ],
      ],
      ["You", [["Height", "20"]]],
    ] as const) {
      await group(user, name);
      for (const [label, value] of fields) {
        await user.clear(field(label));
        await user.type(field(label), value);
      }
    }
    // A date of birth is one value: it is set at once. Its owner is 16 years old.
    const birth = `${new Date().getUTCFullYear() - 16}-01-01`;
    fireEvent.change(field("Date of birth"), { target: { value: birth } });

    // Act
    await user.click(save());

    // Assert
    expect(said(field("Sleep need"))).toBe("Sleep need must be between 6 and 10 hours.");
    expect(said(field("Steps a day"))).toBe("Step goal must be between 1,000 and 40,000.");
    expect(said(field("Maximum heart rate, measured"))).toBe(
      "Maximum heart rate must be between 120 and 230 bpm.",
    );
    expect(said(field("Up to, for a range"))).toBe("A goal weight must be between 30 and 250 kg.");
    expect(field("Goal weight")).not.toHaveAttribute("aria-invalid");
    expect(said(field("Planned intake a day"))).toBe(
      "Planned intake must be between 0 and 20,000 kcal, or empty.",
    );
    expect(said(field("Loss a week, up to"))).toBe(LOSS);
    expect(said(field("Date of birth"))).toBe("Dincharya is for adults: its ranges do not hold under 18.");
    expect(said(field("Height"))).toBe("Height must be between 100 and 230 cm.");
    expect(field("Name")).not.toHaveAttribute("aria-invalid");
    expect(field("Sleep need")).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "8 values need a change. Sleep need must be between 6 and 10 hours.",
    );
    expect(put()).toBe(false);
  });

  it("marks a goal weight that is under the healthy range for the height", async () => {
    // Arrange: 18.5 kg/m2 at 170 cm is 53.5 kg.
    const user = userEvent.setup();
    open("/settings");
    await screen.findByLabelText("Steps a day");
    await group(user, "Weight goal");
    const goal = screen.getByLabelText("Goal weight");
    await user.clear(goal);
    await user.type(goal, "53");

    // Act
    await user.click(save());

    // Assert
    expect(goal).toHaveAttribute("aria-invalid", "true");
    expect(said(goal)).toBe("A goal under 53.5 kg is below the healthy range for your height.");
    expect(goal).toHaveFocus();
    expect(put()).toBe(false);
    await user.clear(goal);
    await user.type(goal, "53.5");
    expect(goal).not.toHaveAttribute("aria-invalid");
  });

  it("takes a measured maximum heart rate inside its limits, and none when the field is emptied", async () => {
    // Arrange
    const user = userEvent.setup();
    open("/settings");
    const hr = await screen.findByLabelText("Maximum heart rate, measured");

    // Act and assert: too high is marked; a rate inside the limits is not; an empty field is no rate.
    await user.type(hr, "240");
    await user.click(save());
    expect(hr).toHaveAttribute("aria-invalid", "true");
    expect(said(hr)).toBe("Maximum heart rate must be between 120 and 230 bpm.");
    await user.clear(hr);
    await user.type(hr, "185");
    expect(hr).not.toHaveAttribute("aria-invalid");
    expect(screen.getByText("Changes are not saved yet.")).toBeInTheDocument();
    await user.clear(hr);
    expect(hr).not.toHaveAttribute("aria-invalid");
    // The form is as it was saved: nothing is wrong and nothing waits to be saved.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Changes are not saved yet.")).toBeNull();
    expect(save()).toBeDisabled();
    expect(put()).toBe(false);
  });

  it("opens the group of the first wrong field on the phone and puts the focus in it", async () => {
    // Arrange: the name is emptied in You, then another group is opened.
    const user = userEvent.setup();
    open("/settings", "phone");
    await screen.findByText("Your week");
    await group(user, "You");
    await user.clear(screen.getByLabelText("Name"));
    await group(user, "Your week");
    expect(screen.getByLabelText("Name")).not.toBeVisible();

    // Act
    await user.click(save());

    // Assert
    expect(row("You")).toHaveAttribute("aria-expanded", "true");
    expect(row("Your week")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByLabelText("Name")).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
  });
});

describe("Settings: leaving with changes that are not saved", () => {
  /** Settings with a new step goal typed in and not saved. */
  async function edited(on: "website" | "phone" = "website") {
    const user = userEvent.setup();
    const router = open("/settings", on);
    if (on === "phone") {
      await screen.findByText("Your week");
      await group(user, "Targets");
    }
    const steps = await screen.findByLabelText("Steps a day");
    await user.clear(steps);
    await user.type(steps, "12000");
    return { user, router, steps };
  }
  const ask = (answer: boolean) => {
    const confirm = vi.fn(() => answer);
    vi.stubGlobal("confirm", confirm);
    return confirm;
  };

  it("asks with the browser's own question before a link leaves the page, and stays on No", async () => {
    // Arrange
    const { user, router, steps } = await edited();
    const confirm = ask(false);

    // Act
    await user.click(
      within(screen.getByRole("navigation", { name: "Sections" })).getByRole("link", { name: "Sleep" }),
    );

    // Assert
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith("You have changes that are not saved. Leave without saving?");
    expect(LEAVE_QUESTION).toBe("You have changes that are not saved. Leave without saving?");
    expect(router.state.location.pathname).toBe("/settings");
    expect(steps).toHaveValue(12_000);
  });

  it("leaves on Yes", async () => {
    const { user, router } = await edited();
    const confirm = ask(true);
    await user.click(
      within(screen.getByRole("navigation", { name: "Sections" })).getByRole("link", { name: "Sleep" }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/sleep"));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("asks nothing when nothing was changed, or when a change was taken back", async () => {
    // Arrange: a value is typed and then put back to what is saved.
    const { user, router, steps } = await edited();
    const confirm = ask(false);
    await user.clear(steps);
    await user.type(steps, "10000");

    // Act
    await user.click(
      within(screen.getByRole("navigation", { name: "Sections" })).getByRole("link", { name: "Sleep" }),
    );

    // Assert
    await waitFor(() => expect(router.state.location.pathname).toBe("/sleep"));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks nothing for a link to a part of Settings itself", async () => {
    const { router } = await edited();
    const confirm = ask(false);
    await router.navigate({ to: "/settings", hash: "people" });
    await waitFor(() => expect(router.state.location.hash).toBe("people"));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks once before the sidebar shows another person, and keeps the person on No", async () => {
    // Arrange
    const { user, router, steps } = await edited();
    const confirm = ask(false);

    // Act
    await user.click((await sidebar()).getByRole("button", { name: "Maya" }));

    // Assert
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(getPerson()).toBeNull();
    expect(router.state.location.pathname).toBe("/settings");
    expect(steps).toHaveValue(12_000);

    // Act: asked again, the person says Yes.
    confirm.mockReturnValue(true);
    await user.click((await sidebar()).getByRole("button", { name: "Maya" }));

    // Assert: one more question, not two, for the switch and the way to Today together.
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(getPerson()).toBe("maya");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("asks before the phone's bar shows another person", async () => {
    // Arrange
    const { user, router } = await edited("phone");
    const confirm = ask(false);

    // Act
    await user.click(
      within(screen.getByRole("group", { name: "Who is shown" })).getByRole("button", { name: "Maya" }),
    );

    // Assert: the person and the page are as they were.
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(getPerson()).toBeNull();
    expect(router.state.location.pathname).toBe("/settings");

    // Act and assert: on Yes the app shows the other person's day, with one question.
    confirm.mockReturnValue(true);
    await user.click(
      within(screen.getByRole("group", { name: "Who is shown" })).getByRole("button", { name: "Maya" }),
    );
    expect(getPerson()).toBe("maya");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("asks before the list of people shows another person", async () => {
    // Arrange
    const { user } = await edited();
    const confirm = ask(false);
    await group(user, "People");

    // Act and assert
    await user.click(screen.getByRole("button", { name: "Show Maya" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(getPerson()).toBeNull();
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Show Maya" }));
    expect(getPerson()).toBe("maya");
  });

  it("asks before a new person is added, because the app then shows that person", async () => {
    // Arrange
    const { user } = await edited();
    const confirm = ask(false);
    await group(user, "People");
    await user.click(screen.getByRole("button", { name: "Add a person" }));
    const form = within(screen.getByRole("dialog", { name: "Add a person" }));
    await user.type(form.getByLabelText("Name"), "Maya");
    fireEvent.change(form.getByLabelText("Date of birth"), { target: { value: "1990-01-01" } });
    await user.click(form.getByRole("radio", { name: "Female" }));
    await user.type(form.getByLabelText("Height"), "160");

    // Act
    await user.click(form.getByRole("button", { name: "Add person" }));

    // Assert: nobody was added.
    expect(confirm).toHaveBeenCalledTimes(1);
    const posted = () =>
      vi
        .mocked(fetch)
        .mock.calls.some(
          ([url, init]) =>
            String(url) === "/api/people" && (init as RequestInit | undefined)?.method === "POST",
        );
    expect(posted()).toBe(false);
    expect(getPerson()).toBeNull();
    confirm.mockReturnValue(true);
    await user.click(form.getByRole("button", { name: "Add person" }));
    await waitFor(() => expect(posted()).toBe(true));
    // The app then shows the person the portal named.
    await waitFor(() => expect(getPerson()).toBe("maya"));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("holds no question once the page that had the changes is gone", async () => {
    // Arrange
    const { user, router } = await edited();
    const confirm = ask(true);
    await user.click(
      within(screen.getByRole("navigation", { name: "Sections" })).getByRole("link", { name: "Sleep" }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/sleep"));

    // Act: the next page is left with nothing typed anywhere.
    await user.click(
      within(screen.getByRole("navigation", { name: "Sections" })).getByRole("link", { name: "Body" }),
    );

    // Assert
    await waitFor(() => expect(router.state.location.pathname).toBe("/body"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(mayLeave()).toBe(true);
  });
});

describe("failure screen", () => {
  it("says in plain words what failed and what to do, and keeps the technical text behind Details", () => {
    // Arrange
    const retry = vi.fn();

    // Act
    render(<Failed error={new Error("Request failed (500)")} retry={retry} />);

    // Assert
    const alert = within(screen.getByRole("alert"));
    const title = alert.getByRole("heading", { level: 1, name: "The page could not be loaded." });
    expect(title).toHaveAttribute("tabindex", "-1");
    const details = alert.getByText("Details").closest("details") as HTMLDetailsElement;
    expect(alert.getByText("Details").tagName).toBe("SUMMARY");
    expect(details.open).toBe(false);
    expect(within(details).getByText("Request failed (500)")).toBeInTheDocument();
    // Outside Details the screen holds the sentence and the one button, and no raw text.
    expect(title.parentElement).not.toHaveTextContent(/^.*Request failed.*Try again/);
    fireEvent.click(alert.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("shows Details at a size that can be tapped", () => {
    const css = sheet("./components/Page.module.css");
    expect(rule(css, ".failed summary")).toMatch(/padding-block:\s*var\(--tap-pad\)/);
  });
});

describe("touch sizes for a coarse pointer at any width", () => {
  const COARSE = "(pointer: coarse)";
  const TAP = 44;
  /** The height that the rules of `selector` set, in px, with the tokens of a touch screen. */
  const high = (css: string, selector: string) => {
    const at = /(?:^|[\s;])(?:min-)?height:\s*(?:(\d+)px|var\(--tap\))/.exec(rule(css, selector));
    return at ? Number(at[1] ?? TAP) : null;
  };
  /** The same for a touch screen: a rule for a coarse pointer wins over the one for every pointer. */
  const onTouch = (file: string, selector: string) => {
    const css = sheet(file);
    return high(media(css, COARSE), selector) ?? high(css, selector);
  };

  it("keeps the 44 px tokens for a wide touch screen", () => {
    const tokens = sheet("./styles/tokens.css");
    const narrow = rule(tokens.slice(0, tokens.indexOf("@media")), ":root");
    const wideTouch = media(tokens, "(min-width: 900px) and (pointer: coarse)");
    for (const set of [narrow, wideTouch]) {
      expect(set).toMatch(/--tap:\s*44px/);
      expect(set).toMatch(/--field-h:\s*46px/);
      expect(set).toMatch(/--tap-pad:\s*13px/);
    }
  });

  it.each([
    ["the sidebar", "./components/Shell.module.css", [".navLink", ".iconBtn", ".owner"]],
    ["the switch of two people", "./components/WhoSwitch.module.css", [".who button"]],
    ["the people in the sidebar", "./components/Shell.module.css", [".menu button", ".menu a"]],
    ["the control that turns a day or a week", "./components/Turn.module.css", [".turn button"]],
    ["the phone's bars", "./phone/PhoneShell.module.css", [".iconBtn", ".back", ".who", ".pill", ".tab"]],
    ["the rows in a phone's sheet", "./phone/PhoneShell.module.css", [".list a", ".list button"]],
    ["the head of a sheet", "./phone/Sheet.module.css", [".close"]],
    ["the day", "./day/Day.module.css", [".notice", ".other"]],
    [
      "the buttons that open a method, a table or a form",
      "./components/SheetButton.module.css",
      [
        '.button[data-kind="round"]',
        '.button[data-kind="pill"]',
        '.button[data-kind="main"]',
        '.button[data-kind="proof"]',
      ],
    ],
    ["a study", "./components/Study.module.css", [".paper a"]],
    ["the end of a method", "./components/Method.module.css", [".all"]],
    [
      "Research",
      "./pages/Research.module.css",
      [".grades button", ".view button", ".filter button", ".question button", ".mine"],
    ],
    ["the methods of a chart", "./components/ObsChart.module.css", [".methods summary"]],
    [
      "a field",
      "./components/Field.module.css",
      [".number button", ".text", ".choice label", ".switch", ".save"],
    ],
    [
      "Settings",
      "./settings/Settings.module.css",
      [".nav button", ".quiet", ".danger", ".textDanger", ".add", ".groupRow"],
    ],
  ])("makes every control of %s at least 44 px high", (_name, file, selectors) => {
    for (const selector of selectors) expect(onTouch(file, selector), selector).toBeGreaterThanOrEqual(TAP);
  });

  it("makes a round button as wide as it is high", () => {
    for (const [file, selector] of [
      ["./components/Shell.module.css", ".iconBtn"],
      ["./components/SheetButton.module.css", '.button[data-kind="round"]'],
      ["./phone/PhoneShell.module.css", ".iconBtn"],
      ["./phone/Sheet.module.css", ".close"],
      ["./components/Field.module.css", ".number button"],
    ] as const) {
      const css = sheet(file);
      const own = rule(media(css, COARSE), selector) || rule(css, selector);
      const wide = /[^-]width:\s*(?:(\d+)px|var\(--tap\))/.exec(own);
      expect(Number(wide?.[1] ?? TAP), `${file} ${selector}`).toBeGreaterThanOrEqual(TAP);
      expect(wide, `${file} ${selector}`).not.toBeNull();
    }
  });

  it("gives a day in the strip the width of a finger, except to a fine pointer", () => {
    const css = sheet("./components/DayStrip.module.css");
    const touch = css.slice(0, css.indexOf("@media"));
    expect(rule(touch, ".day")).toMatch(/flex:\s*1 0 var\(--tap\)/);
    // The only other width is for a wide screen with a mouse.
    expect([...css.matchAll(/@media ([^{]+?) \{/g)].map(([, on]) => on)).toEqual([
      "(min-width: 900px) and (pointer: fine)",
    ]);
  });

  it("keeps the controls of a fine pointer smaller on the website", () => {
    const wide = rule(media(sheet("./styles/tokens.css"), "(min-width: 900px)"), ":root");
    expect(wide).toMatch(/--tap:\s*36px/);
    expect(wide).toMatch(/--tap-pad:\s*0px/);
    const side = sheet("./components/Shell.module.css");
    expect(high(side.slice(0, side.indexOf("@media")), ".navLink")).toBe(40);
  });
});
