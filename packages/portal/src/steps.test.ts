import type { DataPoint, HealthClient } from "@dincharya/google-health";
import { describe, expect, it } from "vitest";
import { derive, rawSteps, sourceRank } from "./steps.ts";
import { JOBS, Syncer } from "./sync.ts";
import { memoryStore } from "./testing.ts";

const T0 = Date.parse("2026-11-19T00:00:00Z") / 1000;
const iso = (t: number) => new Date(t * 1000).toISOString();
const FITBIT = { platform: "FITBIT", device: { displayName: "Fitbit Air" } };
const WATCH = {
  platform: "HEALTH_KIT",
  device: { manufacturer: "Apple Inc." },
  application: { packageName: "com.apple.health" },
};
const PHONE = {
  platform: "HEALTH_KIT",
  device: { formFactor: "PHONE", manufacturer: "Apple Inc." },
  application: { packageName: "com.apple.health" },
};
const WHOOP = { platform: "HEALTH_KIT", application: { packageName: "com.whoop.iphone" } };

/** Every record names its Google account, as the real API's records do. */
let made = 0;
const named = () => `users/111/dataTypes/steps/dataPoints/${++made}`;

/** A step record `count` long from `min` minutes after midnight for `len` minutes. */
const rec = (dataSource: Record<string, unknown>, min: number, len: number, count: number): DataPoint => ({
  name: named(),
  dataSource,
  steps: {
    count: String(count),
    interval: { startTime: iso(T0 + min * 60), endTime: iso(T0 + (min + len) * 60), startUtcOffset: "0s" },
  },
});
/** Everything the portal makes of a list of step records. */
const merge = (pts: DataPoint[]) => derive(rawSteps(pts));
const total = (pts: DataPoint[]) => Math.round(merge(pts).spans.reduce((a, s) => a + s.v, 0));

