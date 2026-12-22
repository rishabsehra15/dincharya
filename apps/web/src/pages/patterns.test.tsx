import type { Finding } from "@dincharya/engine";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { patternsView, question } from "./fixtures.ts";
import { cards, open, type Part, panel, reset, SURFACES } from "./testing.ts";

afterEach(reset);

const held = question("a scheduled day off", {
  outcome: "steps that day",
  status: "held",
  effect: "+3,408 steps (821 to 5,995)",
  interval: { diff: 3408, lo: 821, hi: 5995, span: 6000 },
  sure: "Held up",
  tone: "better",
});
const uncorrected = question("a run", {
  effect: "+49 min (5 min to 1 h 34)",
  interval: { diff: 0.82, lo: 0.08, hi: 1.57, span: 2 },
  sure: "Not after correcting for 3 questions",
});
const unclear = question("a strength session");
const waiting = question("a nap", {
  status: "waiting",
  effect: null,
  interval: null,
  sure: "2 of 8 days with it so far",
  nYes: 2,
  nNo: 40,
});
const finding: Finding = {
  exposure: "free-day",
  outcome: "steps-same",
  short: "On scheduled days off, steps that day were 3,408 higher on average.",
  sentence: "",
  means: ["11,008", "7,600"],
  effect: { diff: 3408, lo: 821, hi: 5995, p: 0.002, nA: 28, nB: 68, meanA: 11_008, meanB: 7600 },
  q: 0.01,
  size: 1,
  goodOrBad: "better",
};
const withHeld = patternsView([held, uncorrected, unclear], {
  findings: [finding],
  summary: "3 tested, 1 held up.",
});

/** The row of the question about days with this. */
const rowOf = (list: Part, exposure: string) => {
  const el = list.getByText(`on days with ${exposure}`).closest("li") as HTMLElement;
  return { el, ...within(el) };
};

describe("Patterns: what held up", () => {
  it.each(SURFACES)(
    "opens on the %s with the result that held, its two means and its interval",
    async (on) => {
      // Arrange and act
      open("/patterns", { patterns: withHeld }, { on });

      // Assert: the sentence, then the mean of the days with it and of the others, with their counts.
      const list = await screen.findByRole("list", { name: "What held up" });
      const card = within(list);
      expect(card.getByText(finding.short)).toBeInTheDocument();
      expect(card.getAllByRole("term").map((t) => t.textContent)).toEqual([
        "On these days 28 days",
        "Other days 68 days",
      ]);
      expect(card.getByText("11,008")).toBeInTheDocument();
      expect(card.getByText("7,600")).toBeInTheDocument();
      expect(card.getByText("+3,408 steps (821 to 5,995)")).toBeInTheDocument();
      expect(screen.getByText("1 of 3 tested patterns held up over 96 days.")).toBeInTheDocument();
      expect(screen.getByText(/does not show that one causes the other/)).toBeInTheDocument();
    },
  );

  it("gives a time of day no pair of bars", async () => {
    const view = patternsView([held], { findings: [{ ...finding, means: null }] });
    open("/patterns", { patterns: view });
    const card = within(await screen.findByRole("list", { name: "What held up" }));
    expect(card.getByText(finding.short)).toBeInTheDocument();
    expect(card.queryByRole("term")).toBeNull();
  });

  it("folds the questions that did not hold up behind one control, and leaves the result in view", async () => {
    // Arrange
    open("/patterns", { patterns: withHeld });
    const tested = await panel("Questions tested");
    expect(tested.getByText("3 questions")).toBeInTheDocument();
    expect(tested.queryByText("on days with a run")).toBeNull();

    // Act
    const show = tested.getByRole("button", { name: "Show the 2 that did not hold up" });
    expect(show).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(show);

    // Assert: only the others are listed; the same control hides them again.
    expect(tested.getAllByRole("listitem")).toHaveLength(2);
    expect(tested.queryByText("on days with a scheduled day off")).toBeNull();
    expect(screen.getByText(finding.short)).toBeInTheDocument();
    fireEvent.click(tested.getByRole("button", { name: "Hide the 2 that did not hold up" }));
    expect(tested.queryByText("on days with a run")).toBeNull();
  });
});

