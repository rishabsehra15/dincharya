import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { DAY, decode, encode, MINUTE, rowCount, SAMPLE, SPAN } from "./codec.ts";
import { durableSql } from "./do.ts";
import { nodeSql, openStore } from "./node.ts";
import type { Sql } from "./sql.ts";
import { bucketRangeQuery, hasStore, SCHEMA_VERSION, Store } from "./store.ts";

/** A stand-in for a Durable Object's storage, on an in-memory SQLite: the same calls, the same results. */
function fakeDurable() {
  const db = new Database(":memory:");
  return {
    storage: {
      sql: {
        exec(query: string, ...bindings: unknown[]) {
          const st = db.prepare(query);
          if (st.reader) {
            const rows = st.all(...bindings);
            return { toArray: () => rows };
          }
          st.run(...bindings);
          return { toArray: () => [] };
        },
      },
      transactionSync<T>(fn: () => T): T {
        return db.transaction(fn)();
      },
    },
    db,
  };
}

const drivers: Array<[string, () => Sql]> = [
  ["node", () => nodeSql(":memory:")],
  ["durable object", () => durableSql(fakeDurable().storage)],
];

const T0 = Date.parse("2026-11-20T00:00:00Z") / 1000;

describe("codec", () => {
  it("keeps every number of a day's rows, with times as seconds into the day", () => {
    const day = T0 / DAY;
    const samples = [
      { t: T0 + 5, off: 3600, v: 61.25, src: "rec" },
      { t: T0 + 86_399, off: 0, v: 0.1 + 0.2, src: "rec" },
    ];
    const text = encode(SAMPLE, day, samples);
    expect(text).toBe(`[5,3600,61.25,86399,0,${0.1 + 0.2}]`);
    expect(decode(SAMPLE, day, "rec", text)).toEqual(samples);

    const spans = [{ start: T0 + 60, end: T0 + 2 * DAY, off: -18_000, v: 15_200, src: "day-total" }];
    expect(decode(SPAN, day, "day-total", encode(SPAN, day, spans))).toEqual(spans);
    const minutes = [{ t: T0 + 120, off: 0, bpm: 55.5, n: 3 }];
    expect(decode(MINUTE, day, "", encode(MINUTE, day, minutes))).toEqual(minutes);
    expect(decode(SAMPLE, day, "rec", "[]")).toEqual([]);
    // The number of rows is told from the text, in the short form and in the full one.
    expect(rowCount(SAMPLE, text)).toBe(2);
    expect(rowCount(SPAN, encode(SPAN, day, spans))).toBe(1);
    expect(
      rowCount(
        MINUTE,
        encode(MINUTE, -1, [
          { t: -0.1, off: 0, bpm: 50, n: 1 },
          { t: -0.05, off: 0, bpm: 51, n: 1 },
        ]),
      ),
    ).toBe(2);
  });
});