describe("the step count from raw records", () => {
  it("trusts a tracker first, then a watch, then a phone, then an app", () => {
    expect([FITBIT, WATCH, PHONE, WHOOP].map((dataSource) => sourceRank({ dataSource }))).toEqual([
      0, 1, 2, 3,
    ]);
    expect(sourceRank({})).toBe(3);
  });

  it("counts a phone and a watch that saw the same walk once", () => {
    // The watch and the phone write ten-minute records a minute apart.
    const pts = [
      rec(WATCH, 1005, 10, 812),
      rec(PHONE, 1006, 10, 803),
      rec(WATCH, 1015, 10, 1047),
      rec(PHONE, 1016, 9, 1010),
    ];
    const m = merge(pts);
    // The watch counts in full; the phone adds nothing, because the watch covers all of its time.
    expect(total(pts)).toBe(812 + 1047);
    expect(m.spans.every((s) => s.src === "merged")).toBe(true);
  });

  it("lets a phone fill the time a watch did not cover, in proportion", () => {
    // The watch was on from 10:00 to 10:10; the phone record runs 10:05 to 10:15 with 100 steps.
    const pts = [rec(WATCH, 600, 10, 500), rec(PHONE, 605, 10, 100)];
    const spans = merge(pts).spans;
    expect(spans).toHaveLength(2);
    expect(spans[1]).toMatchObject({ start: T0 + 610 * 60, end: T0 + 615 * 60, v: 50 });
    expect(total(pts)).toBe(550);
  });

  it("never spreads an app's whole-day total over the day; it keeps it apart", () => {
    // A fitness app's record from 01:24 to 02:00 the next day beside phone and watch records.
    const pts = [rec(WHOOP, 84, 1476, 15_200), rec(WATCH, 1005, 10, 812), rec(PHONE, 1006, 10, 803)];
    const m = merge(pts);
    // The watch's 812, and a tenth of the phone's record for the one minute the watch did not cover.
    expect(total(pts)).toBe(812 + 80);
    // Nothing is put into the night.
    expect(m.spans.some((s) => s.start < T0 + 1005 * 60)).toBe(false);
    expect(m.dayTotals).toEqual([
      { start: T0 + 84 * 60, end: T0 + 1560 * 60, off: 0, v: 15_200, src: "day-total" },
    ]);
  });

  it("keeps a day total as a total when it is all there is, and ignores one longer than a day and a half", () => {
    const m = merge([rec(WHOOP, 84, 1476, 15_200), rec(WHOOP, 0, 7 * 1440, 90_000)]);
    expect(m.spans).toEqual([]);
    expect(m.dayTotals.map((t) => t.v)).toEqual([15_200]);
  });

  it("gives a tracker's minutes priority, zero minutes included, and keeps them minute-long", () => {
    // The tracker reports every minute, also the ones with no steps; the watch saw the same walk.
    const tracker = Array.from({ length: 30 }, (_, i) => rec(FITBIT, 600 + i, 1, i < 10 ? 110 : 0));
    const pts = [...tracker, rec(WATCH, 600, 10, 1000), rec(WATCH, 610, 10, 40)];
    const m = merge(pts);
    expect(total(pts)).toBe(1100);
    expect(m.spans).toHaveLength(10);
    expect(m.spans.every((s) => s.end - s.start === 60)).toBe(true);
  });

  it("gives each of two days its part of a record that runs over midnight, by the person's own clock", () => {
    // Arrange: 200 steps from 23:50 to 00:10 in a zone one hour ahead of UTC.
    const at = T0 + 86_400 - 3600;
    const over = {
      name: named(),
      dataSource: FITBIT,
      steps: {
        count: "200",
        interval: { startTime: iso(at - 600), endTime: iso(at + 600), startUtcOffset: "3600s" },
      },
    };

    // Act
    const m = merge([over]);

    // Assert
    expect(m.spans.map((s) => [s.start, s.end, s.v])).toEqual([
      [at - 600, at, 100],
      [at, at + 600, 100],
    ]);
    expect(m.totals).toEqual([
      { date: "2026-11-19", v: 100 },
      { date: "2026-11-20", v: 100 },
    ]);
  });

  it("counts a record with no length, drops its repeat, and skips records it cannot read", () => {
    const instant = (dataSource: Record<string, unknown>, min: number, count: number): DataPoint => ({
      dataSource,
      steps: {
        count: String(count),
        interval: { startTime: iso(T0 + min * 60), endTime: iso(T0 + min * 60) },
      },
    });
    const pts: DataPoint[] = [
      instant(WATCH, 700, 58),
      instant(WATCH, 700, 58),
      { dataSource: WATCH, steps: { count: "NaN", interval: { startTime: iso(T0) } } },
      { dataSource: WATCH, steps: { count: "5" } },
      { dataSource: WATCH },
    ];
    // A start that is no time, and an offset that is no zone: the first is skipped, the second
    // is filed under UTC.
    pts.push({ dataSource: WATCH, steps: { count: "5", interval: { startTime: "soon" } } });
    const far = { startTime: iso(T0), endTime: iso(T0 + 60), startUtcOffset: "90000s" };
    expect(rawSteps([{ dataSource: PHONE, steps: { count: "7", interval: far } }])).toEqual([
      { start: T0, end: T0 + 60, off: 0, v: 7, src: "2" },
    ]);
    expect(
      rawSteps([{ dataSource: PHONE, steps: { count: "7", interval: { ...far, startUtcOffset: "x" } } }]),
    ).toEqual([{ start: T0, end: T0 + 60, off: 0, v: 7, src: "2" }]);
    // A record with no end, or with an end that is no time, is a moment too.
    const open = (interval: Record<string, unknown>): DataPoint => ({
      dataSource: PHONE,
      steps: { count: "9", interval },
    });
    expect(
      rawSteps([open({ startTime: iso(T0) }), open({ startTime: iso(T0 + 60), endTime: "later" })]),
    ).toEqual([
      { start: T0, end: T0 + 1, off: 0, v: 9, src: "2" },
      { start: T0 + 60, end: T0 + 61, off: 0, v: 9, src: "2" },
    ]);
    const m = merge(pts);
    expect(m.spans).toEqual([{ start: T0 + 700 * 60, end: T0 + 700 * 60 + 1, off: 0, v: 58, src: "merged" }]);
    expect(merge([])).toEqual({ spans: [], dayTotals: [], totals: [] });
  });

  it("keeps one record of a source, start and end: the larger count, whatever the order", () => {
    const [a, b, c] = [rec(PHONE, 600, 10, 100), rec(PHONE, 600, 10, 140), rec(PHONE, 600, 20, 50)];
    const kept = [
      { start: T0 + 36_000, end: T0 + 36_600, off: 0, v: 140, src: "2" },
      { start: T0 + 36_000, end: T0 + 37_200, off: 0, v: 50, src: "2" },
    ];
    expect(rawSteps([a, b, c])).toEqual(kept);
    expect(rawSteps([c, b, a]).sort((x, y) => x.end - y.end)).toEqual(kept);
  });

  it("counts the same from the same raw records in any order, also from records that are not told apart", () => {
    // `derive` is given raw records as they are: also two of one source, start and end, which
    // the store never holds. Their order still changes nothing.
    const fine = (v: number, off: number) => ({ start: T0 + 36_000, end: T0 + 36_600, off, v, src: "2" });
    const total = (off: number) => ({ start: T0 + 5760, end: T0 + 80_000, off, v: 9000, src: "3" });
    const rows = [fine(100, 0), fine(140, 0), fine(140, 3600), total(0), total(-3600)];
    const expected = derive(rows);
    expect(expected.spans).toEqual([{ start: T0 + 36_000, end: T0 + 36_600, off: 0, v: 140, src: "merged" }]);
    expect(expected.dayTotals.map((t) => t.off)).toEqual([-3600]);
    expect(derive([...rows].reverse())).toEqual(expected);
    expect(derive([rows[2], rows[4], rows[0], rows[3], rows[1]] as typeof rows)).toEqual(expected);
  });

  it("gives each local date its steps: the measured ones, or an app's total when that is larger", () => {
    // A walk at 23:30 UTC with one hour of offset belongs to the next local date. The app's
    // total from 01:36 to 02:00 of the next day belongs to the date of its middle.
    const late: DataPoint = {
      dataSource: WATCH,
      steps: {
        count: "400",
        interval: { startTime: iso(T0 - 1800), endTime: iso(T0 - 1200), startUtcOffset: "3600s" },
      },
    };
    const d = merge([late, rec(WATCH, 600, 10, 900), rec(WHOOP, 84, 1476, 1000), rec(WATCH, 1500, 10, 70)]);
    expect(d.totals).toEqual([
      { date: "2026-11-19", v: 1300 },
      { date: "2026-11-20", v: 70 },
    ]);
    expect(merge([rec(WATCH, 600, 10, 900), rec(WHOOP, 84, 1476, 15_200)]).totals).toEqual([
      { date: "2026-11-19", v: 15_200 },
    ]);
  });
});

