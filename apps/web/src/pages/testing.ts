/**
 * What the tests of the pages and of Settings share: the app on a portal that answers each view by
 * its name, on a wide or a narrow screen, and the ways to find a part of a page.
 */

import { METHODS } from "@dincharya/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { type BoundFunctions, fireEvent, type queries, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { vi } from "vitest";
import type { People, Status } from "../api.ts";
import { forgetSignedIn } from "../person.ts";
import { routeTree } from "../router.tsx";
import { session } from "../session.ts";

/** The day the portal calls today: a Wednesday. */
export const DATE = "2026-12-02";

export type Surface = "website" | "phone";
export const SURFACES: Surface[] = ["website", "phone"];

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** One request of the app. */
export interface Asked {
  path: string;
  method: string;
  body: unknown;
  /** The person the request is for; null is the portal's default person. */
  person: string | null;
}

export interface Setup {
  on?: Surface;
  /** What `/api/people` says over two people, Alex on screen and Maya. */
  people?: Partial<People>;
  login?: Partial<Status["login"]>;
  sync?: Partial<Status["sync"]>;
  lastSync?: Status["lastSync"];
  /** How the portal answers a path or "METHOD path", before the views are looked at. */
  answers?: Record<string, (body: unknown) => Response | Promise<Response>>;
}

/** A narrow screen with motion reduced, so that a sheet closes at once. */
function narrow() {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  }));
}

/** A screen on which every measured element is `width` px wide. */
export function measuredAt(width: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as never);
      }
      unobserve() {}
      disconnect() {}
    },
  );
}

/** The app at `path`, on a portal that answers each of `views` by its name. */
export function open(path: string, views: Record<string, unknown> = {}, setup: Setup = {}) {
  if (setup.on === "phone") narrow();
  vi.stubGlobal("scrollTo", () => {});
  const asked: Asked[] = [];
  const all: Record<string, unknown> = {
    methods: METHODS,
    days: { days: [] },
    people: {
      people: [
        { id: "me", name: "Alex", connected: true, tone: "p1" },
        { id: "maya", name: "Maya", connected: true, tone: "p2" },
      ],
      defaultId: "me",
      ...setup.people,
    },
    status: {
      person: "me",
      profile: { name: "Alex", timeZone: "Europe/London", offset: 0, today: DATE },
      login: { connected: true, daysLeft: null, refreshExpiresAt: null, sameAccountAs: null, ...setup.login },
      sync: { running: false, startedAt: null, finishedAt: null, current: null, errors: {}, ...setup.sync },
      lastSync: setup.lastSync ?? null,
      version: 1,
    },
    ...views,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(String(init.body)) : null;
      const person = new Headers(init.headers).get("X-Dincharya-Person");
      asked.push({ path: url, method, body, person });
      const answer = setup.answers?.[`${method} ${url}`] ?? setup.answers?.[url];
      if (answer) return answer(body);
      const name = /^\/api\/([a-z]+)/.exec(url)?.[1] ?? "";
      return method === "GET" && name in all ? json(all[name]) : json({ error: "not in this test" }, 500);
    }),
  );
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { unmount } = render(
    createElement(
      QueryClientProvider,
      { client },
      createElement(RouterProvider, { router: router as never } as never),
    ),
  );
  return {
    router,
    client,
    unmount,
    asked,
    /** The writes that went out, in order. */
    sent: () => asked.filter((a) => a.method !== "GET"),
  };
}

/** Forgets the person, the login and the stubs of a test. */
export function reset() {
  session.setUnsaved(false);
  forgetSignedIn();
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

/** The parts of a page, found inside `root`. */
export type Part = BoundFunctions<typeof queries>;

/** The card with this name, once the page has it. The small word beside a name is not a part of it. */
export async function panel(name: string): Promise<Part> {
  const head = await screen.findByText(name, { selector: "h2" });
  return within(head.closest("section, figure") as HTMLElement);
}

/** The names of the page's cards, in order. */
export const cards = () =>
  screen.getAllByRole("heading", { level: 2 }).map((h) => h.firstChild?.textContent ?? "");

/** The cell of a list of facts with this label. */
export function fact(label: string, from: Pick<Part, "getAllByText"> = screen): Part {
  const term = from.getAllByText(label).find((el) => el.tagName === "DT");
  return within(term?.parentElement as HTMLElement);
}

/** Opens the sheet behind the button with this name, and gives what is in it. */
export function sheet(name: string | RegExp, from: Pick<Part, "getByRole"> = screen): Part {
  fireEvent.click(from.getByRole("button", { name }));
  return within(screen.getByRole("dialog"));
}

/** Closes the sheet that is open. */
export const closeSheet = () =>
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));

/** The rows of a table as the texts of their cells, the head first. */
export const cells = (part: Part) =>
  part
    .getAllByRole("row")
    .map((r) => [...r.querySelectorAll("th, td")].map((c) => c.textContent?.trim() ?? ""));

/** True when `first` comes before `then` on the page. */
export const isBefore = (first: Element, then: Element) =>
  Boolean(first.compareDocumentPosition(then) & Node.DOCUMENT_POSITION_FOLLOWING);

/** The rows of the phone's Settings, in order: each says whether its group is open. */
export const rows = () =>
  within(screen.getByRole("main"))
    .getAllByRole("button")
    .filter((b) => b.hasAttribute("aria-expanded") && b.hasAttribute("aria-controls"));

const rowName = (b: HTMLElement) => b.querySelector("[class*='groupTitle']")?.textContent ?? "";
export const rowNames = () => rows().map(rowName);

/** The row of the phone's Settings with this name. */
export const row = (name: string) => rows().find((b) => rowName(b) === name) as HTMLElement;

/** The button of the website's list of settings with this name. */
export const listed = (name: string | RegExp) =>
  within(screen.getByRole("navigation", { name: "Settings" })).getByRole("button", { name });

/** Opens a group of Settings in the way of this surface. */
export const show = (name: string, on: Surface = "website") =>
  fireEvent.click(on === "phone" ? row(name) : listed(name));
