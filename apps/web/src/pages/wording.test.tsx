/**
 * One state, one wording, on every surface. A page does not speak of today on a past day, names the
 * Google connection in the same words everywhere, and calls the thing on the wrist a tracker.
 */

import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GOOGLE_NOT_CONNECTED, googleNotice, noScore } from "../format.ts";
import {
  bodyView,
  heartView,
  homeView,
  moveView,
  patternsView,
  profile,
  recordView,
  sleepView,
  togetherView,
  trace,
  trainingView,
  weekView,
} from "./fixtures.ts";
import { open, reset, SURFACES } from "./testing.ts";

afterEach(reset);

const noScores = { score: null, verdict: null, provisional: null };
const waiting = (over: Parameters<typeof homeView>[0] = {}) =>
  homeView({ score: { ...homeView().score, value: null, provisional: null }, ...over });
const together = togetherView({
  people: togetherView().people.map((p) => ({ ...p, today: { ...p.today, ...noScores } })),
});

describe("the words the pages share", () => {
  it("has one short form for the Google connection, and two words for a score that is not there", () => {
    expect(GOOGLE_NOT_CONNECTED).toBe("Google not connected");
    expect(noScore(true)).toBe("Not yet");
    expect(noScore(false)).toBe("No score");
  });

  it("says nothing of a Google login until two days before its end, and nothing of one that does not end", () => {
    const now = 1_000_000;
    const says = (connected: boolean, hours: number | null) =>
      googleNotice({ connected, endsAt: hours === null ? null : now + hours * 3600 }, now);
    expect(says(true, null)).toBeNull();
    expect(says(true, 49)).toBeNull();
    expect(says(true, 48)).toBe("Google login ends in 2 days");
    expect(says(true, 30)).toBe("Google login ends in 1 day");
    expect(says(true, 23)).toBe("Google login ends in 23 h");
    expect(says(true, 0.5)).toBe("Google login ends within the hour");
    expect(says(false, 100)).toBe("Google not connected");
  });
});

describe.each(SURFACES)("the first screen on the %s", (on) => {
  it("says 'Not yet' for a score that is still to come, for the other person too", async () => {
    // Arrange and act
    open("/", { home: waiting(), together, trace }, { on });

    // Assert
    expect(await screen.findByRole("img", { name: "Headroom: not yet" })).toBeInTheDocument();
    const maya = await screen.findByRole("link", { name: /^Maya/ });
    expect(maya).toHaveAttribute("href", "/together");
    expect(within(maya).getByText("Not yet")).toBeInTheDocument();
  });

  it("says 'No score' for a day that is over, and does not speak of today there", async () => {
    // Arrange: yesterday, with no night and no score.
    const past = waiting({
      date: "2026-12-01",
      isToday: false,
      score: {
        ...waiting().score,
        action: "Planned gym session.",
        why: "No night was recorded for this day.",
        parts: [],
      },
    });

    // Act
    open(
      "/?date=2026-12-01",
      {
        home: past,
        together: { ...together, isToday: false },
        trace: { ...trace, isToday: false, wait: null },
      },
      { on },
    );

    // Assert
    expect(await screen.findByRole("img", { name: "Headroom: no score" })).toBeInTheDocument();
    const maya = await screen.findByRole("link", { name: /^Maya/ });
    expect(within(maya).getByText("No score")).toBeInTheDocument();
    expect(await screen.findByText("The day", { selector: "h2" })).toBeInTheDocument();
    expect(screen.getByRole("main")).not.toHaveTextContent(/\byet\b|tonight|last night|so far/i);
  });

  it("names the time the day is counted to when the readings are behind the clock", async () => {
    const budget = { asleep: 450, workout: 0, brisk: 2, light: 13, still: 61, unknown: 27 };
    const first = open("/", { home: homeView({ day: { budget, upTo: 553, to: "09:13" } }), trace }, { on });
    expect(await screen.findByText("Day to 09:13", { selector: "h2" })).toBeInTheDocument();
    first.unmount();
    open("/", { home: homeView({ day: { budget, upTo: 553, to: null } }), trace }, { on });
    expect(await screen.findByText("Day so far", { selector: "h2" })).toBeInTheDocument();
  });
});

describe("a Google account that is not connected", () => {
  const people = [
    { id: "me", name: "Alex", connected: false, tone: "p1" },
    { id: "maya", name: "Maya", connected: true, tone: "p2" },
  ];
  const off = { people: { people }, login: { connected: false } };

  it.each(SURFACES)(
    "has the same words on the first screen on the %s, as the way to Settings",
    async (on) => {
      open("/", { home: homeView(), trace }, { on, ...off });
      await screen.findByRole("heading", { level: 1, name: "Planned rest day." });
      const notice = await within(screen.getByRole("main")).findByRole("link", {
        name: /^Google not connected/,
      });
      expect(notice).toHaveAttribute("href", "/settings");
      expect(screen.queryByText("Google is not connected")).toBeNull();
    },
  );

  it("has them beside the way to connect on More", async () => {
    open("/more", {}, { on: "phone", ...off });
    const link = await screen.findByRole("link", { name: /Connect Google/ });
    expect(within(link).getByText("Google not connected")).toBeInTheDocument();
  });

  it("has them in the list of people in Settings", async () => {
    open("/settings#people", { profile: profile() }, off);
    const row = (await screen.findByText("Alex", { selector: "li b" })).closest("li") as HTMLElement;
    expect(within(row).getByText("Google not connected")).toBeInTheDocument();
  });
});

describe("the thing on the wrist", () => {
  const views = {
    home: homeView(),
    trace,
    sleep: sleepView(),
    heart: heartView({
      thresholds: [{ label: "Moderate", share: 0.4, portal: 110, tracker: 113, gap: 3 }],
    }),
    training: trainingView(),
    body: bodyView(),
    move: moveView(),
    patterns: patternsView(),
    record: recordView(),
    week: weekView(),
    together: togetherView(),
    profile: profile(),
  };

  it.each([
    "/",
    "/week",
    "/sleep",
    "/heart",
    "/training",
    "/body",
    "/move",
    "/patterns",
    "/record",
    "/together",
    "/settings",
  ])("is a tracker on %s, never a device, and a rate is never a pace", async (path) => {
    // Arrange and act
    open(path, views);
    await screen.findAllByRole("heading", { level: 2 });
    const main = screen.getByRole("main");

    // Assert: what is seen, and what is read out in its place.
    const names = [...main.querySelectorAll("[aria-label]")].map((x) => x.getAttribute("aria-label"));
    expect([main.textContent, ...names].join(" ")).not.toMatch(/\b(devices?|portal|pace|night of)\b/i);
  });
});