/**
 * A stand-in for the Google Health client. Each day has a walk at 10:00 and one at 20:00, seen by a
 * watch and a phone, and an app's total for the whole day: lower than the walks on even days of
 * the month, higher on odd ones.
 */
class StepsApi {
  listed = 0;
  async *points(dt: { name: string }, start: number, end: number): AsyncGenerator<DataPoint> {
    if (dt.name !== "steps") return;
    this.listed++;
    for (let day = start - (start % 86_400); day < end; day += 86_400) {
      const min = (day - T0) / 60;
      const odd = new Date(day * 1000).getUTCDate() % 2 === 1;
      const inWindow = (m: number) => day + m * 60 >= start && day + m * 60 < end;
      if (inWindow(600)) yield rec(WATCH, min + 600, 10, 900);
      if (inWindow(601)) yield rec(PHONE, min + 601, 10, 880);
      if (inWindow(1200)) yield rec(WATCH, min + 1200, 10, 1100);
      if (inWindow(90)) yield rec(WHOOP, min + 90, 1400, odd ? 9_000 : 1_500);
    }
  }
  async dailyRollUp() {
    return {};
  }
}

describe("steps in the sync", () => {
  // Midday, so that the windows the sync reads begin and end in the middle of a day.
  const NOW = T0 + 12 * 86_400 + 43_200;
  const measured = 900 + 88 + 1100;

  it("takes the larger count for a day, and totals whole days across the windows it reads", async () => {
    const store = memoryStore();
    const api = new StepsApi();
    await new Syncer(store, api as unknown as HealthClient).run({ now: NOW, firstDays: 10, only: ["steps"] });
    // Ten days back in seven-day windows: more than one window, with a boundary at midday.
    expect(api.listed).toBeGreaterThan(1);
    const days = [...store.rollups("steps")].sort(([a], [b]) => a.localeCompare(b));
    const whole = days.slice(1, -1);
    expect(whole.length).toBeGreaterThanOrEqual(9);
    for (const [date, v] of whole) {
      const odd = Number(date.slice(8)) % 2 === 1;
      // The measured walks once (the watch, and the phone's one uncovered minute), or the app's
      // own total when that is larger. Never the two together, and never half a day.
      expect([date, Math.round(v)]).toEqual([date, odd ? 9_000 : measured]);
    }
    expect(store.spans("steps").every((s) => s.src === "merged")).toBe(true);
    expect(store.spans("steps-day-total").every((s) => s.src === "day-total")).toBe(true);
  });

  it("reads all of them again also when it comes in the middle of a round", async () => {
    // Arrange: a round of the older version that has read the steps up to a day before now.
    const store = memoryStore();
    const syncer = new Syncer(store, new StepsApi() as unknown as HealthClient);
    await syncer.run({ now: NOW - 3600, firstDays: 3, only: ["steps"] });
    const days = store.rollups("steps").size;
    const closed = () => store.get<{ closed: string[] }>("syncRound")?.closed ?? [];
    let hurry = true;
    // The first tick's time is up as soon as the steps are read.
    const slow = new Syncer(store, new StepsApi() as unknown as HealthClient, {
      clock: () => NOW * 1000 + (hurry && closed().includes("steps") ? 60_000 : 0),
    });
    await slow.run({ now: NOW, firstDays: 3, only: ["steps", "weight"] });
    expect(closed()).toContain("steps");
    hurry = false;
    store.set("stepsMerge", 3);

    // Act
    await slow.runAll({ firstDays: 3, only: ["steps", "weight"] });

    // Assert
    expect(store.get("stepsMerge")).toBe(4);
    expect(store.rollups("steps").size).toBe(days);
  });

  it("drops steps stored by an older merge once, and reads the history again", async () => {
    const store = memoryStore();
    // What an older version left behind: reconciled spans, a doubled daily total, and its bookmarks.
    store.replaceSpans("steps", T0, T0 + 86_400, [
      { start: T0 + 60, end: T0 + 120, off: 0, v: 4300, src: "rec" },
    ]);
    store.putRollups("steps", [{ date: "2026-10-01", v: 27_400 }]);
    store.setSynced("steps", NOW - 3600, NOW - 3600);
    store.set("rollup:steps", "2026-11-23");
    store.set("stepsMerge", 1);
    store.set("accountId", "111");
    const api = new StepsApi();
    const syncer = new Syncer(store, api as unknown as HealthClient);
    await syncer.run({ now: NOW, firstDays: 3, only: ["steps"] });
    expect(store.get("stepsMerge")).toBe(4);
    expect(store.rollups("steps").has("2026-10-01")).toBe(false);
    expect(store.spans("steps").some((s) => s.src === "rec")).toBe(false);
    // The whole window was read again, not only the last two days.
    expect(store.rollups("steps").size).toBeGreaterThanOrEqual(3);
    const first = api.listed;
    // The next run keeps what it has and re-reads only the overlap.
    await syncer.run({ now: NOW + 900, firstDays: 3, only: ["steps"] });
    expect(api.listed).toBe(first + 1);
    expect(store.get("stepsMerge")).toBe(4);
  });
});

