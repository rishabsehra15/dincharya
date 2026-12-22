import { describe, expect, it } from "vitest";
import type { ObsRow } from "./shared.ts";
import { limitTone, nightSignal, paceSignal, sleepSignal, stepsSignal } from "./signals.ts";

const DATE = "2026-11-30";
type Point = ObsRow["points"][number];

function row(point: Partial<Point>, over: Partial<ObsRow> = {}): ObsRow {
  return {
    key: "shr",
    label: "Sleeping heart rate",
    unit: "bpm",
    digits: 0,
    method: "sleepingHr",
    value: null,
    band: null,
    forming: 0,
    concern: 1,
    points: [{ date: DATE, v: 57, line: null, band: [54, 60], out: null, ...point }],
    ...over,
  };
}

describe("a night signal", () => {
  it("is inside, above or below the range the chart row holds for that night", () => {
    expect(nightSignal(row({}), DATE)).toEqual({
      state: "in",
      tone: "ink",
      value: "57 bpm",
      text: "In your range",
      line: "57 bpm, in your range",
    });
    expect(nightSignal(row({ v: 63, out: "high" }), DATE)).toMatchObject({
      state: "out",
      tone: "out",
      text: "Above your range",
      line: "63 bpm, above your range",
    });
    expect(nightSignal(row({ v: 31, out: "low" }), DATE)).toMatchObject({
      state: "out",
      text: "Below your range",
    });
  });

  it("names the range as the person's own on a page of several people", () => {
    expect(nightSignal(row({ v: 63, out: "high" }), DATE, "own").text).toBe("Above own range");
    expect(nightSignal(row({}), DATE, "own").line).toBe("57 bpm, in own range");
  });

  it("says how many nights a range still needs, and judges nothing until then", () => {
    const forming = nightSignal(
      row({ band: null }, { forming: 9, wait: "Range: 5 of 14 nights so far" }),
      DATE,
    );
    expect(forming).toMatchObject({ state: "forming", tone: "mute", text: "Range: 5 of 14 nights so far" });
    expect(
      nightSignal(row({ band: null }, { forming: 1, wait: "Range: 6 of 7 nights so far" }), DATE).text,
    ).toBe("Range: 6 of 7 nights so far");
    // A night without a range in a row that holds no count.
    expect(nightSignal(row({ band: null }), DATE).text).toBe("Range still forming");
  });

  it("shows the 7-night mean, named, when the night left no reading of its own", () => {
    const mean = nightSignal(row({ v: null, line: 42.4, band: [39, 45] }, { unit: "ms" }), DATE);
    expect(mean).toMatchObject({ state: "in", value: "42 ms (7-night)" });
  });

  it("has nothing to judge without a row, a night or a reading", () => {
    const none = { state: "none", tone: "mute", value: null, text: "No night recorded" };
    expect(nightSignal(undefined, DATE)).toMatchObject(none);
    expect(nightSignal(row({}), "2026-12-01")).toMatchObject(none);
    expect(nightSignal(row({ v: null }), DATE)).toEqual({ ...none, line: "No night recorded" });
  });
});

describe("time asleep", () => {
  it("is orange when short, plain ink under the need, and green only when the need is met", () => {
    expect(sleepSignal(362, 8)).toEqual({
      state: "out",
      tone: "out",
      value: "6 h 02",
      text: "1 h 58 under need",
      line: "6 h 02, 1 h 58 under need",
    });
    // The words go on from the number without repeating it, so the line joins the two.
    expect(sleepSignal(450, 8)).toEqual({
      state: "in",
      tone: "ink",
      value: "7 h 30",
      text: "of 8 h",
      line: "7 h 30 of 8 h",
    });
    expect(sleepSignal(485, 8)).toMatchObject({ state: "in", tone: "good", text: "Need met" });
    expect(sleepSignal(485, 8).line).toBe("8 h 05, need met");
    // The short-night line is 85% of the need: 6 h 48 of 8 h is not short, a minute less is.
    expect(sleepSignal(408, 8).state).toBe("in");
    expect(sleepSignal(407, 8).state).toBe("out");
    // Under an hour the gap is given in minutes.
    expect(sleepSignal(200, 4).text).toBe("40 min under need");
    // A night that rounds to the need has met it.
    expect(sleepSignal(479.6, 8).text).toBe("Need met");
    expect(sleepSignal(null, 8)).toMatchObject({ state: "none", tone: "mute", text: "No night recorded" });
  });
});

describe("steps", () => {
  it("is not behind a goal while the day runs, and outside it once the day is over", () => {
    expect(stepsSignal(443, 10_000, true)).toEqual({
      state: "in",
      tone: "ink",
      value: "443",
      text: "9,557 to goal",
      line: "443, 9,557 to goal",
    });
    expect(stepsSignal(9057, 10_000, false)).toMatchObject({
      state: "out",
      tone: "out",
      text: "943 under goal",
    });
    expect(stepsSignal(10_000, 10_000, true)).toMatchObject({
      state: "in",
      tone: "good",
      text: "Goal reached",
    });
    expect(stepsSignal(null, 10_000, true)).toMatchObject({
      state: "none",
      value: null,
      text: "No steps yet",
    });
  });
});

describe("the weight pace", () => {
  const pace = (where: "gaining" | "slow" | "on target" | "too fast", sure: boolean) => ({
    where,
    sure,
    lossPct: [0, 1] as [number, number],
  });

  it("judges only a pace whose whole interval agrees", () => {
    expect(paceSignal(pace("on target", true), 20)).toMatchObject({
      state: "in",
      tone: "good",
      text: "On target",
    });
    expect(paceSignal(pace("too fast", true), 20)).toMatchObject({ state: "out", tone: "out" });
    expect(paceSignal(pace("gaining", true), 20)).toMatchObject({ state: "out", text: "Gaining" });
    expect(paceSignal(pace("slow", true), 20)).toMatchObject({ state: "in", tone: "ink" });
    expect(paceSignal(pace("too fast", false), 20)).toMatchObject({
      state: "forming",
      tone: "mute",
      text: "Likely faster than target",
    });
  });

  it("says how many weigh-ins a pace still needs", () => {
    expect(paceSignal(null, 6)).toMatchObject({
      state: "forming",
      tone: "mute",
      text: "6 of 14 weigh-ins so far",
    });
    expect(paceSignal(null, 13).text).toBe("13 of 14 weigh-ins so far");
  });
});

describe("a number with a limit on one side", () => {
  it("is orange past the limit and plain ink inside it", () => {
    expect(limitTone(true)).toBe("out");
    expect(limitTone(false)).toBe("ink");
  });
});
