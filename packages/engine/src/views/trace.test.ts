import { describe, expect, it } from "vitest";
import { analyse } from "../analysis.ts";
import { fixture } from "../fixture.ts";
import { hrMinutes } from "../types.ts";
import { aboveUsual, daysView, type TraceState, traceView, USUAL_MIN_DAYS } from "./trace.ts";

const at = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return (h * 60 + m) / 5;
};

describe("the line of a day", () => {
  const day = traceView(analyse(fixture()));

  it("has a point for every five minutes, and nothing after the last reading", () => {
    expect([day.hr.length, day.usual.length, day.steps.length, day.states.length]).toEqual([
      288, 288, 288, 288,
    ]);
    // The fixture's clock stands at 22:00 on the day.
    expect(day.upTo).toBeLessThanOrEqual(22 * 60);
    expect(day.hr.slice(at("22:00")).every((v) => v === null)).toBe(true);
    expect(day.states.slice(at("22:00")).every((s) => s === "unknown")).toBe(true);
  });

  it("says what each point was", () => {
    expect(day.states[at("03:00")]).toBe("asleep");
    // The fixture walks at 08:00 and sits at 10:00.
    expect(day.states[at("08:05")]).toBe("brisk");
    expect(day.states[at("10:05")]).toBe("still");
    expect(day.steps[at("08:05")]).toBeGreaterThan(400);
    expect(day.hr[at("03:00")]).toBeLessThan(day.hr[at("10:05")] as number);
  });

  it("shows training as the tracker recorded it, and names the highest and the lowest point", () => {
    // Thursday 26 November is a gym day.
    const gym = traceView(analyse({ ...fixture(), date: "2026-11-26" }));
    expect(gym.isToday).toBe(false);
    expect(gym.upTo).toBe(1440);
    expect(gym.sessions).toMatchObject([{ start: 19 * 60, end: 19 * 60 + 45 }]);
    expect(gym.states[at("19:10")]).toBe("training");
    expect(gym.lead).toMatch(/^Highest 115 bpm at 19:\d\d in training, lowest \d\d at \d\d:\d\d asleep\.$/);
  });

  it("puts a usual day inside its own usual range", () => {
    expect(day.wait).toBeNull();
    const pairs = day.hr.flatMap((v, i) => (v === null || !day.usual[i] ? [] : [[v, ...day.usual[i]]]));
    const inside = pairs.filter(
      ([v, lo, hi]) => (v as number) >= (lo as number) - 3 && (v as number) <= (hi as number) + 3,
    );
    expect(inside.length / pairs.length).toBeGreaterThan(0.9);
    for (const u of day.usual) if (u) expect(u[0]).toBeLessThanOrEqual(u[1]);
  });

  it("never uses the day itself for its usual range", () => {
    const ds = fixture();
    const { t, off, bpm, n } = ds.hr;
    const from = Date.parse("2026-11-27T10:00:00Z") / 1000;
    // An hour at 160 bpm on the day itself.
    const rows = Array.from(t, (x, i) => ({
      t: x,
      off: off[i] as number,
      bpm: x >= from && x < from + 3600 ? 160 : (bpm[i] as number),
      n: n[i] as number,
    }));
    const odd = traceView(analyse({ ...ds, hr: hrMinutes(rows) }));
    expect(odd.hr[at("10:30")]).toBe(160);
    expect(odd.usual[at("10:30")]).toEqual(day.usual[at("10:30")]);
    // What was unusual leads.
    expect(odd.lead).toMatch(/^Above usual from 10:00 to 11:00 without exercise\. Highest 160 bpm at 10:00,/);
  });

  it("finds the longest stretch above usual, over short dips, and leaves training and short ones out", () => {
    const line = (hr: number[], states: TraceState[] = hr.map(() => "still")) => ({
      hr,
      states,
      bucket: 5,
      usual: hr.map((): [number, number] => [60, 80]),
    });
    const hi = (n: number) => Array(n).fill(95);
    const ok = (n: number) => Array(n).fill(70);
    // A dip of ten minutes joins two stretches; one of fifteen parts them.
    expect(aboveUsual(line([...ok(2), ...hi(4), ...ok(2), ...hi(4), ...ok(2)]))).toEqual({
      from: 10,
      to: 60,
    });
    expect(aboveUsual(line([...hi(6), ...ok(3), ...hi(7)]))).toEqual({ from: 45, to: 80 });
    expect(aboveUsual(line(hi(5)))).toBeNull();
    // Four beats over the range can be the sensor, five is above it.
    expect(aboveUsual(line(Array(12).fill(84)))).toBeNull();
    expect(aboveUsual(line(Array(12).fill(85)))).toEqual({ from: 0, to: 60 });
    expect(aboveUsual(line(hi(12), Array(12).fill("training")))).toBeNull();
    expect(aboveUsual({ ...line(hi(12)), usual: Array(12).fill(null) })).toBeNull();
  });

  it("waits for its days, and says how many there are", () => {
    const early = traceView(analyse(fixture({ days: 4 })));
    expect(early.usual.every((u) => u === null)).toBe(true);
    expect(early.wait).toBe(`3 of ${USUAL_MIN_DAYS} days so far`);
  });

  it("says so when a day has no readings", () => {
    const empty = {
      ...fixture({ days: 1 }),
      hr: hrMinutes([]),
      steps: [],
      sleeps: [],
      stepsDaily: new Map(),
    };
    expect(traceView(analyse(empty))).toMatchObject({
      lead: "No readings yet today.",
      totals: null,
      upTo: 0,
    });
  });

  it("counts the minutes of the day up to the last reading, no more", () => {
    const total = Object.values(day.totals ?? {}).reduce((a, b) => a + b, 0);
    expect(total).toBe(day.upTo);
  });
});

describe("the strip of days", () => {
  it("holds eight weeks up to the day, with the score each day's own page shows", () => {
    const a = analyse(fixture());
    const { days } = daysView(a);
    expect(days).toHaveLength(56);
    expect(days.at(-1)).toMatchObject({ date: "2026-11-27", score: 93, verdict: "go", provisional: false });
    // The fixture starts 60 days back: its first nights have no range yet.
    expect(days[0]?.score === null || days[0]?.provisional).toBe(true);
  });
});