/** A stand-in that holds a fixed list of step records and gives the ones that start in the asked range. */
class RecordsApi {
  constructor(private readonly records: DataPoint[]) {}
  async *points(dt: { name: string }, start: number, end: number): AsyncGenerator<DataPoint> {
    if (dt.name !== "steps") return;
    for (const p of this.records) {
      const at =
        Date.parse(String((p.steps as { interval: { startTime: string } }).interval.startTime)) / 1000;
      if (at >= start && at < end) yield p;
    }
  }
  async dailyRollUp() {
    return {};
  }
}

const startOf = (p: DataPoint) =>
  Date.parse(String((p.steps as { interval: { startTime: string } }).interval.startTime)) / 1000;
const stepsJob = JOBS.find((j) => j.dt.name === "steps");
if (!stepsJob) throw new Error("no steps job");
/**
 * Syncs window by window into `store`, the windows meeting at `cuts`. Each window gets what
 * Google gives for it: the records that start in it.
 */
function feed(
  store: ReturnType<typeof memoryStore>,
  records: DataPoint[],
  cuts: number[],
  /** Changes the answer for one window: a test can add records from outside it, or mix its order. */
  answer: (inWindow: DataPoint[], s: number, e: number) => DataPoint[] = (x) => x,
) {
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [s, e] = [cuts[i] as number, cuts[i + 1] as number];
    stepsJob?.handle(
      store,
      answer(
        records.filter((p) => startOf(p) >= s && startOf(p) < e),
        s,
        e,
      ),
      s,
      e,
    );
  }
  return store;
}
/** Everything a store holds of steps: the raw records and what is made from them. */
const state = (store: ReturnType<typeof memoryStore>) => ({
  raw: store.raw("steps"),
  spans: store.spans("steps"),
  dayTotals: store.spans("steps-day-total"),
  totals: [...store.rollups("steps")].map(([date, v]) => ({ date, v })),
});
/** What a store must hold for a history: its raw records, and `derive` of all of them. */
const truth = (records: DataPoint[]) => {
  const raw = rawSteps(records).sort(
    (a, b) => a.start - b.start || a.end - b.end || a.src.localeCompare(b.src),
  );
  return { raw, ...derive(raw) };
};

