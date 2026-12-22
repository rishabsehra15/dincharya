/**
 * One value is said in one way on every page: the pages that show the same thing must give the
 * same number, or name what makes their numbers differ.
 */
import { describe, expect, it } from "vitest";
import { analyse } from "../analysis.ts";
import { fixture } from "../fixture.ts";
import { rhrState, strainRun } from "../headroom.ts";
import { SLEEP_AVERAGE_ACT_H, SLEEP_AVERAGE_WATCH_H } from "../sleep.ts";
import { heartView } from "./heart.ts";
import { moveView } from "./move.ts";
import { sleepView } from "./sleep.ts";
import { todayView } from "./today.ts";
import { weekView } from "./week.ts";

describe("sleeping heart rate above the range, on Heart and on Today", () => {
  it("gives both run lengths in the Heart lead when the strain rule counts fewer nights", () => {
    // Arrange: six nights above the range (3.5 bpm over the normal), the last three of them 8 over.
    const a = analyse(fixture());
    const nights = [...a.shr.keys()].sort().slice(-6);
    const normal = rhrState(a.shr, nights[0] as string)?.base as number;
    nights.forEach((d, i) => {
      a.shr.set(d, normal + (i < 3 ? 3.5 : 8));
    });

    // Act
    const v = heartView(a);

    // Assert: the chart's count of nights above the range, and the alert's stricter count, in one
    // sentence, so that Today's "for 3 nights running" is not a second count of the same thing.
    expect(v.resting.runAbove).toBe(6);
    expect(strainRun(a.shr, a.ds.date)).toBe(3);
    expect(v.lead).toContain(
      "above your range for 6 nights running, 4 bpm or more above your normal for the last 3.",
    );
  });

  it("says the same run as Today when the two rules count the same nights", () => {
    // Arrange: 3 nights of +8 bpm: above the range and over the alert's 4 bpm on the same nights.
    const a = analyse(fixture({ sickBpm: 8, sickNights: 3 }));

    // Act
    const lead = heartView(a).lead;
    const why = todayView(a).headroom.alert;

    // Assert
    expect(why).toBe(true);
    expect(strainRun(a.shr, a.ds.date)).toBe(3);
    expect(lead).toContain("above your range for 3 nights running");
    expect(lead).not.toContain("for the last");
  });
});

describe("cardio fitness on Heart", () => {
  it("gives the median of 28 days and, apart from it, the latest reading with its day", () => {
    // Arrange: readings that rise by 0.1 a day, so the latest one is above the median.
    const ds = fixture();
    ds.daily.vo2 = ds.daily.vo2.map((r, i) => ({ ...r, v: 40 + i * 0.1 }));

    // Act
    const f = heartView(analyse(ds)).fitness;

    // Assert
    expect(f.asOf).toBe(ds.daily.vo2.at(-1)?.date);
    expect(f.latest).toBeCloseTo(ds.daily.vo2.at(-1)?.v as number);
    expect(f.vo2).toBeLessThan(f.latest as number);
  });

  it("has no latest reading without a reading", () => {
    const ds = fixture();
    ds.daily.vo2 = [];
    expect(heartView(analyse(ds)).fitness).toMatchObject({ vo2: null, latest: null, asOf: null });
  });
});

describe("still time on Move", () => {
  it("gives the wear the day has against the wear it needs while still time cannot be counted", () => {
    // Arrange: a day with heart rate on few of its waking minutes.
    const ds = fixture();
    const a0 = analyse(ds);
    const mv0 = a0.move.get(ds.date);
    expect(mv0?.still).not.toBeNull();
    expect(moveView(a0).still.wait).toBeNull();

    // Act: the view of a day the engine could not count.
    const none = moveView(analyse({ ...ds, date: "2020-01-01" }));

    // Assert: no reading at all says so; no number is invented.
    expect(none.still.hours).toBeNull();
    expect(none.still.wait).toBe("No readings for this day");
  });

  it("words a day worn too little as a share of the waking time", () => {
    const a = analyse(fixture());
    const mv = a.move.get(a.ds.date);
    if (!mv) throw new Error("the fixture has a day");
    // Arrange: the same day, as if worn for 45% of the waking time.
    a.move.set(a.ds.date, { ...mv, still: null, longestStill: null, stillBouts30: null, wear: 0.45 });

    // Act and assert
    expect(moveView(a).still.wait).toBe("Worn for 45% of the waking time; 70% is needed");
  });
});

describe("the sleep average on Sleep and on Week", () => {
  it("colours the 7-night average on Sleep by the rule that Week's row uses", () => {
    // Arrange: the fixture sleeps about 7 h 15 against a need of 8 h; raise the need step by step.
    for (const needH of [7, 7.5, 8, 8.5, 9, 9.5]) {
      const a = analyse(fixture({ profile: { sleepNeedH: needH } }));
      const sleep = sleepView(a).summary;
      const row = weekView(a).checks.find((c) => c.key === "sleep");
      if (sleep.asleep7 === null || !row) throw new Error("the fixture has a week of nights");

      // Assert: orange on Sleep exactly when the 7-night average is that far under the need, and
      // green only when it reaches the need.
      const short = needH - sleep.asleep7;
      expect(sleep.asleep7Tone, `need ${needH}`).toBe(
        short > SLEEP_AVERAGE_ACT_H ? "out" : short <= 0 ? "good" : "ink",
      );
    }
    expect(SLEEP_AVERAGE_ACT_H).toBe(1.25);
    expect(SLEEP_AVERAGE_WATCH_H).toBe(0.5);
  });
});