describe.each(drivers)("store on %s", (_name, open) => {
  it("round-trips samples, spans, points, rollups and minutes", () => {
    const s = new Store(open());
    s.putSamples("heart-rate", [
      { t: 120, off: 0, v: 60, src: "rec" },
      { t: 60, off: 0, v: 55, src: "rec" },
    ]);
    expect(s.samples("heart-rate").map((r) => r.v)).toEqual([55, 60]);
    expect(s.samples("heart-rate", 100)).toHaveLength(1);

    s.putSpans("steps", [{ start: 0, end: 60, off: 0, v: 10, src: "rec" }]);
    s.replaceSpans("steps", 0, 120, [{ start: 60, end: 120, off: 0, v: 20, src: "rec" }]);
    expect(s.spans("steps").map((r) => r.v)).toEqual([20]);

    s.putPoints("sleep", [{ key: "a", ts: 10, src: "FITBIT", json: { x: 1 } }]);
    expect(s.points<{ x: number }>("sleep")[0]?.json.x).toBe(1);
    s.replacePoints("sleep", 0, 100, []);
    expect(s.points("sleep")).toEqual([]);

    s.putRollups("steps", [{ date: "2026-11-20", v: 6001 }]);
    expect(s.rollups("steps").get("2026-11-20")).toBe(6001);

    s.putMinutes(0, 600, [{ t: 60, off: 0, bpm: 55, n: 3 }]);
    expect(s.minutes()).toEqual([{ t: 60, off: 0, bpm: 55, n: 3 }]);
  });

  it("keeps one row per source and time, across days, and reads any range", () => {
    const s = new Store(open());
    // Arrange: three days of samples from two sources, one time shared by both.
    const rows = [0, 1, 2].flatMap((d) => [
      { t: T0 + d * DAY + 10, off: 0, v: 50 + d, src: "FITBIT" },
      { t: T0 + d * DAY + 10, off: 0, v: 70 + d, src: "HEALTH_KIT" },
      { t: T0 + d * DAY + 86_390, off: 0, v: 90 + d, src: "FITBIT" },
    ]);
    s.putSamples("hrv", rows);

    // Act: the same time again replaces the value; nothing is doubled.
    s.putSamples("hrv", [{ t: T0 + 10, off: 0, v: 51, src: "FITBIT" }]);

    // Assert
    expect(s.samples("hrv")).toHaveLength(9);
    expect(s.samples("hrv", -Infinity, Infinity, "FITBIT").map((r) => r.v)).toEqual([51, 90, 51, 91, 52, 92]);
    // A range that starts and ends inside days takes exactly its rows; the end is not part of it.
    expect(s.samples("hrv", T0 + 11, T0 + DAY + 10).map((r) => r.v)).toEqual([90]);
    expect(s.samples("hrv", T0 + 10, T0 + DAY + 11, "HEALTH_KIT").map((r) => r.v)).toEqual([70, 71]);
    // Two sources at one time come in a fixed order.
    expect(s.samples("hrv", T0, T0 + 11).map((r) => r.src)).toEqual(["FITBIT", "HEALTH_KIT"]);
    expect(s.rowCounts().series).toBe(6);
    expect(s.samples("other")).toEqual([]);
  });

  it("replaces a window of one source and leaves the rest", () => {
    const s = new Store(open());
    s.putSamples("heart-rate", [
      { t: T0 - 5, off: 0, v: 1, src: "rec" },
      { t: T0 + 5, off: 0, v: 2, src: "rec" },
      { t: T0 + DAY + 5, off: 0, v: 3, src: "rec" },
      { t: T0 + 5, off: 0, v: 9, src: "other" },
    ]);

    s.replaceSamples("heart-rate", "rec", T0, T0 + DAY, [{ t: T0 + 7, off: 0, v: 4, src: "rec" }]);

    expect(s.samples("heart-rate", -Infinity, Infinity, "rec").map((r) => r.v)).toEqual([1, 4, 3]);
    expect(s.samples("heart-rate", -Infinity, Infinity, "other").map((r) => r.v)).toEqual([9]);
    // A window that ends with nothing in it removes its bucket.
    s.replaceSamples("heart-rate", "rec", T0, T0 + DAY, []);
    expect(s.samples("heart-rate", -Infinity, Infinity, "rec").map((r) => r.v)).toEqual([1, 3]);
    s.replaceSamples("heart-rate", "rec", T0 - DAY, T0 + 2 * DAY, []);
    s.replaceSamples("heart-rate", "other", T0, T0 + DAY, []);
    expect(s.rowCounts().series).toBe(0);
  });

  it("replaces spans of every source in a window and the minutes of a window", () => {
    const s = new Store(open());
    s.putSpans("steps", [
      { start: T0 + 60, end: T0 + 120, off: 0, v: 10, src: "a" },
      { start: T0 + 60, end: T0 + 120, off: 0, v: 11, src: "b" },
      { start: T0 + DAY, end: T0 + DAY + 60, off: 0, v: 12, src: "a" },
    ]);
    s.replaceSpans("steps", T0, T0 + DAY, [{ start: T0 + 90, end: T0 + 150, off: 0, v: 20, src: "merged" }]);
    expect(s.spans("steps").map((r) => [r.v, r.src, r.end - r.start])).toEqual([
      [20, "merged", 60],
      [12, "a", 60],
    ]);
    expect(s.spans("steps", T0 + DAY).map((r) => r.v)).toEqual([12]);

    s.putMinutes(T0, T0 + 2 * DAY, [
      { t: T0 + 60, off: 0, bpm: 50, n: 2 },
      { t: T0 + DAY + 60, off: 0, bpm: 51, n: 2 },
    ]);
    s.putMinutes(T0 + DAY, T0 + 2 * DAY, [{ t: T0 + DAY + 120, off: 3600, bpm: 52, n: 1 }]);
    expect(s.minutes().map((m) => m.bpm)).toEqual([50, 52]);
    expect(s.minutes(T0 + DAY)).toEqual([{ t: T0 + DAY + 120, off: 3600, bpm: 52, n: 1 }]);
  });

  it("reads back the very time that was written, for a fraction of a second on both sides of zero", () => {
    // Arrange: times whose distance from the start of their day is not an exact number.
    const s = new Store(open());
    const times = [-0.1, 0.1, -86_400.1, 86_399.9, -1e-7, 1_795_780_800.123];

    // Act: each is written twice, as two syncs of the same reading would.
    for (let round = 0; round < 2; round++) {
      s.putSamples(
        "x",
        times.map((t) => ({ t, off: 0, v: round, src: "a" })),
      );
      s.putSpans(
        "y",
        times.map((t) => ({ start: t, end: t + 0.3, off: 0, v: round, src: "a" })),
      );
      s.putMinutes(
        -200_000,
        2e9,
        times.map((t) => ({ t, off: 0, bpm: 60 + round, n: 1 })).sort((a, b) => a.t - b.t),
      );
    }

    // Assert: one row per time, with the second value, at exactly the time given.
    const sorted = [...times].sort((a, b) => a - b);
    expect(s.samples("x").map((r) => r.t)).toEqual(sorted);
    expect(s.samples("x").every((r) => r.v === 1)).toBe(true);
    expect(s.spans("y").map((r) => [r.start, r.end])).toEqual(sorted.map((t) => [t, t + 0.3]));
    expect(s.minutes().map((r) => r.t)).toEqual(sorted);
    // A window is cut at exactly the time asked for.
    s.replaceSamples("x", "a", -0.1, 0.1, []);
    expect(s.samples("x").map((r) => r.t)).toEqual(sorted.filter((t) => t < -0.1 || t >= 0.1));
  });

  it("finds the buckets of a day range by the key, for every source or for one", () => {
    // Arrange: a year of one series beside another series of the same kind.
    const sql = open();
    const s = new Store(sql);
    const rows = Array.from({ length: 400 }, (_, d) => ({
      t: T0 + d * DAY,
      off: 0,
      v: d,
      src: d % 2 ? "a" : "b",
    }));
    s.putSamples("heart-rate", rows);
    s.putSamples("weight", rows);

    // Act: the plan SQLite makes for the read of one day, with and without a source.
    const plan = (src?: string) =>
      sql
        .all<{ detail: string }>(
          `EXPLAIN QUERY PLAN ${bucketRangeQuery(src !== undefined)}`,
          ...(src === undefined ? ["sample", "heart-rate", 0, 1] : ["sample", "heart-rate", 0, 1, src]),
        )
        .map((r) => r.detail)
        .join(" | ");

    // Assert: the day range is part of the key search both times, so only that day's rows are visited.
    expect(plan()).toMatch(/SEARCH series USING PRIMARY KEY \(kind=\? AND dtype=\? AND day>\? AND day<\?\)/);
    expect(plan("a")).toMatch(
      /SEARCH series USING PRIMARY KEY \(kind=\? AND dtype=\? AND day>\? AND day<\?\)/,
    );
    expect(plan()).not.toContain("TEMP B-TREE");
    // And the read gives the day's rows of every source, or of the one asked for.
    const day = T0 + 7 * DAY;
    expect(s.samples("heart-rate", day, day + 2 * DAY).map((r) => [r.v, r.src])).toEqual([
      [7, "a"],
      [8, "b"],
    ]);
    expect(s.samples("heart-rate", day, day + 2 * DAY, "b").map((r) => r.v)).toEqual([8]);
  });

  it("gives the heart-rate minutes of a range as columns, the same numbers as the rows", () => {
    // Arrange: minutes over three days, one of them with a fraction of a second near zero.
    const s = new Store(open());
    const rows = [
      { t: -0.1, off: 0, bpm: 48.5, n: 2 },
      ...Array.from({ length: 3000 }, (_, i) => ({
        t: T0 + i * 60,
        off: i % 2 ? 3600 : -18_000,
        bpm: 50 + (i % 7) / 2,
        n: 1 + (i % 5),
      })),
    ];
    s.putMinutes(-10, T0 + 3 * DAY, rows);

    // Act
    const all = s.minuteColumns();
    const part = s.minuteColumns(T0 + 90, T0 + DAY + 61);

    // Assert
    const asRows = (c: typeof all) =>
      Array.from({ length: c.length }, (_, i) => ({ t: c.t[i], off: c.off[i], bpm: c.bpm[i], n: c.n[i] }));
    expect(all.length).toBe(3001);
    expect(asRows(all)).toEqual(s.minutes());
    expect(asRows(part)).toEqual(s.minutes(T0 + 90, T0 + DAY + 61));
    expect(part.t[0]).toBe(T0 + 120);
    expect(s.minuteColumns(5e9).length).toBe(0);
  });

  it("replaces, of the spans that start in a window, only those a rule holds for", () => {
    // Arrange: spans of two local dates that start inside one window, and one before it.
    const s = new Store(open());
    const span = (start: number, off: number, v: number) => ({
      start,
      end: start + 60,
      off,
      v,
      src: "merged",
    });
    s.putSpans("steps", [span(T0 - DAY, 0, 1), span(T0 + 100, 0, 2), span(T0 + 200, -3600, 3)]);
    s.putSpans("distance", [span(T0 + 100, 0, 99)]);
    const onThe20th = (r: { start: number; off: number }) =>
      new Date((r.start + r.off) * 1000).toISOString().startsWith("2026-11-20");

    // Act: the rows of the 20th (local) in the window are replaced.
    s.replaceSpans("steps", T0, T0 + DAY, [span(T0 + 300, 0, 20)], onThe20th);

    // Assert: the span of the 19th (local) that starts in the window stays, as does the one
    // before the window and the other type.
    expect(s.spans("steps").map((x) => x.v)).toEqual([1, 3, 20]);
    expect(s.spans("distance").map((x) => x.v)).toEqual([99]);
    // Without a rule every span that starts in the window goes.
    s.replaceSpans("steps", T0, T0 + DAY, []);
    expect(s.spans("steps").map((x) => x.v)).toEqual([1]);
  });

  it("keeps raw records by source, start and end, and replaces those that start in a window", () => {
    // Arrange: two records of one source that start together and end apart, one of another
    // source at the same time, and one before the window.
    const s = new Store(open());
    const rec = (start: number, len: number, v: number, src: string) => ({
      start,
      end: start + len,
      off: 0,
      v,
      src,
    });
    s.replaceRaw("steps", T0, T0 + DAY, [
      rec(T0 + 100, 60, 10, "1"),
      rec(T0 + 100, 600, 11, "1"),
      rec(T0 + 100, 60, 12, "2"),
    ]);
    s.replaceRaw("steps", T0 - DAY, T0, [rec(T0 - 500, 60, 5, "1")]);
    expect(s.raw("steps").map((r) => r.v)).toEqual([5, 10, 12, 11]);
    // Raw records are apart from the spans of the same type.
    expect(s.spans("steps")).toEqual([]);

    // Act: the window is read again. One record is gone, one has a new count. The answer also
    // holds a record that starts before the window and one that starts at its end, both with
    // counts of their own.
    s.replaceRaw("steps", T0, T0 + DAY, [
      rec(T0 + 100, 600, 110, "1"),
      rec(T0 - 500, 60, 50, "1"),
      rec(T0 + DAY, 60, 77, "1"),
    ]);

    // Assert: the records of the window are those of the answer that start in it. The one from
    // before it is as its own window left it, and the one after it is not taken.
    expect(s.raw("steps")).toEqual([rec(T0 - 500, 60, 5, "1"), rec(T0 + 100, 600, 110, "1")]);
    expect(s.raw("steps", T0, T0 + DAY).map((r) => r.v)).toEqual([110]);
  });

  it("keeps the same text for a day of raw records, whatever order they came in", () => {
    // Arrange: three records of one source that start at the same moment and end apart.
    const rows = [60, 600, 3600].map((len) => ({
      start: T0 + 100,
      end: T0 + 100 + len,
      off: 0,
      v: len,
      src: "1",
    }));
    const text = (order: typeof rows) => {
      const sql = open();
      new Store(sql).replaceRaw("steps", T0, T0 + DAY, order);
      return sql.all("SELECT kind, dtype, day, src, data FROM series");
    };

    // Act and assert
    const [a, b, c] = rows as [(typeof rows)[0], (typeof rows)[0], (typeof rows)[0]];
    expect(text([c, a, b])).toEqual(text([a, b, c]));
    expect(text([b, c, a])).toEqual(text([a, b, c]));
  });

  it("knows whether a type holds anything, and replaces daily totals date by date", () => {
    const s = new Store(open());
    expect([s.holds("steps"), s.holdsTotals("steps")]).toEqual([false, false]);
    s.set("profile", { name: "x" });
    s.putRecord("m1", "measurement", "2026-11-20", {});
    s.putRollups("steps", [
      { date: "2026-11-18", v: 1 },
      { date: "2026-11-19", v: 2 },
      { date: "2026-11-20", v: 3 },
      { date: "2026-11-21", v: 4 },
    ]);
    // Daily totals are asked for apart from the series and points of a type.
    expect([s.holds("steps"), s.holdsTotals("steps"), s.holdsTotals("distance")]).toEqual([
      false,
      true,
      false,
    ]);
    s.replaceRaw("steps", T0, T0 + DAY, [{ start: T0, end: T0 + 60, off: 0, v: 1, src: "1" }]);
    s.putPoints("sleep", [{ key: "a", ts: T0, src: "rec", json: {} }]);
    s.putMinutes(T0, T0 + 60, [{ t: T0, off: 0, bpm: 50, n: 1 }]);
    expect(["steps", "sleep", "heart-rate", "weight"].map((t) => s.holds(t))).toEqual([
      true,
      true,
      true,
      false,
    ]);

    // The dates from the 19th to the 20th get new totals: the 19th has none any more.
    s.replaceRollups("steps", "2026-11-19", "2026-11-20", [{ date: "2026-11-20", v: 30 }]);

    expect([...s.rollups("steps")]).toEqual([
      ["2026-11-18", 1],
      ["2026-11-20", 30],
      ["2026-11-21", 4],
    ]);
    s.clearSynced();
    expect([s.holds("steps"), s.holds("sleep"), s.holdsTotals("steps")]).toEqual([false, false, false]);
    // A window with no length and nothing to put changes nothing.
    s.replaceSamples("x", "a", 10, 10, []);
    s.putSamples("x", []);
    expect(s.holds("x")).toBe(false);
  });

  it("leaves out a value that is not a finite number", () => {
    const s = new Store(open());
    s.putSamples("weight", [
      { t: 10, off: 0, v: Number.NaN, src: "x" },
      { t: 20, off: 0, v: 74, src: "x" },
    ]);
    expect(s.samples("weight").map((r) => r.v)).toEqual([74]);
  });

  it("forgets one type, and everything synced, but keeps what was typed in", () => {
    const s = new Store(open());
    s.putSpans("steps", [{ start: T0, end: T0 + 60, off: 0, v: 10, src: "merged" }]);
    s.replaceRaw("steps", T0, T0 + DAY, [{ start: T0, end: T0 + 60, off: 0, v: 10, src: "1" }]);
    s.putSpans("distance", [{ start: T0, end: T0 + 60, off: 0, v: 8, src: "rec" }]);
    s.putRollups("steps", [{ date: "2026-11-20", v: 10 }]);
    s.setSynced("steps", T0, T0);
    s.set("rollup:steps", "2026-11-20");

    s.resetType("steps");

    expect(s.spans("steps")).toEqual([]);
    expect(s.raw("steps")).toEqual([]);
    expect(s.rollups("steps").size).toBe(0);
    expect(s.syncState("steps")).toBeNull();
    expect(s.get("rollup:steps")).toBeNull();
    expect(s.spans("distance")).toHaveLength(1);

    s.putSamples("weight", [{ t: T0, off: 0, v: 74, src: "x" }]);
    s.putPoints("sleep", [{ key: "a", ts: T0, src: "rec", json: {} }]);
    s.putMinutes(T0, T0 + 60, [{ t: T0, off: 0, bpm: 50, n: 1 }]);
    s.set("lastSync", { finishedAt: 1 });
    s.set("syncRound", { now: 1 });
    s.set("wholeRead", { weight: 1 });
    s.set("profile", { name: "x" });
    s.putRecord("m1", "measurement", "2026-11-20", { id: "m1" });

    s.clearSynced();

    expect(s.rowCounts()).toMatchObject({ series: 0, points: 0, rollups: 0, sync_state: 0, records: 1 });
    expect(s.get("lastSync")).toBeNull();
    expect(s.get("syncRound")).toBeNull();
    expect(s.get("wholeRead")).toBeNull();
    expect(s.get("profile")).toEqual({ name: "x" });
  });

  it("tracks sync state, settings and records", () => {
    const s = new Store(open());
    expect(s.syncState("steps")).toBeNull();
    s.setSyncError("steps", "HTTP 403", 5);
    expect(s.syncState("steps")).toMatchObject({ synced_to: 0, last_error: "HTTP 403" });
    s.setSynced("steps", 100, 6);
    expect(s.syncState("steps")).toMatchObject({ synced_to: 100, last_run: 6, last_error: null });
    // A cursor never moves back: an earlier place leaves it, and still notes the run.
    s.setSynced("steps", 40, 7);
    expect(s.syncState("steps")).toMatchObject({ synced_to: 100, last_run: 7, last_error: null });
    s.setSynced("steps", 140, 8);
    expect(s.syncState("steps")?.synced_to).toBe(140);
    s.resetSync();
    expect(s.allSyncState()).toEqual([]);

    expect(s.get("schema")).toBe(SCHEMA_VERSION);
    s.set("profile", { name: "x" });
    expect(s.get<{ name: string }>("profile")?.name).toBe("x");
    s.unset("profile");
    expect(s.get("profile")).toBeNull();

    s.putRecord("r1", "lab", "2026-09-10", { a: 1 });
    s.putRecord("r0", "scan", "2026-09-20", { b: 2 });
    expect(s.records<{ a: number }>("lab")).toEqual([{ a: 1 }]);
    expect(s.allRecords()).toEqual([
      { id: "r1", kind: "lab", date: "2026-09-10", json: { a: 1 } },
      { id: "r0", kind: "scan", date: "2026-09-20", json: { b: 2 } },
    ]);
    expect(s.deleteRecord("r1")).toBe(true);
    expect(s.deleteRecord("r1")).toBe(false);
  });

  it("rolls a failed transaction back and joins one that is already open", () => {
    const s = new Store(open());
    s.set("a", 1);
    expect(() =>
      s.tx(() => {
        s.set("a", 2);
        s.tx(() => s.set("b", 3));
        throw new Error("stop");
      }),
    ).toThrow("stop");
    expect(s.get("a")).toBe(1);
    expect(s.get("b")).toBeNull();
    s.tx(() => s.tx(() => s.set("b", 4)));
    expect(s.get("b")).toBe(4);
  });
});