describe("steps and where a window ends", () => {
  const job = stepsJob;

  // 10:00 on the first day: a watch record lies across it, and a phone record of the same walk
  // starts on it. Later a phone record with a watch record that starts inside it.
  const B = T0 + 600 * 60;
  const records = [
    rec(WATCH, 599, 2, 120),
    rec(PHONE, 600, 1, 120),
    rec(PHONE, 700, 10, 500),
    rec(WATCH, 705, 10, 600),
    rec(FITBIT, 2000, 5, 300),
  ];
  const totals = (store: ReturnType<typeof memoryStore>) =>
    [...store.rollups("steps")].map(([d, v]) => [d, Math.round(v)]);

  it("gives a day the same steps for one window and for any way of cutting it in two or more", () => {
    // Arrange: the whole range as one window.
    const A = T0 - 86_400;
    const Z = T0 + 3 * 86_400;
    const whole = feed(memoryStore(), records, [A, Z]);
    expect(totals(whole)).toEqual([
      ["2026-11-19", 120 + 850],
      ["2026-11-20", 300],
    ]);
    expect(state(whole)).toEqual(truth(records));

    // Act and assert: every cut gives the same store.
    const cuts = [B, B - 30, B + 30, B + 60, T0 + 702 * 60, T0 + 705 * 60, T0 + 709 * 60, T0 + 86_400];
    for (const c of cuts)
      expect(state(feed(memoryStore(), records, [A, c, Z])), `cut at ${iso(c)}`).toEqual(state(whole));
    const many = feed(memoryStore(), records, [A, ...cuts.sort((x, y) => x - y), Z]);
    expect(state(many)).toEqual(state(whole));
  });

  it("gives the same totals through the sync, whether its windows meet inside a walk or not", async () => {
    // Arrange: the sync cuts its history every seven days. With ten days of history a window ends
    // at midday three days back; a walk seen by watch and phone lies across that moment.
    const NOW = T0 + 12 * 86_400 + 43_200;
    const cut = (NOW - 3 * 86_400 - T0) / 60;
    const walk = [rec(WATCH, cut - 1, 2, 120), rec(PHONE, cut, 1, 120), rec(PHONE, cut + 300, 5, 200)];
    const sync = async (firstDays: number) => {
      const store = memoryStore();
      await new Syncer(store, new RecordsApi(walk) as unknown as HealthClient).runAll({
        now: NOW,
        firstDays,
        only: ["steps"],
      });
      return store;
    };

    // Act: one window (six days of history) and two windows (ten days).
    const one = await sync(6);
    const two = await sync(10);

    // Assert
    expect(totals(one)).toEqual([["2026-11-28", 320]]);
    expect(state(two)).toEqual(state(one));
    expect(state(two)).toEqual(truth(walk));
  });

  it("removes the total of a day that has no records any more", () => {
    // Arrange: a day with a walk, synced.
    const store = memoryStore();
    const [s, e] = [T0, T0 + 2 * 86_400];
    job.handle(store, [rec(WATCH, 600, 10, 900), rec(WATCH, 2000, 10, 700)], s, e);
    expect(totals(store)).toEqual([
      ["2026-11-19", 900],
      ["2026-11-20", 700],
    ]);

    // Act: the same window again; the first day's record is gone at the source.
    job.handle(store, [rec(WATCH, 2000, 10, 700)], s, e);

    // Assert: that day has no total, not its old one.
    expect(totals(store)).toEqual([["2026-11-20", 700]]);
    expect(store.spans("steps")).toHaveLength(1);
    expect(store.raw("steps")).toHaveLength(1);
  });
});

