import { describe, expect, it } from "vitest";
import { analyse } from "../analysis.ts";
import { fixture } from "../fixture.ts";
import { type Exposure, findPatterns, type Outcome, PATTERN_MIN_DAYS } from "../patterns.ts";
import { method } from "../science.ts";
import { addDays } from "../time.ts";
import { patternsView } from "./patterns.ts";
import { trainingView } from "./training.ts";

const D0 = "2026-09-01";
const dates = Array.from({ length: 60 }, (_, i) => addDays(D0, i));
/** Every third day has the exposure: 20 days with it, 40 without. */
const exposure: Exposure = {
  key: "late",
  label: "a late workout",
  days: new Map(dates.map((d, i) => [d, i % 3 === 0])),
};
/** Noise between -0.5 and 0.5; `seed` gives each outcome a pattern of its own. */
const noise = (i: number, seed: number) => ((i * seed) % 11) / 10 - 0.5;
/** An outcome near 50 that is `delta` higher on the days with the exposure. */
const outcome = (key: string, delta: number, seed: number, over: Partial<Outcome> = {}): Outcome => ({
  key,
  label: key,
  unit: "bpm",
  lag: 0,
  digits: 2,
  better: 0,
  values: new Map(dates.map((d, i) => [d, 50 + (i % 3 === 0 ? delta : 0) + noise(i, seed)])),
  ...over,
});
const ask = (outcomes: Outcome[]) =>
  findPatterns(
    [exposure],
    outcomes,
    outcomes.map((o) => ["late", o.key] as [string, string]),
  );
const row = (r: ReturnType<typeof findPatterns>, key: string) => {
  const found = r.results.find((x) => x.outcome === key);
  if (!found) throw new Error(`no result for ${key}`);
  return found;
};
/** Five questions with nothing in them, so that six are corrected for. */
const nothing = [41, 43, 47, 53, 61].map((seed, i) => outcome(`nothing-${i}`, 0, seed));

describe("patterns: how sure each tested question is", () => {
  it("says 'Held up' for a result that passes the correction for many questions", () => {
    // Arrange and act: a difference of 3 on noise of half a unit.
    const r = ask([outcome("strong", 3, 37), ...nothing]);
    const strong = row(r, "strong");

    // Assert
    expect(strong.status).toBe("held");
    expect(strong.sure).toBe("Held up");
    expect(strong.effect).toBe("+2.95 bpm (2.78 to 3.12)");
  });

  it("names the correction when the interval excludes zero but the result does not pass it", () => {
    // Arrange: a difference with p near 0.02, asked together with five questions that show nothing.
    const r = ask([outcome("weak", 0.26, 37), ...nothing]);
    const weak = row(r, "weak");

    // Assert: the interval is above zero, the result is not a finding, and the line says why.
    expect(r.tested).toBe(6);
    expect(r.findings).toEqual([]);
    expect(weak.status).toBe("none");
    expect(weak.effect).toBe("+0.21 bpm (0.04 to 0.38)");
    expect(weak.interval?.lo).toBeGreaterThan(0);
    expect(weak.sure).toBe("Not after correcting for 6 questions");
  });

  it("says 'No clear difference' when the interval includes zero", () => {
    const r = ask([outcome("weak", 0.26, 37), ...nothing]);
    for (const key of nothing.map((o) => o.key)) {
      const flat = row(r, key);
      expect(flat.interval?.lo).toBeLessThan(0);
      expect(flat.interval?.hi).toBeGreaterThan(0);
      expect(flat.sure).toBe("No clear difference");
    }
  });

  it("judges the interval as the page prints it, so the line never contradicts the numbers", () => {
    // Arrange: the same weak difference printed with one decimal, where its lower end reads 0.0.
    const r = ask([outcome("weak", 0.26, 37, { digits: 1 }), ...nothing]);
    const weak = row(r, "weak");

    // Assert
    expect(weak.effect).toBe("+0.2 bpm (0.0 to 0.4)");
    expect(weak.sure).toBe("No clear difference");
  });

  it("says what a question with too few days waits for, from the engine's own number", () => {
    // Arrange: three days with the exposure.
    const rare: Exposure = {
      key: "rare",
      label: "a rare thing",
      days: new Map(dates.map((d, i) => [d, i < 3])),
    };

    // Act
    const r = findPatterns([rare], [outcome("x", 0, 37)], [["rare", "x"]]);

    // Assert
    expect(PATTERN_MIN_DAYS).toBe(8);
    expect(r.results).toEqual([
      {
        exposure: "a rare thing",
        outcome: "x",
        status: "waiting",
        effect: null,
        interval: null,
        sure: "Needs 8 days each way",
        tone: null,
        nYes: 3,
        nNo: 57,
      },
    ]);
  });

  it("gives no q value to the page", () => {
    const r = ask([outcome("strong", 3, 37), ...nothing]);
    for (const x of r.results) expect(Object.keys(x)).not.toContain("q");
  });
});