describe("Patterns: how sure each question is", () => {
  it("lists the tested questions at once when none held up, and says so once", async () => {
    // Arrange and act
    open("/patterns", { patterns: patternsView([uncorrected, unclear]) });
    const tested = await panel("Questions tested");

    // Assert
    expect(screen.getByText("0 of 2 tested patterns held up over 96 days.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "What held up" })).toBeNull();
    expect(screen.queryByText(/causes the other/)).toBeNull();
    expect(tested.getAllByRole("listitem")).toHaveLength(2);
    expect(tested.queryByRole("button", { name: /did not hold up/ })).toBeNull();
    expect(screen.getAllByText(/held up/)).toHaveLength(1);
  });

  it("gives each tested question its difference, its interval, its days and its own line", async () => {
    // Arrange and act
    open("/patterns", { patterns: patternsView([uncorrected, unclear]) });
    const tested = await panel("Questions tested");

    // Assert
    const run = rowOf(tested, "a run");
    expect(run.getByText("Sleep that night")).toBeInTheDocument();
    expect(run.getByText("+49 min (5 min to 1 h 34)")).toBeInTheDocument();
    expect(run.getByText("Not after correcting for 3 questions")).not.toHaveAttribute("data-tone");
    expect(run.getByText("20 days with, 40 without")).toBeInTheDocument();
    const gym = rowOf(tested, "a strength session");
    expect(gym.getByText("+16 min (-24 min to 56 min)")).toBeInTheDocument();
    expect(gym.getByText("No clear difference")).toBeInTheDocument();
    // No q value is on the page.
    expect(screen.queryByText(/\bq\b/)).toBeNull();
  });

  it("draws each interval as a whisker on a zero line, on the scale the view gives", async () => {
    // Arrange and act
    open("/patterns", { patterns: patternsView([uncorrected, unclear]) });
    const tested = await panel("Questions tested");
    const picture = (exposure: string) => {
      const mark = rowOf(tested, exposure).el.querySelector("[class*='whisker']") as HTMLElement;
      const part = (name: string) => mark.querySelector(`[data-part='${name}']`) as HTMLElement;
      return { mark, zero: part("zero"), line: part("line"), dot: part("dot") };
    };
    const run = picture("a run");
    const gym = picture("a strength session");

    // Assert: zero is the middle; 46% of the track is the scale to each side (2 h here).
    expect(run.mark).toHaveAttribute("aria-hidden", "true");
    expect(run.zero.style.left).toBe("50%");
    expect(run.dot.style.left).toBe(`${50 + (0.82 / 2) * 46}%`);
    expect(run.line.style.left).toBe(`${50 + (0.08 / 2) * 46}%`);
    expect(run.line.style.width).toBe(`${((1.57 - 0.08) / 2) * 46}%`);
    // An interval that includes zero crosses the line: it starts to the left of the middle.
    expect(Number.parseFloat(gym.line.style.left)).toBeLessThan(50);
    expect(Number.parseFloat(gym.line.style.left) + Number.parseFloat(gym.line.style.width)).toBeGreaterThan(
      50,
    );
  });
});

describe("Patterns: the questions that wait", () => {
  it("counts the days of the rarer side against what a question needs, and draws no interval", async () => {
    // Arrange and act: 2 days with a nap and 40 without; each side needs 8.
    open("/patterns", { patterns: patternsView([unclear, waiting]) });
    const waits = await panel("Waiting for more days");

    // Assert
    const nap = rowOf(waits, "a nap");
    expect(nap.getByText("2 of 8 days so far")).toBeInTheDocument();
    expect(nap.el.querySelector("[class*='whisker']")).toBeNull();
    expect((await panel("Questions tested")).queryByText("on days with a nap")).toBeNull();
    expect(
      screen.getByText("0 of 1 tested patterns held up over 96 days. 1 more question needs more days."),
    ).toBeInTheDocument();
  });

  it("says what the page will answer while no question has enough days", async () => {
    open("/patterns", { patterns: { ...patternsView([waiting]), days: 0 } });
    expect(
      await screen.findByText(
        "Which of your habits go with better or worse nights. 1 question to answer, once there are enough days.",
      ),
    ).toBeInTheDocument();
  });

  it("has no card for them when no question waits", async () => {
    open("/patterns", { patterns: patternsView([unclear]) });
    await panel("Questions tested");
    expect(cards()).toEqual(["Questions tested"]);
  });

  it("says so in the view's words when no question has enough days yet", async () => {
    // Arrange and act: the first days of a new person.
    const view = patternsView([waiting], { days: 1, summary: "No question has enough days yet." });
    open("/patterns", { patterns: view });
    const tested = await panel("Questions tested");

    // Assert
    expect(tested.getByText("No question has enough days yet.")).toBeInTheDocument();
    expect(tested.queryByRole("listitem")).toBeNull();
    expect(await panel("Waiting for more days")).toBeDefined();
  });
});