describe("opening", () => {
  it("knows an empty database from one that holds a store, and writes nothing to find out", () => {
    const fake = fakeDurable();
    const sql = durableSql(fake.storage);
    expect(hasStore(sql)).toBe(false);
    expect(fake.db.prepare("SELECT count(*) AS n FROM sqlite_master").get()).toEqual({ n: 0 });
    new Store(sql);
    expect(hasStore(sql)).toBe(true);
  });

  it("does not write when it opens a store that is already there", () => {
    const fake = fakeDurable();
    new Store(durableSql(fake.storage));
    const before = fake.db.prepare("SELECT total_changes() AS n").get() as { n: number };
    new Store(durableSql(fake.storage));
    expect(fake.db.prepare("SELECT total_changes() AS n").get()).toEqual(before);
  });

  it("refuses a database made by a newer version", () => {
    const sql = nodeSql(":memory:");
    new Store(sql).set("schema", SCHEMA_VERSION + 1);
    expect(() => new Store(sql)).toThrow("reads up to");
  });
});

/** The tables of schema 1, as the first version of the portal made them. */
const V1 = `
CREATE TABLE samples(dtype TEXT NOT NULL, src TEXT NOT NULL, t INTEGER NOT NULL, off INTEGER NOT NULL, v REAL NOT NULL,
  PRIMARY KEY(dtype, src, t)) WITHOUT ROWID;
CREATE TABLE spans(dtype TEXT NOT NULL, src TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, off INTEGER NOT NULL, v REAL NOT NULL,
  PRIMARY KEY(dtype, src, start)) WITHOUT ROWID;
CREATE TABLE points(dtype TEXT NOT NULL, key TEXT NOT NULL, ts INTEGER NOT NULL, src TEXT NOT NULL, json TEXT NOT NULL,
  PRIMARY KEY(dtype, key)) WITHOUT ROWID;
CREATE INDEX points_ts ON points(dtype, ts);
CREATE TABLE rollups(dtype TEXT NOT NULL, date TEXT NOT NULL, v REAL NOT NULL, PRIMARY KEY(dtype, date)) WITHOUT ROWID;
CREATE TABLE hr_minute(t INTEGER PRIMARY KEY, off INTEGER NOT NULL, bpm REAL NOT NULL, n INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE sync_state(dtype TEXT PRIMARY KEY, synced_to INTEGER NOT NULL, last_run INTEGER, last_error TEXT);
CREATE TABLE kv(key TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE records(id TEXT PRIMARY KEY, kind TEXT NOT NULL, date TEXT NOT NULL, json TEXT NOT NULL);
INSERT INTO kv VALUES('schema', '1');
`;