describe("patterns: the difference and its interval as numbers for the picture", () => {
  it("gives each tested row its difference and interval, on one scale for each unit", () => {
    // Arrange: two questions in bpm and two in steps.
    const steps = { unit: "steps", digits: 0 };
    const r = ask([
      outcome("strong", 3, 37),
      outcome("flat", 0, 43),
      outcome("more-steps", 3000, 37, {
        ...steps,
        values: new Map(dates.map((d, i) => [d, 8000 + (i % 3 === 0 ? 3000 : 0) + noise(i, 37) * 400])),
      }),
      outcome("same-steps", 0, 43, {
        ...steps,
        values: new Map(dates.map((d, i) => [d, 8000 + noise(i, 43) * 400])),
      }),
    ]);
    const span = (key: string) => row(r, key).interval?.span as number;
    const ends = (key: string) => {
      const i = row(r, key).interval;
      return Math.max(Math.abs(i?.lo as number), Math.abs(i?.hi as number));
    };

    // Assert: the scale of a unit is its widest interval end, and the two units do not share one.
    expect(span("strong")).toBe(span("flat"));
    expect(span("strong")).toBeCloseTo(Math.max(ends("strong"), ends("flat")), 10);
    expect(span("more-steps")).toBe(span("same-steps"));
    expect(span("more-steps")).toBeCloseTo(Math.max(ends("more-steps"), ends("same-steps")), 10);
    expect(span("more-steps")).toBeGreaterThan(1000);
    expect(span("strong")).toBeLessThan(10);
    const strong = row(r, "strong").interval;
    expect(strong?.diff).toBeCloseTo(2.95, 2);
    expect(strong?.lo).toBeLessThan(strong?.diff as number);
    expect(strong?.hi).toBeGreaterThan(strong?.diff as number);
  });
});

describe("patterns: an effect in hours is hours and minutes", () => {
  const hours = (key: string, delta: number, seed: number): Outcome =>
    outcome(key, delta, seed, {
      label: "sleep that night",
      unit: "h",
      digits: 1,
      words: ["longer", "shorter"],
      values: new Map(dates.map((d, i) => [d, 7 + (i % 3 === 0 ? delta : 0) + noise(i, seed)])),
    });

  it("writes the difference and its interval with minutes, never as decimal hours", () => {
    // Arrange and act: sleep 0.75 h longer, and 1.45 h longer.
    const less = ask([hours("sleep", 0.8, 37)]);
    const more = ask([hours("sleep", 1.5, 37)]);

    // Assert
    expect(less.results[0]?.effect).toBe("+45 min (35 min to 55 min)");
    expect(more.results[0]?.effect).toBe("+1 h 27 (1 h 17 to 1 h 37)");
    expect(less.findings[0]?.short).toBe(
      "On days with a late workout, sleep that night was 45 min longer on average.",
    );
    expect(less.findings[0]?.sentence).toContain("95% interval of the difference 35 min to 55 min;");
  });

  it("gives a negative end of the interval its sign", () => {
    const r = ask([hours("sleep", -0.2, 43)]);
    // The difference is -12.9 min; its interval runs from -29.4 to 3.6 min.
    expect(r.results[0]?.effect).toBe("-13 min (-29 min to 4 min)");
  });

  it("never prints a negative zero", () => {
    // Arrange: differences that round to nothing from below, in a number and in hours.
    const number = ask([outcome("flat", 0, 43, { digits: 1 })]);
    const time = ask([hours("sleep", -0.012, 61)]);

    // Assert: the raw differences are negative; the text has no sign on a zero.
    expect(number.results[0]?.interval?.diff).toBeLessThan(0);
    expect(number.results[0]?.effect).toBe("0.0 bpm (-0.3 to 0.3)");
    expect(time.results[0]?.interval?.diff).toBeLessThan(0);
    expect(time.results[0]?.effect).toBe("0 min (-11 min to 11 min)");
    for (const r of [...number.results, ...time.results]) expect(r.effect).not.toMatch(/-0(\.0+)?( |\)|$)/);
  });
});