describe("steps: any windows, any re-read, one result", () => {
  /** A step record that starts `at` seconds after midnight of the first day. */
  const at = (dataSource: Record<string, unknown>, at: number, len: number, count: number): DataPoint => ({
    name: named(),
    dataSource,
    steps: {
      count: String(count),
      interval: { startTime: iso(T0 + at), endTime: iso(T0 + at + len), startUtcOffset: "0s" },
    },
  });
  /** The same record with another count, as a source writes it when it corrects itself. */
  const recount = (p: DataPoint, count: number): DataPoint => ({
    ...p,
    steps: { ...(p.steps as object), count: String(count) },
  });
  const countOf = (p: DataPoint) => Number((p.steps as { count: string }).count);
  /** Numbers in [0, 1) that are the same on every run. */
  const random = (seed: number) => () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 2 ** 32;
  };
  const sum = (store: ReturnType<typeof memoryStore>) =>
    Math.round(store.spans("steps").reduce((a, s) => a + s.v, 0));

  it("counts a stored record again when a better reading of the same time comes late", () => {
    // Arrange: a phone record across 10:00, synced. It starts before 10:00.
    const B = 600 * 60;
    const phone = at(PHONE, B - 30, 60, 120);
    const store = feed(memoryStore(), [phone], [T0, T0 + 86_400]);
    expect(sum(store)).toBe(120);

    // Act: a watch record from 10:00 comes late, and the sync reads again from 10:00 on. The
    // phone record starts before that window: Google does not send it again.
    const watch = at(WATCH, B, 60, 120);
    feed(store, [phone, watch], [T0 + B, T0 + 86_400]);

    // Assert: the watch's minute, and the half of the phone's that the watch does not cover.
    expect(sum(store)).toBe(180);
    expect(state(store)).toEqual(truth([phone, watch]));
  });

  it("puts right what a late record covers of a record that starts before the window", () => {
    // Arrange: a phone record from 09:58:30 to 09:59:30, synced.
    const B = 600 * 60;
    const phone = at(PHONE, B - 90, 60, 100);
    const store = feed(memoryStore(), [phone], [T0, T0 + 86_400]);

    // Act: a watch record over 09:59 to 10:01 comes late; the sync reads again from 09:59 on.
    const watch = at(WATCH, B - 60, 120, 120);
    feed(store, [phone, watch], [T0 + B - 60, T0 + 86_400]);

    // Assert: the watch in full, and the half of the phone's record before the watch's.
    expect(sum(store)).toBe(170);
    expect(state(store)).toEqual(truth([phone, watch]));
  });

  it("gives back what a record covered of an earlier one, when that record is gone", () => {
    // Arrange: a watch record over 09:59 to 10:01 and a phone record under its first half minute.
    const B = 600 * 60;
    const watch = at(WATCH, B - 60, 120, 120);
    const phone = at(PHONE, B - 90, 60, 100);
    const store = feed(memoryStore(), [watch, phone], [T0, T0 + 86_400]);
    expect(sum(store)).toBe(170);

    // Act: the watch record is gone at the source; the sync reads again from 09:59 on.
    feed(store, [phone], [T0 + B - 60, T0 + 86_400]);

    // Assert: the phone's steps count in full again.
    expect(sum(store)).toBe(100);
    expect(state(store)).toEqual(truth([phone]));
  });

  it("holds the raw records Google has, and `derive` of all of them, after any windows and any re-reads", () => {
    const sources = [FITBIT, WATCH, PHONE, WHOOP];
    const lengths = [30, 60, 60, 120, 300, 900, 3600, 3 * 3600];
    // Zones from 12 hours behind UTC to 14 ahead: a record's local date is often not its UTC date.
    const zones = [-43_200, -28_800, 0, 0, 19_800, 50_400];
    const A = T0 - 86_400;
    for (let seed = 1; seed <= 300; seed++) {
      // Arrange: two days of records from four sources on a 30-second grid, so that many overlap
      // and many start or end together; some whole-day totals, two of them from the same moment.
      const next = random(seed);
      const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)] as T;
      const zoned = (p: DataPoint): DataPoint => {
        const steps = p.steps as { interval: object };
        return {
          ...p,
          steps: { ...steps, interval: { ...steps.interval, startUtcOffset: `${pick(zones)}s` } },
        };
      };
      const records: DataPoint[] = [];
      for (let i = 0; i < 40; i++)
        records.push(
          zoned(
            at(pick(sources), Math.floor(next() * 5760) * 30, pick(lengths), 1 + Math.floor(next() * 500)),
          ),
        );
      const dayStart = Math.floor(next() * 40) * 1800;
      records.push(at(WHOOP, dayStart, 20 * 3600, 9000), at(WHOOP, dayStart, 21 * 3600, 8000));
      records.push(zoned(at(WHOOP, dayStart + 90_000, 6 * 3600, 4000)));
      records.push(zoned(at(WHOOP, Math.floor(next() * 96) * 1800, 36 * 3600, 7000)));
      // Records of one source, start and end that differ in count or only in zone.
      for (let i = 0; i < 6; i++) {
        const twin = pick(records.slice(0, 40));
        records.push(zoned(recount(twin, pick([countOf(twin), countOf(twin), countOf(twin) + 7, 3]))));
      }
      // The windows of one round: from `from` to the round's moment `to`, cut at random places,
      // often inside a record and inside a whole-day total.
      const cuts = (from: number, to: number) => {
        const inner = Array.from(
          { length: Math.floor(next() * 5) },
          () => from + Math.floor(next() * ((to - from) / 30)) * 30,
        );
        return [from, ...inner.filter((c) => c > from && c < to).sort((x, y) => x - y), to].filter(
          (c, i, all) => i === 0 || c !== all[i - 1],
        );
      };
      // Two rounds. The first reads up to `now1`. The second reads from `again` (before `now1`)
      // up to `now2`. What changes at the source between them starts at or after `again`:
      // records that come late, records that go, and records that get another count. A record
      // that starts after a round's moment is not there yet for that round.
      const now1 = T0 + 30 * (1 + Math.floor(next() * 5760));
      const again = Math.min(now1, T0 + Math.floor(next() * 5760) * 30) - pick([0, 30, 3600, 86_400]);
      const now2 = now1 + Math.floor(next() * 4000) * 30;
      const changes = (p: DataPoint) => startOf(p) >= again;
      const late = records.filter((p, i) => i % 5 === 0 && changes(p));
      const gone = records.filter((p, i) => i % 7 === 3 && changes(p) && !late.includes(p));
      const first = records.filter((p) => !late.includes(p) && startOf(p) < now1);
      const second = records
        .filter((p) => !gone.includes(p) && startOf(p) < now2)
        .map((p, i) => (i % 6 === 1 && changes(p) ? recount(p, 1000 + i) : p));

      // What Google gives for a window, made harder: the records in another order, and with
      // them records that start outside the window, some with a count that is not theirs.
      const answer = (world: DataPoint[]) => (inWindow: DataPoint[], s: number, e: number) => {
        const outside = world.filter((p) => startOf(p) < s || startOf(p) >= e);
        const extra = Array.from({ length: Math.min(outside.length, Math.floor(next() * 4)) }, () => {
          const p = pick(outside);
          return next() < 0.5 ? p : recount(p, 1 + Math.floor(next() * 900));
        });
        const all = [...inWindow, ...extra];
        return next() < 0.5 ? all.reverse() : all.sort(() => next() - 0.5);
      };

      // Act: the first round; the second round after the changes; and a third pass that reads a
      // part once more with nothing changed.
      const store = feed(memoryStore(), first, cuts(A, now1), answer(first));
      expect(state(store), `seed ${seed}, first round`).toEqual(truth(first));
      feed(store, second, cuts(again, now2), answer(second));
      feed(
        store,
        second,
        cuts(Math.min(now2 - 30, again + Math.floor(next() * 2000) * 30), now2),
        answer(second),
      );

      // Assert: the raw records are those Google has now, and everything else is `derive` of them.
      expect(state(store), `seed ${seed}`).toEqual(truth(second));
    }
  });

  it("keeps a late 75-step record that starts six hours before the place where two windows meet", () => {
    // Arrange: a first sync; then a 75-step record from six hours before 12:00 comes late.
    const c = 36 * 3600;
    const early = [at(WATCH, c - 7 * 3600, 3600, 500), at(PHONE, c + 600, 600, 300)];
    const late = at(PHONE, c - 6 * 3600, 60, 75);
    const store = feed(memoryStore(), early, [T0 - 86_400, T0 + 3 * 86_400]);

    // Act: the sync reads the last two days again, in two windows that meet at 12:00.
    feed(store, [...early, late], [T0 + 86_400, T0 + c, T0 + 3 * 86_400]);

    // Assert: its own window stored it, the window after it left it alone.
    expect(state(store)).toEqual(truth([...early, late]));
    expect(store.spans("steps").some((s) => s.v === 75)).toBe(true);
  });

  it("keeps a late whole-day total of 9,000 that starts twelve hours before the place where two windows meet", () => {
    // Arrange: a first sync; then an app's total for the day comes late: 00:00 to 20:00.
    const c = 36 * 3600;
    const early = [at(WATCH, c - 7 * 3600, 3600, 500), at(PHONE, c + 600, 600, 300)];
    const total = at(WHOOP, c - 12 * 3600, 20 * 3600, 9000);
    const store = feed(memoryStore(), early, [T0 - 86_400, T0 + 3 * 86_400]);

    // Act: the last two days again, in two windows that meet at 12:00, inside the total.
    feed(store, [...early, total], [T0 + 86_400, T0 + c, T0 + 3 * 86_400]);

    // Assert: the day's steps are the app's 9,000, as the full history gives.
    expect(state(store)).toEqual(truth([...early, total]));
    expect(store.rollups("steps").get("2026-11-20")).toBe(9000);
  });

  it("takes from a window only the records that start in it: one from outside it changes nothing", () => {
    // Arrange: a record of 100 steps at 09:00, stored with its own window.
    const B = 600 * 60;
    const walk = at(WATCH, B - 3600, 600, 100);
    const store = feed(memoryStore(), [walk], [T0, T0 + 86_400]);

    // Act: the answer for the window from 10:00 on also holds that record, with 20 steps, and
    // one that starts after the window's end.
    const stale = recount(walk, 20);
    const ahead = at(WATCH, 86_400 + 60, 600, 55);
    stepsJob.handle(store, [stale, ahead], T0 + B, T0 + 86_400);

    // Assert: the record keeps the count its own window gave it, and the other one waits for
    // its own window.
    expect(store.raw("steps").map((r) => r.v)).toEqual([100]);
    expect(state(store)).toEqual(truth([walk]));
  });

  it("gives the same totals for two records of one source and time with other zones, whatever their order", () => {
    // Arrange: 23:30 UTC, written twice by one source with the same count: once with no
    // offset (the 19th) and once with one hour (the 20th).
    const zoned = (off: string, count: number): DataPoint => ({
      dataSource: PHONE,
      steps: {
        count: String(count),
        interval: { startTime: iso(T0 + 84_600), endTime: iso(T0 + 85_200), startUtcOffset: off },
      },
    });
    const [utc, plusOne] = [zoned("0s", 400), zoned("3600s", 400)];

    // Act
    const one = merge([utc, plusOne]);
    const other = merge([plusOne, utc]);

    // Assert: one record is kept, the same one both times, so the day it counts for is the same.
    expect(rawSteps([utc, plusOne])).toEqual(rawSteps([plusOne, utc]));
    expect(one).toEqual(other);
    expect(one.totals).toHaveLength(1);
    // A larger count still wins over the zone.
    expect(merge([utc, zoned("3600s", 401)]).totals).toEqual([{ date: "2026-11-20", v: 401 }]);
    expect(merge([zoned("3600s", 401), utc]).totals).toEqual([{ date: "2026-11-20", v: 401 }]);
    // And through the store, in either order of the answer.
    const a = feed(memoryStore(), [utc, plusOne], [T0, T0 + 86_400]);
    const b = feed(memoryStore(), [plusOne, utc], [T0, T0 + 86_400]);
    expect(state(a)).toEqual(state(b));
  });

  it("finds both of them through the sync, which reads the last two days again each round", async () => {
    // Arrange: a first round up to 12:00 of the second day. Then a 75-step record from six hours
    // before that moment and a whole-day total from twelve hours before it come late.
    const c = 36 * 3600;
    const early = [at(WATCH, c - 7 * 3600, 3600, 500)];
    const world = [...early];
    const store = memoryStore();
    const syncer = new Syncer(store, new RecordsApi(world) as unknown as HealthClient);
    await syncer.runAll({ now: T0 + c, firstDays: 5, only: ["steps"] });
    expect(state(store)).toEqual(truth(early));

    // Act: the next round, a quarter of an hour later.
    world.push(at(PHONE, c - 6 * 3600, 60, 75), at(WHOOP, c - 12 * 3600, 20 * 3600, 9000));
    await syncer.runAll({ now: T0 + c + 900, firstDays: 5, only: ["steps"] });

    // Assert
    expect(state(store)).toEqual(truth(world));
    expect(store.spans("steps").some((s) => s.v === 75)).toBe(true);
    expect(store.rollups("steps").get("2026-11-20")).toBe(9000);
  });

  it("keeps the larger of two whole-day totals that start at the same moment, whichever comes first", () => {
    const big = at(WHOOP, 5760, 20 * 3600, 9000);
    const small = at(WHOOP, 5760, 21 * 3600, 8000);
    expect(merge([big, small]).dayTotals.map((t) => t.v)).toEqual([9000]);
    expect(merge([small, big]).dayTotals.map((t) => t.v)).toEqual([9000]);
    const store = feed(memoryStore(), [big, small], [T0, T0 + 86_400]);
    expect(store.spans("steps-day-total").map((t) => t.v)).toEqual([9000]);
    expect([...store.rollups("steps")]).toEqual([["2026-11-19", 9000]]);
    // Both records are kept raw: which of them counts is decided when the totals are made.
    expect(store.raw("steps").map((r) => r.v)).toEqual([9000, 8000]);
  });

  it("picks one of the whole-day totals of a moment by a fixed rule when their counts are the same", () => {
    // The same count from the same moment: the longer total is kept. The same length too, from
    // an app and from a watch: the more trusted source is kept. Never the order of the answer.
    const short = at(WHOOP, 5760, 20 * 3600, 9000);
    const long = at(WHOOP, 5760, 21 * 3600, 9000);
    const zoned = (p: DataPoint): DataPoint => {
      const steps = p.steps as { interval: object };
      return { ...p, steps: { ...steps, interval: { ...steps.interval, startUtcOffset: "3600s" } } };
    };
    const watch = zoned(at(WATCH, 5760, 21 * 3600, 9000));
    for (const order of [
      [short, long, watch],
      [watch, long, short],
      [long, watch, short],
    ])
      expect(merge(order).dayTotals).toEqual([
        { start: T0 + 5760, end: T0 + 5760 + 21 * 3600, off: 3600, v: 9000, src: "day-total" },
      ]);
    expect(merge([long, short]).dayTotals[0]?.end).toBe(T0 + 5760 + 21 * 3600);
  });
});