function v1File(): { path: string; db: Database.Database } {
  const path = join(mkdtempSync(join(tmpdir(), "hp-store-")), "portal.db");
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.exec(V1);
  return { path, db };
}

describe("a store with the first layout of schema 2", () => {
  /** The first layout: the source before the day in the key, and a span kept as start and length. */
  function firstLayout() {
    const path = join(mkdtempSync(join(tmpdir(), "hp-store-")), "portal.db");
    const db = new Database(path);
    db.exec(`
      CREATE TABLE series(kind TEXT NOT NULL, dtype TEXT NOT NULL, src TEXT NOT NULL, day INTEGER NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(kind, dtype, src, day)) WITHOUT ROWID;
      CREATE TABLE points(dtype TEXT NOT NULL, key TEXT NOT NULL, ts INTEGER NOT NULL, src TEXT NOT NULL, json TEXT NOT NULL,
        PRIMARY KEY(dtype, key)) WITHOUT ROWID;
      CREATE INDEX points_ts ON points(dtype, ts);
      CREATE TABLE rollups(dtype TEXT NOT NULL, date TEXT NOT NULL, v REAL NOT NULL, PRIMARY KEY(dtype, date)) WITHOUT ROWID;
      CREATE TABLE sync_state(dtype TEXT PRIMARY KEY, synced_to INTEGER NOT NULL, last_run INTEGER, last_error TEXT);
      CREATE TABLE kv(key TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE records(id TEXT PRIMARY KEY, kind TEXT NOT NULL, date TEXT NOT NULL, json TEXT NOT NULL);
      INSERT INTO kv VALUES('schema', '2');
    `);
    const day = T0 / DAY;
    const put = db.prepare("INSERT INTO series VALUES(?, ?, ?, ?, ?)");
    // Samples and minutes: seconds into the day. Spans: seconds into the day, then the length.
    put.run("sample", "heart-rate", "rec", day, "[5,3600,61,65,3600,62]");
    put.run("sample", "heart-rate", "rec", day + 1, "[10,0,70]");
    put.run("sample", "weight", "FITBIT", day, "[100,0,74.5]");
    put.run("span", "steps", "merged", day, "[60,60,0,90,86390,30,0,12.5]");
    put.run("minute", "heart-rate", "", day, "[120,0,55.5,3]");
    db.prepare("INSERT INTO kv VALUES('profile', ?)").run(JSON.stringify({ name: "A" }));
    db.close();
    return path;
  }
  const keyOf = (path: string) => {
    const db = new Database(path, { readonly: true });
    const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'series'").get() as { sql: string })
      .sql;
    db.close();
    return /PRIMARY KEY\s*\(([^)]*)\)/.exec(sql)?.[1]?.replace(/\s+/g, "");
  };

  it("is rebuilt with the day before the source when it is opened, and reads the same rows", () => {
    // Arrange
    const path = firstLayout();
    expect(keyOf(path)).toBe("kind,dtype,src,day");

    // Act
    const s = openStore(path);

    // Assert: the rows are the ones that were written, a span with its true end.
    expect(s.samples("heart-rate")).toEqual([
      { t: T0 + 5, off: 3600, v: 61, src: "rec" },
      { t: T0 + 65, off: 3600, v: 62, src: "rec" },
      { t: T0 + DAY + 10, off: 0, v: 70, src: "rec" },
    ]);
    expect(s.samples("weight")).toEqual([{ t: T0 + 100, off: 0, v: 74.5, src: "FITBIT" }]);
    expect(s.spans("steps")).toEqual([
      { start: T0 + 60, end: T0 + 120, off: 0, v: 90, src: "merged" },
      { start: T0 + 86_390, end: T0 + 86_420, off: 0, v: 12.5, src: "merged" },
    ]);
    expect(s.minutes()).toEqual([{ t: T0 + 120, off: 0, bpm: 55.5, n: 3 }]);
    expect(s.get("profile")).toEqual({ name: "A" });
    s.close();
    // The key now has the day first, so a read of some days of every source is a key search.
    expect(keyOf(path)).toBe("kind,dtype,day,src");
    const db = new Database(path, { readonly: true });
    const plan = (
      db.prepare(`EXPLAIN QUERY PLAN ${bucketRangeQuery(false)}`).all("sample", "heart-rate", 0, 1) as Array<{
        detail: string;
      }>
    )
      .map((r) => r.detail)
      .join(" | ");
    expect(plan).toMatch(/USING PRIMARY KEY \(kind=\? AND dtype=\? AND day>\? AND day<\?\)/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'series_%'").all()).toEqual([]);
    db.close();

    // A second open changes nothing more.
    const again = openStore(path);
    expect(again.spans("steps")).toHaveLength(2);
    again.close();
    expect(keyOf(path)).toBe("kind,dtype,day,src");
  });

  it("is rebuilt also when a table is missing beside it", () => {
    // Arrange: the first layout, with the table of hand-entered records gone.
    const path = firstLayout();
    const db = new Database(path);
    db.exec("DROP TABLE records");
    db.close();

    // Act
    const s = openStore(path);

    // Assert: the missing table is made, and the series are read in their true layout: a span of
    // 30 seconds is 30 seconds long, not minus 30.
    expect(s.spans("steps")).toEqual([
      { start: T0 + 60, end: T0 + 120, off: 0, v: 90, src: "merged" },
      { start: T0 + 86_390, end: T0 + 86_420, off: 0, v: 12.5, src: "merged" },
    ]);
    expect(s.allRecords()).toEqual([]);
    s.close();
    expect(keyOf(path)).toBe("kind,dtype,day,src");
  });

  it("stays as it was when the rebuild fails", () => {
    const path = firstLayout();
    const real = nodeSql(path);
    const failing: Sql = {
      ...real,
      run: (q: string, ...p: unknown[]) => {
        if (q.startsWith("DROP TABLE series")) throw new Error("disk error");
        real.run(q, ...p);
      },
    };
    expect(() => new Store(failing)).toThrow("disk error");
    real.close?.();
    expect(keyOf(path)).toBe("kind,dtype,src,day");
    const db = new Database(path, { readonly: true });
    expect(db.prepare("SELECT count(*) AS n FROM series").get()).toEqual({ n: 5 });
    expect(db.prepare("SELECT data FROM series WHERE kind = 'span'").get()).toEqual({
      data: "[60,60,0,90,86390,30,0,12.5]",
    });
    db.close();
  });
});