describe("patterns view: every tested question shows how sure it is", () => {
  const v = patternsView(analyse(fixture()));

  it("gives each tested row a difference, an interval and one of the three lines", () => {
    const tested = v.results.filter((r) => r.status !== "waiting");
    expect(tested.length).toBe(v.tested);
    for (const r of tested) {
      expect(r.effect).not.toBeNull();
      expect(r.interval).not.toBeNull();
      expect(r.interval?.span).toBeGreaterThan(0);
      expect(["Held up", `Not after correcting for ${v.tested} questions`, "No clear difference"]).toContain(
        r.sure,
      );
      expect(r.sure === "Held up").toBe(r.status === "held");
    }
  });

  it("writes no effect in decimal hours", () => {
    const inHours = v.results.filter(
      (r) => /sleep that night|bedtime that night/.test(r.outcome) && r.effect,
    );
    expect(inHours.length).toBeGreaterThan(0);
    for (const r of inHours) {
      expect(r.effect).toMatch(
        /^[+-]?(\d+ min|\d+ h \d\d) \(-?(\d+ min|\d+ h \d\d) to -?(\d+ min|\d+ h \d\d)\)$/,
      );
    }
    for (const f of v.findings) expect(f.short).not.toMatch(/\d\.\d h /);
  });

  it("says what a waiting question waits for", () => {
    const waiting = patternsView(analyse(fixture({ days: 20 }))).results.filter(
      (r) => r.status === "waiting",
    );
    expect(waiting.length).toBeGreaterThan(0);
    for (const r of waiting) {
      expect(r.sure).toBe("Needs 8 days each way");
      expect(r.interval).toBeNull();
    }
  });

  it("counts the tested questions that did not hold up in one line, for the control that folds them", () => {
    const notHeld = v.results.filter((r) => r.status === "none").length;
    expect(notHeld).toBeGreaterThan(1);
    expect(v.rest).toBe(`${notHeld} did not hold up`);
    expect(v.summary).toBe(`${v.tested} tested, ${v.findings.length} held up.`);
  });

  it("keeps the rule in the method note", () => {
    const how = method("patterns").how.join(" ");
    expect(how).toContain("q below 0.10");
    expect(how).toContain(`at least ${PATTERN_MIN_DAYS} days in each group`);
    expect(how).toContain('"Not after correcting"');
    expect(how).toContain("95% interval");
    expect(how).toContain("one scale");
  });
});

describe("training charts: what the y axis says", () => {
  const charts = trainingView(analyse(fixture())).charts;
  const chart = (id: string) => charts.find((c) => c.id === id);

  it("names cardio load in a plain word on the axis and keeps the term for the readout", () => {
    expect(chart("load")).toMatchObject({ unit: "TRIMP", axisUnit: "load" });
  });

  it("gives run efficiency a short unit and says which way is better", () => {
    expect(chart("efficiency")).toMatchObject({ axisUnit: "m/beat", better: "Higher is better" });
  });
});