describe("schema 1 to 2", () => {
  it("moves every sample, span and minute into day buckets and keeps the rest", () => {
    // Arrange: a schema 1 file with rows on both sides of midnight and two sources.
    const { path, db } = v1File();
    const sample = db.prepare("INSERT INTO samples VALUES(?, ?, ?, ?, ?)");
    const span = db.prepare("INSERT INTO spans VALUES(?, ?, ?, ?, ?, ?)");
    const minute = db.prepare("INSERT INTO hr_minute VALUES(?, ?, ?, ?)");
    for (let i = 0; i < 3000; i++)
      sample.run("heart-rate", "rec", T0 - 1500 * 40 + i * 40, 3600, 50 + (i % 40) / 3);
    sample.run("weight", "FITBIT", T0 + 100, 0, 74.25);
    sample.run("weight", "HEALTH_KIT", T0 + 100, 0, 74.5);
    for (let i = 0; i < 400; i++)
      span.run("steps", "merged", T0 - 6000 + i * 300, T0 - 6000 + i * 300 + 60, 0, i / 7);
    span.run("steps-day-total", "day-total", T0 + 5040, T0 + DAY + 7200, 0, 15_200);
    for (let i = 0; i < 2000; i++) minute.run(T0 - 60_000 + i * 60, 0, 55 + (i % 9) / 2, 3);
    db.prepare("INSERT INTO points VALUES('sleep', 'k', ?, 'rec', ?)").run(T0, JSON.stringify({ a: [1, 2] }));
    db.prepare("INSERT INTO rollups VALUES('steps', '2026-11-20', 8123.5)").run();
    db.prepare("INSERT INTO sync_state VALUES('steps', ?, ?, NULL)").run(T0, T0);
    db.prepare("INSERT INTO kv VALUES('profile', ?)").run(JSON.stringify({ name: "A" }));
    db.prepare("INSERT INTO records VALUES('m1', 'measurement', '2026-11-20', ?)").run(
      JSON.stringify({ cm: 88 }),
    );
    const before = {
      hr: db.prepare("SELECT t, off, v, src FROM samples WHERE dtype = 'heart-rate' ORDER BY t").all(),
      weight: db.prepare("SELECT t, off, v, src FROM samples WHERE dtype = 'weight' ORDER BY t, src").all(),
      steps: db
        .prepare("SELECT start, \"end\", off, v, src FROM spans WHERE dtype = 'steps' ORDER BY start")
        .all(),
      minutes: db.prepare("SELECT t, off, bpm, n FROM hr_minute ORDER BY t").all(),
    };
    db.close();

    // Act
    const s = openStore(path);

    // Assert: the same rows come back, from far fewer rows on disk.
    expect(s.samples("heart-rate")).toEqual(before.hr);
    expect(s.samples("weight")).toEqual(before.weight);
    expect(s.spans("steps")).toEqual(before.steps);
    expect(s.spans("steps-day-total")).toEqual([
      { start: T0 + 5040, end: T0 + DAY + 7200, off: 0, v: 15_200, src: "day-total" },
    ]);
    expect(s.minutes()).toEqual(before.minutes);
    expect(s.points("sleep")).toEqual([{ key: "k", ts: T0, src: "rec", json: { a: [1, 2] } }]);
    expect(s.rollups("steps").get("2026-11-20")).toBe(8123.5);
    expect(s.syncState("steps")?.synced_to).toBe(T0);
    expect(s.get("profile")).toEqual({ name: "A" });
    expect(s.records("measurement")).toEqual([{ cm: 88 }]);
    expect(s.get("schema")).toBe(2);
    // Heart rate 2 days, weight 2 sources, steps 3 days, one day total, minutes 2 days.
    expect(s.rowCounts().series).toBe(2 + 2 + 3 + 1 + 2);
    s.close();

    // The old tables are gone and a second open changes nothing.
    const again = new Database(path);
    const tables = (
      again.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY 1").all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);
    expect(tables).toEqual(["kv", "points", "records", "rollups", "series", "sync_state"]);
    again.close();
    const size = statSync(path).size;
    openStore(path).close();
    expect(statSync(path).size).toBe(size);
  });

  it("leaves the database as it was when the move fails", () => {
    // Arrange: a schema 1 file whose spans cannot be read into a bucket (the driver fails on them).
    const { path, db } = v1File();
    db.prepare("INSERT INTO samples VALUES('weight', 'x', ?, 0, 74)").run(T0);
    db.prepare("INSERT INTO spans VALUES('steps', 'merged', ?, ?, 0, 5)").run(T0, T0 + 60);
    db.close();
    const real = nodeSql(path);
    const failing: Sql = {
      ...real,
      all: (q: string, ...p: unknown[]) => {
        if (q.includes("FROM spans WHERE")) throw new Error("disk error");
        return real.all(q, ...p);
      },
    };

    // Act
    expect(() => new Store(failing)).toThrow("disk error");
    real.close?.();

    // Assert: still schema 1, with every row, and a later open migrates it.
    const check = new Database(path);
    expect(check.prepare("SELECT count(*) AS n FROM samples").get()).toEqual({ n: 1 });
    expect(check.prepare("SELECT count(*) AS n FROM spans").get()).toEqual({ n: 1 });
    expect(check.prepare("SELECT json FROM kv WHERE key = 'schema'").get()).toEqual({ json: "1" });
    expect(check.prepare("SELECT name FROM sqlite_master WHERE name = 'series'").all()).toEqual([]);
    check.close();
    const s = openStore(path);
    expect(s.samples("weight")).toHaveLength(1);
    expect(s.spans("steps")).toHaveLength(1);
    s.close();
  });
});
