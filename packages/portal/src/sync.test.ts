import { DEFAULT_PROFILE } from "@dincharya/engine";
import { type DataPoint, type DataType, LoginRequired } from "@dincharya/google-health";
import type { Store } from "@dincharya/store";
import { beforeEach, describe, expect, it } from "vitest";
import { accountOf, setAccount } from "./account.ts";
import { loadDataSet } from "./dataset.ts";
import { accountIdOf, JOBS, Syncer, syncDue } from "./sync.ts";
import { AccountApi, contents, DAY, FakeApi, iso, memoryStore, memoryStoreWithDump } from "./testing.ts";

const NOW = Date.parse("2026-11-27T12:00:00Z") / 1000;

describe("sync", () => {
  let store: Store;
  let api: FakeApi;
  let syncer: Syncer;
  beforeEach(() => {
    store = memoryStore();
    api = new FakeApi();
    syncer = new Syncer(store, api);
  });

  it("is due by the wall clock, so a sync missed while the Mac slept runs on waking", () => {
    const t0 = Date.parse("2026-11-27T22:00:00Z");
    expect(syncDue(0, t0, 15)).toBe(true);
    expect(syncDue(t0, t0 + 14 * 60_000, 15)).toBe(false);
    expect(syncDue(t0, t0 + 15 * 60_000, 15)).toBe(true);
    // Eight hours of sleep later, the first check after waking finds it due.
    expect(syncDue(t0, t0 + 8 * 3_600_000, 15)).toBe(true);
  });

  it("covers every data type the engine reads, heart rate last", () => {
    expect(JOBS.map((j) => j.dt.name)).toEqual([
      "heart-rate-variability",
      "steps",
      "distance",
      "sleep",
      "exercise",
      "weight",
      "body-fat",
      "daily-resting-heart-rate",
      "daily-heart-rate-variability",
      "daily-respiratory-rate",
      "daily-oxygen-saturation",
      "daily-sleep-temperature-derivations",
      "daily-vo2-max",
      "daily-heart-rate-zones",
      "heart-rate",
    ]);
    // Steps are listed raw and merged by the portal; see steps.ts.
    expect(JOBS.filter((j) => j.method === "reconcile").map((j) => j.dt.name)).toEqual([
      "distance",
      "sleep",
      "heart-rate",
    ]);
  });

  it("stores each type in its shape and builds per-minute heart rate", async () => {
    const p = await syncer.run({ now: NOW, firstDays: 3 });
    expect(p.errors).toEqual({});
    expect(p.running).toBe(false);
    expect(p.more).toBe(false);
    expect(store.samples("heart-rate")).toHaveLength(9);
    expect(store.minutes()).toHaveLength(3);
    expect(store.minutes()[0]).toMatchObject({ bpm: 61, n: 3 });
    expect(store.spans("steps")[0]).toMatchObject({ v: 90, src: "merged" });
    expect(store.spans("distance")[0]?.v).toBeCloseTo(70);
    expect(store.samples("weight")[0]).toMatchObject({ v: 74, src: "FITBIT" });
    expect(store.points("sleep")).toHaveLength(3);
    expect(store.points("exercise")[0]?.key).toMatch(/^users\/111\/dataTypes\/exercise\//);
    expect(store.points("daily-resting-heart-rate")[0]?.key).toMatch(/^2026-11-\d\d\|FITBIT$/);
    expect(store.rollups("steps").size).toBeGreaterThan(0);
    expect([...store.rollups("distance").values()][0]).toBe(6000);
    expect([...store.rollups("active-zone-minutes").values()][0]).toBe(20);
    expect(store.points("daily-heart-rate-zones")).toHaveLength(3);
    expect(store.syncState("steps")?.synced_to).toBe(NOW);
    expect(store.get<{ finishedAt: number }>("lastSync")?.finishedAt).toBeGreaterThan(0);
  });

  it("re-reads two days on the next run without duplicating anything", async () => {
    await syncer.run({ now: NOW, firstDays: 3 });
    const before = {
      hr: store.samples("heart-rate").length,
      steps: store.spans("steps").length,
      sleep: store.points("sleep").length,
    };
    api.calls = [];
    await syncer.run({ now: NOW + 3600, firstDays: 3 });
    const steps = api.calls.find((c) => c.type === "steps");
    // Steps are asked for as every other type: the window, and nothing around it.
    expect(steps?.start).toBe(NOW - 2 * DAY - ((NOW - 2 * DAY) % 60));
    expect(steps?.end).toBe(NOW + 3600);
    expect(steps?.method).toBe("list");
    expect({
      hr: store.samples("heart-rate").length,
      steps: store.spans("steps").length,
      sleep: store.points("sleep").length,
    }).toEqual(before);
  });

  it("re-reads two weeks once a day, for a tracker that was away from its phone", async () => {
    // Arrange: a first round, then one on each of the next two days.
    await syncer.run({ now: NOW, firstDays: 30 });
    const read = (type: string) => (NOW + DAY - (api.calls.find((c) => c.type === type)?.start ?? 0)) / DAY;

    // Act and assert: the round of the next day looks back further, heart rate for one week.
    api.calls = [];
    await syncer.run({ now: NOW + DAY });
    expect([read("sleep"), read("steps"), read("exercise"), read("heart-rate")]).toEqual([15, 15, 15, 8]);
    // The next round of the same day is a short one again.
    api.calls = [];
    await syncer.run({ now: NOW + DAY + 3600 });
    expect([read("sleep"), read("heart-rate")]).toEqual([2, 2]);
  });

  it("goes on with the longer read when a tick ends right after it began", async () => {
    // Arrange: a day after the first round. The time of the first tick is up as soon as the round
    // has its place, before anything was read.
    await syncer.run({ now: NOW, firstDays: 30, only: ["sleep"] });
    api.calls = [];
    let slow = true;
    const placed = () => store.get<{ cursor: object }>("syncRound")?.cursor ?? {};
    const ticks = new Syncer(store, api, {
      clock: () => (NOW + DAY) * 1000 + (slow && "sleep" in placed() ? 60_000 : 0),
    });

    // Act
    const first = await ticks.run({ now: NOW + DAY, only: ["sleep"] });
    expect([first.more, api.calls]).toEqual([true, []]);
    slow = false;
    await ticks.run({ only: ["sleep"] });

    // Assert
    expect((NOW + DAY - (api.calls[0]?.start ?? 0)) / DAY).toBe(15);
  });

  it("drops a workout and a weigh-in that were deleted at Google", async () => {
    // Arrange
    await syncer.run({ now: NOW, firstDays: 3 });
    expect([store.points("exercise").length, store.samples("weight").length]).toEqual([3, 3]);
    const days = [store.points("exercise"), store.samples("weight"), store.samples("body-fat")];
    expect(days.map((d) => d.length)).toEqual([3, 3, 3]);

    // Act: Google has none of the three types for the last two days.
    const points = api.points.bind(api);
    api.points = (dt, start, end, opts) =>
      ["exercise", "weight", "body-fat"].includes(dt.name)
        ? (async function* () {})()
        : points(dt, start, end, opts);
    await syncer.run({ now: NOW + 3600 });

    // Assert: what lies in the days that were read again is gone, and what is older stays.
    const old = NOW - 2 * DAY;
    expect(store.points("exercise").every((p) => p.ts < old)).toBe(true);
    expect([...store.samples("weight"), ...store.samples("body-fat")].every((s) => s.t < old)).toBe(true);
    expect(store.points("exercise").length).toBeGreaterThan(0);
  });

  it("drops a daily value, an HRV reading and a total that Google does not have any more", async () => {
    // Arrange
    await syncer.run({ now: NOW, firstDays: 5 });
    const held = () => ({
      rhr: store.points("daily-resting-heart-rate").map((p) => p.ts),
      hrv: store.samples("heart-rate-variability").map((s) => s.t),
      km: [...store.rollups("distance").keys()],
    });
    const before = held();

    // Act: an hour later Google has none of the three for the days that are read again.
    const points = api.points.bind(api);
    const gone = ["daily-resting-heart-rate", "heart-rate-variability"];
    api.points = (dt, start, end, opts) =>
      gone.includes(dt.name) ? (async function* () {})() : points(dt, start, end, opts);
    api.dailyRollUp = async () => ({});
    await syncer.run({ now: NOW + 3600 });

    // Assert: what is older than two days stays; the totals are read two weeks back.
    const old = NOW - 2 * DAY;
    const { rhr, hrv, km } = held();
    expect([before.rhr.length, before.hrv.length, before.km.length]).toEqual([5, 5, 1]);
    expect(rhr).toEqual(before.rhr.filter((t) => t < old - (old % DAY)));
    expect(hrv).toEqual(before.hrv.filter((t) => t < old));
    expect([rhr.length > 0, hrv.length > 0, km]).toEqual([true, true, []]);
  });

  it("asks for the totals of the day it is where the person lives", async () => {
    // Arrange: 23:30 UTC on 27 November is already the 28th in Auckland.
    const late = Date.parse("2026-11-27T23:30:00Z") / 1000;
    const asked: unknown[] = [];
    const roll = api.dailyRollUp.bind(api);
    api.dailyRollUp = (dt, body) => {
      asked.push((body.range as { end: { date: unknown } }).end.date);
      return roll(dt, body);
    };
    store.set("profile", { timeZone: "Pacific/Auckland" });

    // Act
    await syncer.run({ now: late, firstDays: 3 });

    // Assert: the end of a range is not part of it.
    expect(asked).toEqual([
      { year: 2026, month: 11, day: 29 },
      { year: 2026, month: 11, day: 29 },
    ]);
  });

  it("records a failing type and keeps going", async () => {
    api.fail = "sleep";
    const p = await syncer.run({ now: NOW, firstDays: 2 });
    expect(p.errors).toEqual({ sleep: "HTTP 403: scope missing" });
    expect(store.syncState("sleep")).toMatchObject({ synced_to: 0, last_error: "HTTP 403: scope missing" });
    expect(p.done.weight).toBeGreaterThan(0);
    expect(p.more).toBe(false);
  });

  it("limits a run to chosen types and does not run twice at once", async () => {
    const first = syncer.run({ now: NOW, firstDays: 2, only: ["weight"] });
    const second = await syncer.run({ now: NOW, firstDays: 2 });
    expect(second.running).toBe(true);
    const p = await first;
    expect(Object.keys(p.done)).toEqual(["weight"]);
  });

  it("loads what was synced into the engine's data set", async () => {
    await syncer.run({ now: NOW, firstDays: 3 });
    const ds = loadDataSet(store, { ...DEFAULT_PROFILE }, "2026-11-27", NOW);
    expect(ds.sleeps).toHaveLength(3);
    expect(ds.workouts[0]?.type).toBe("RUNNING");
    expect(ds.workoutHr.get(ds.workouts[0]?.id ?? "")).toHaveLength(3);
    expect(ds.daily.rhr[0]).toMatchObject({ v: 56, src: "FITBIT" });
    expect(ds.stepsDaily.size).toBeGreaterThan(0);
    expect(ds.weights[0]?.v).toBe(74);
    expect(ds.workouts[0]?.tracker?.meanHr).toBe(150);
    expect(ds.trackerName).toBe("Test Band");
    expect(ds.trackerZones[0]).toMatchObject({ vigorous: 134, moderate: null });
    expect([...ds.zoneMinutesDaily.values()][0]).toBe(20);
  });

  it("names the tracker plainly when the device is not known", () => {
    const ds = loadDataSet(store, { ...DEFAULT_PROFILE }, "2026-11-27", NOW);
    expect(ds.trackerName).toBe("Your tracker");
    expect(ds.trackerZones).toEqual([]);
  });
});

describe("sync in ticks", () => {
  const FIRST = 40;

  /** Runs ticks with a small budget until the round is done; returns how many it took. */
  async function ticks(syncer: Syncer, budget: { requests?: number; ms?: number }, max = 500) {
    for (let n = 1; n <= max; n++) {
      const r = await syncer.run({ now: NOW, firstDays: FIRST, budget });
      if (!r.more) return n;
    }
    throw new Error("the round did not finish");
  }

  it("does a long first sync in many small ticks and ends with the same data as one run", async () => {
    // Arrange: one store synced in a single run, one in ticks of six requests.
    const whole = memoryStore();
    const wholeApi = new FakeApi();
    await new Syncer(whole, wholeApi).run({
      now: NOW,
      firstDays: FIRST,
      budget: { requests: Number.POSITIVE_INFINITY, ms: Number.POSITIVE_INFINITY },
    });
    const store = memoryStore();
    const api = new FakeApi();
    const syncer = new Syncer(store, api);

    // Act: the first tick stops with work left.
    const first = await syncer.run({ now: NOW, firstDays: FIRST, budget: { requests: 6 } });

    // Assert: it used its budget, says so, and the portal shows a sync under way with no finish yet.
    expect(first.more).toBe(true);
    expect(first.running).toBe(true);
    expect(api.requests).toBe(6);
    expect(syncer.progress.running).toBe(true);
    expect(store.get("lastSync")).toBeNull();
    // What is read now, and how far it is: enough for a person to know that the pages are not full yet.
    const step = syncer.progress.step;
    expect(step).toMatchObject({ of: JOBS.length + 2 });
    expect(step?.name).toBe(JOBS[(step?.n ?? 0) - 1]?.dt.name);
    expect(step?.share).toBeGreaterThan(0);
    expect(step?.share).toBeLessThan(1);
    expect(step?.upTo ?? "2026-11-27").toMatch(/^2026-\d\d-\d\d$/);

    // Act: the rest of the round.
    const n = await ticks(syncer, { requests: 6 });

    // Assert: many ticks, each inside its budget, no window read twice, the same data at the end.
    expect(n).toBeGreaterThan(5);
    expect(api.requests).toBe(wholeApi.requests);
    const windows = api.calls.map((c) => `${c.type} ${c.start}`);
    expect(new Set(windows).size).toBe(windows.length);
    expect(contents(store)).toEqual(contents(whole));
    expect(store.allSyncState()).toEqual(whole.allSyncState());
    expect(syncer.progress).toMatchObject({ running: false, errors: {} });
    expect(syncer.progress.done).toEqual(new Syncer(whole, wholeApi).progress.done);
    expect(store.get("syncRound")).toBeNull();
    expect(store.get<{ finishedAt: number }>("lastSync")?.finishedAt).toBeGreaterThan(0);
  });

  it("goes on with the round in a new process, from where the last one stopped", async () => {
    // Arrange: a round stopped after a few ticks, as when the host ends the process.
    const store = memoryStore();
    const api = new FakeApi();
    const one = new Syncer(store, api);
    for (let i = 0; i < 3; i++) await one.run({ now: NOW, firstDays: FIRST, budget: { requests: 4 } });
    const seen = api.calls.length;
    expect(seen).toBeGreaterThan(0);

    // Act: a new syncer on the same store; it is given another "now", which a round under way ignores.
    const two = new Syncer(store, api);
    expect(two.progress.running).toBe(true);
    let more = true;
    while (more) more = (await two.run({ now: NOW + 999, firstDays: 3, budget: { requests: 4 } })).more;

    // Assert: nothing read twice, and every type is read up to the round's own moment.
    const windows = api.calls.map((c) => `${c.type} ${c.start}`);
    expect(new Set(windows).size).toBe(windows.length);
    expect(store.syncState("heart-rate")?.synced_to).toBe(NOW);
    const whole = memoryStore();
    await new Syncer(whole, new FakeApi()).runAll({ now: NOW, firstDays: FIRST });
    expect(contents(store)).toEqual(contents(whole));
  });

  it("stops a tick on its time budget too", async () => {
    // Arrange: a clock that moves ten seconds each time it is read.
    const store = memoryStore();
    const api = new FakeApi();
    let t = NOW * 1000;
    const syncer = new Syncer(store, api, {
      clock: () => {
        t += 10_000;
        return t;
      },
    });

    // Act
    const r = await syncer.run({ now: NOW, firstDays: FIRST, budget: { ms: 25_000 } });

    // Assert: it stopped early with only a little done.
    expect(r.more).toBe(true);
    expect(api.requests).toBeLessThan(5);
  });

  it("runs every tick of a round with runAll", async () => {
    const store = memoryStore();
    const api = new FakeApi();
    const r = await new Syncer(store, api).runAll({ now: NOW, firstDays: FIRST, budget: { requests: 5 } });
    expect(r.more).toBe(false);
    expect(store.syncState("heart-rate")?.synced_to).toBe(NOW);
  });

  it("fails a type whose one window needs more requests than a tick may send, and finishes the round", async () => {
    // Arrange: a sleep window that takes 30 requests; a tick may send 3, and 5 more at most.
    const store = memoryStore();
    const api = new FakeApi();
    api.cost = { sleep: 30 };
    const syncer = new Syncer(store, api);

    // Act
    const n = await ticks(syncer, { requests: 3 });

    // Assert: the round ended, the type is reported, the others are complete.
    expect(n).toBeGreaterThan(1);
    expect(syncer.progress.errors).toEqual({
      sleep: "one window needs more requests than a sync tick may send",
    });
    expect(store.syncState("sleep")?.last_error).toContain("more requests");
    expect(store.points("sleep")).toEqual([]);
    expect(store.syncState("heart-rate")?.synced_to).toBe(NOW);
  });

  it("leaves a window that does not fit the rest of a tick for the next tick", async () => {
    // Arrange: a tick may send 3 requests and 5 more at most. A sleep window takes 7, and so do
    // the distance totals: each fits a tick of its own, but not the rest of one that has read before.
    const store = memoryStore();
    const api = new FakeApi();
    api.cost = { sleep: 7, "distance totals": 7 };
    const syncer = new Syncer(store, api);

    // Act
    const n = await ticks(syncer, { requests: 3 });

    // Assert: nothing failed, and the data is that of a sync in one run.
    expect(n).toBeGreaterThan(5);
    expect(syncer.progress.errors).toEqual({});
    const whole = memoryStore();
    await new Syncer(whole, new FakeApi()).runAll({ now: NOW, firstDays: FIRST });
    expect(contents(store)).toEqual(contents(whole));
    expect(store.get("rollup:distance")).toBe("2026-11-27");
  });

  it("waits with daily totals that do not fit the rest of a tick, and fails totals that fit no tick", async () => {
    // Arrange: the distance totals take more requests than a whole tick may send.
    const store = memoryStore();
    const api = new FakeApi();
    api.cost = { "distance totals": 200 };
    const syncer = new Syncer(store, api);

    // Act: a first tick reads every type and comes to the totals with requests already used.
    const first = await syncer.run({ now: NOW, firstDays: 3, budget: { requests: 100 } });
    // The next tick meets them first thing.
    const second = await syncer.run({ budget: { requests: 100 } });

    // Assert: the first tick left them for later; the second saw that no tick can do them and
    // went on to the totals after them.
    expect(first.more).toBe(true);
    expect(first.errors).toEqual({});
    const last = second.more ? await syncer.runAll({ budget: { requests: 100 } }) : second;
    expect(last.more).toBe(false);
    expect(second.errors).toEqual({
      "distance totals": "one window needs more requests than a sync tick may send",
    });
    expect([...store.rollups("active-zone-minutes").values()][0]).toBe(20);
  });

  it("records failing daily totals and still finishes the round", async () => {
    const store = memoryStore();
    const api = new FakeApi();
    api.fail = "distance totals";
    const r = await new Syncer(store, api).runAll({ now: NOW, firstDays: 3 });
    expect(r.more).toBe(false);
    expect(r.errors).toEqual({ "distance totals": "HTTP 403: scope missing" });
    expect(store.rollups("distance").size).toBe(0);
    expect([...store.rollups("active-zone-minutes").values()][0]).toBe(20);
    // The next round asks for them again.
    api.fail = null;
    expect((await new Syncer(store, api).runAll({ now: NOW + 60, firstDays: 3 })).errors).toEqual({});
    expect(store.rollups("distance").size).toBeGreaterThan(0);
  });

  it("gives up a round that is older than two hours and starts a new one", async () => {
    // Arrange: a round left half done.
    const store = memoryStore();
    const api = new FakeApi();
    let t = NOW * 1000;
    const syncer = new Syncer(store, api, { clock: () => t });
    await syncer.run({ now: NOW, firstDays: FIRST, budget: { requests: 3 } });
    expect(store.get<{ now: number }>("syncRound")?.now).toBe(NOW);

    // Act: three hours later the next tick comes.
    t += 3 * 3_600_000;
    await syncer.run({ budget: { requests: 3 } });

    // Assert: the round reads up to the new moment.
    expect(store.get<{ now: number }>("syncRound")?.now).toBe(NOW + 3 * 3600);
  });

  it("records a store failure in one type like any failing job, and reads that type again next round", async () => {
    // Arrange: a store whose heart-rate minutes cannot be written once.
    const store = memoryStore();
    const syncer = new Syncer(store, new FakeApi());
    const real = store.putMinutes.bind(store);
    let failed = false;
    store.putMinutes = (...args: Parameters<Store["putMinutes"]>) => {
      if (!failed) {
        failed = true;
        throw new Error("disk full");
      }
      real(...args);
    };

    // Act
    const r = await syncer.run({ now: NOW, firstDays: 3 });

    // Assert: the round ends with the type reported; the next round reads it and succeeds.
    expect(r.errors).toEqual({ "heart-rate": "disk full" });
    expect(r.more).toBe(false);
    const again = await syncer.run({ now: NOW + 60, firstDays: 3 });
    expect(again.errors).toEqual({});
    expect(store.minutes().length).toBeGreaterThan(0);
  });

  it("records a type's failure and goes on, when a window could not be saved with the round's place", async () => {
    // Arrange: the round's place cannot be saved once, at the end of the first sleep window.
    const store = memoryStore();
    const syncer = new Syncer(store, new FakeApi());
    const real = store.set.bind(store);
    let failed = false;
    store.set = (key: string, value: unknown) => {
      if (key === "syncRound" && !failed && "sleep" in (value as { cursor: object }).cursor) {
        failed = true;
        throw new Error("disk full");
      }
      real(key, value);
    };

    // Act
    const r = await syncer.run({ now: NOW, firstDays: 3 });

    // Assert: nothing of that window is stored. The round names the failure and reads the
    // other types to its end: the syncer can still write the round after a write that failed.
    expect(failed).toBe(true);
    expect(r).toMatchObject({ more: false, errors: { sleep: "disk full" } });
    expect(store.points("sleep")).toEqual([]);
    expect(store.syncState("heart-rate")?.synced_to).toBe(NOW);
    expect(store.get("syncRound")).toBeNull();
  });

  it("keeps the round open when a tick itself breaks, so the next tick goes on with it", async () => {
    // Arrange: the round's own state cannot be saved once, between two steps of a tick.
    const store = memoryStore();
    const api = new FakeApi();
    const syncer = new Syncer(store, api);
    const real = store.set.bind(store);
    let failed = false;
    store.set = (key: string, value: unknown) => {
      // The save that follows the first finished type, between two types.
      if (key === "syncRound" && !failed && (value as { closed: string[] }).closed.length === 1) {
        failed = true;
        throw new Error("storage reset");
      }
      real(key, value);
    };

    // Act
    await expect(syncer.run({ now: NOW, firstDays: FIRST })).rejects.toThrow("storage reset");

    // Assert: not marked as finished, and a later tick completes the same round.
    expect(store.get("lastSync")).toBeNull();
    expect(store.get<{ now: number }>("syncRound")?.now).toBe(NOW);
    const r = await syncer.runAll({ now: NOW + 500, firstDays: FIRST });
    expect(r.more).toBe(false);
    expect(store.syncState("heart-rate")?.synced_to).toBe(NOW);
    const whole = memoryStore();
    await new Syncer(whole, new FakeApi()).runAll({ now: NOW, firstDays: FIRST });
    expect(contents(store)).toEqual(contents(whole));
  });
});

/** A stand-in for the Google Health client that names its sleep records with a user id. */
class NamedApi {
  user: string | null = "111";
  fail = false;
  /** The one type that has records; sleep unless a test says otherwise. */
  only = "sleep";
  requests = 0;
  /** Every request for records: its type and the start of its window. */
  asks: Array<{ type: string; start: number }> = [];
  totals: Array<{ type: string; from: string }> = [];
  /** Called at each request for records, before its answer: a test can change the world here. */
  onAsk: ((type: string, start: number) => void) | null = null;
  /** When set, a request for records waits for it before it answers. */
  hold: ((type: string) => Promise<void>) | null = null;
  /** Called at each request for daily totals. */
  onTotals: (() => void) | null = null;
  /** More records for one answer, each with the account it names. */
  also: string[] = [];
  async *points(dt: DataType, start: number, end: number): AsyncGenerator<DataPoint> {
    this.requests++;
    this.asks.push({ type: dt.name, start });
    await this.hold?.(dt.name);
    this.onAsk?.(dt.name, start);
    if (this.fail) throw new Error("network down");
    if (dt.name !== this.only) return;
    const t = (s: number) => `${new Date(s * 1000).toISOString().slice(0, 19)}Z`;
    const night = (user: string | null, n: number) => ({
      ...(user ? { dataPointName: `users/${user}/dataTypes/sleep/dataPoints/${end}-${n}` } : {}),
      sleep: {
        interval: {
          startTime: t(end - 30_000 - n * 86_400),
          endTime: t(end - 3_600 - n * 60),
          startUtcOffset: "0s",
          endUtcOffset: "0s",
        },
        summary: { minutesAsleep: "400" },
      },
    });
    yield night(this.user, 0);
    for (const [i, user] of this.also.entries()) yield night(user, i + 1);
  }
  async dailyRollUp(dt: DataType, body: Record<string, unknown>) {
    this.requests++;
    const d = (body.range as { start: { date: { year: number; month: number; day: number } } }).start.date;
    this.totals.push({
      type: dt.name,
      from: `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`,
    });
    this.onTotals?.();
    return {};
  }
}

describe("a round and the sign-in it reads for", () => {
  let store: Store;
  let api: NamedApi;
  let syncer: Syncer;
  let connected: boolean;
  /** A new sign-in, as LoginFlow leaves the store: another generation, no record id yet. */
  const signIn = (gen: string, sub = "sub-1") => setAccount(store, { sub, gen, recordId: null });
  beforeEach(() => {
    store = memoryStore();
    api = new NamedApi();
    connected = true;
    syncer = new Syncer(store, api, { connected: () => connected });
  });

  it("reads the account id from a record's name", () => {
    expect(accountIdOf({ name: "users/2049/dataTypes/exercise/dataPoints/9" })).toBe("2049");
    expect(accountIdOf({ dataPointName: "users/77/dataTypes/sleep/dataPoints/1" })).toBe("77");
    expect(accountIdOf({ name: "sleep/123" })).toBeNull();
    expect(accountIdOf({})).toBeNull();
    // The id is the whole path segment after "users/", whatever characters it has.
    expect(accountIdOf({ name: "users/abc-DEF_9.x/dataTypes/steps/dataPoints/1" })).toBe("abc-DEF_9.x");
    expect(accountIdOf({ name: "users/me" })).toBe("me");
    // A name with "users/" and nothing after it names an account that cannot be told.
    expect(accountIdOf({ name: "users//dataTypes/steps/dataPoints/1" })).toBe("");
    expect(accountIdOf({ dataPointName: "users/" })).toBe("");
  });

  it("sees two accounts whose ids are not numbers, and refuses a record whose account id is empty", async () => {
    // A first window whose record has "users/" and no id: refused, and no id is noted.
    api.user = "/";
    const noId = await syncer.runAll({ now: NOW - 60, firstDays: 3 });
    expect(Object.keys(noId.errors)).toEqual(["account"]);
    expect(store.points("sleep")).toEqual([]);
    expect(accountOf(store).recordId).toBeNull();

    // Arrange: a first window with records of "abc-1" and "abc-2".
    api.user = "abc-1";
    api.also = ["abc-2"];

    // Act
    const mixed = await syncer.runAll({ now: NOW, firstDays: 3 });

    // Assert: refused as any window with two accounts.
    expect(Object.keys(mixed.errors)).toEqual(["account"]);
    expect(store.points("sleep")).toEqual([]);

    // Act: one account, then a record whose name has "users/" with no id.
    api.also = [];
    expect((await syncer.runAll({ now: NOW + 60, firstDays: 3 })).errors).toEqual({});
    expect(accountOf(store).recordId).toBe("abc-1");
    api.also = ["/"];
    const empty = await syncer.runAll({ now: NOW + 120, firstDays: 3 });

    // Assert
    expect(Object.keys(empty.errors)).toEqual(["account"]);
    expect(store.points("sleep")).toHaveLength(1);
  });

  it("keeps the first record id of a sign-in, in the transaction of the window that held it", async () => {
    // Arrange: the first window that holds a record cannot be stored once.
    signIn("g1");
    const real = store.replacePoints.bind(store);
    let failed = false;
    store.replacePoints = (...args: Parameters<Store["replacePoints"]>) => {
      if (!failed && args[3].length) {
        failed = true;
        throw new Error("disk full");
      }
      real(...args);
    };

    // Act: a round in which that window fails, then one in which it is stored.
    const first = await syncer.runAll({ now: NOW, firstDays: 3 });
    const between = accountOf(store);
    await syncer.runAll({ now: NOW + 60, firstDays: 3 });

    // Assert: the id came into the store with its window, not before it.
    expect(first.errors).toEqual({ sleep: "disk full" });
    expect(between).toEqual({ sub: "sub-1", gen: "g1", recordId: null });
    expect(accountOf(store)).toEqual({ sub: "sub-1", gen: "g1", recordId: "111" });
    expect(store.points("sleep")).toHaveLength(1);
  });

  it("refuses a whole window that holds a record of another account, ends the round, and clears nothing", async () => {
    // Arrange: a history of account 111.
    signIn("g1");
    await syncer.runAll({ now: NOW, firstDays: 3 });
    const before = { sleep: store.points("sleep"), cursor: store.syncState("sleep")?.synced_to };
    expect(before.sleep).toHaveLength(1);

    // Act: the next answer holds a record of 111 and one of 222.
    api.also = ["222"];
    const asked = api.asks.length;
    const r = await syncer.runAll({ now: NOW + 3600, firstDays: 3 });

    // Assert: nothing of that window is stored, its cursor has not moved, and the round ended
    // there with the one error a person can act on. The history is as it was.
    expect(r.more).toBe(false);
    expect(Object.keys(r.errors)).toEqual(["account"]);
    expect(r.errors.account).toContain("Sign in again");
    expect(store.points("sleep")).toEqual(before.sleep);
    expect(store.syncState("sleep")).toMatchObject({
      synced_to: before.cursor,
      last_error: r.errors.account,
    });
    expect(api.asks.slice(asked).map((a) => a.type)).toEqual([
      "heart-rate-variability",
      "steps",
      "distance",
      "sleep",
    ]);
    expect(accountOf(store).recordId).toBe("111");
    expect(store.get<{ errors: object }>("lastSync")?.errors).toEqual(r.errors);

    // The same answer is refused in every round, until the person signs in again: then the
    // first id of the new sign-in is taken, and the history is still there.
    expect((await syncer.runAll({ now: NOW + 7200, firstDays: 3 })).errors.account).toBeDefined();
    signIn("g2");
    api.user = "222";
    api.also = [];
    const from = api.asks.length;
    expect((await syncer.runAll({ now: NOW + 9000, firstDays: 3 })).errors).toEqual({});
    expect(accountOf(store).recordId).toBe("222");
    // Sleep is read on from its cursor, two days back: nothing was cleared.
    expect(api.asks.slice(from).find((a) => a.type === "sleep")?.start).toBe(NOW - 2 * DAY);
  });

  it("refuses a first window too when its records name two accounts", async () => {
    api.also = ["222"];
    const r = await syncer.runAll({ now: NOW, firstDays: 3 });
    expect(Object.keys(r.errors)).toEqual(["account"]);
    expect(store.points("sleep")).toEqual([]);
    expect(accountOf(store).recordId).toBeNull();
  });

  it("takes readings that name no account: the sign-in says whose they are", async () => {
    api.user = null;
    const r = await syncer.runAll({ now: NOW, firstDays: 3 });
    expect(r.errors).toEqual({});
    expect(store.points("sleep")).toHaveLength(1);
    expect(accountOf(store).recordId).toBeNull();
    // A failing API is reported per type.
    api.fail = true;
    expect((await syncer.runAll({ now: NOW + 60, firstDays: 3 })).errors.sleep).toBe("network down");
  });

  it("writes nothing more once the store is of another sign-in, and reads for the new one next", async () => {
    // Arrange: a history; the next round is in the middle of its sleep window when the person
    // signs in again.
    signIn("g1");
    await syncer.runAll({ now: NOW, firstDays: 3 });
    const before = { last: store.get("lastSync"), state: store.allSyncState(), sleep: store.points("sleep") };
    api.onAsk = (type) => {
      if (type === "sleep") signIn("g2");
    };

    // Act
    const r = await syncer.run({ now: NOW + 3600, firstDays: 3 });

    // Assert: the old round stopped at that window. Its place is still in the store, where
    // the sign-in itself would have dropped it, but it is not gone on with.
    const types = (from: number) => api.asks.slice(from).map((a) => a.type);
    expect(r).toMatchObject({ more: true, running: false, errors: {} });
    expect(types(-1)).toEqual(["sleep"]);
    expect(store.points("sleep")).toEqual(before.sleep);
    expect(store.get("lastSync")).toEqual(before.last);
    expect(store.syncState("sleep")).toEqual(before.state.find((x) => x.dtype === "sleep"));
    api.onAsk = null;
    const asked = api.asks.length;
    const next = await syncer.runAll({ now: NOW + 4000, firstDays: 3 });
    expect(next.errors).toEqual({});
    expect(types(asked)[0]).toBe("heart-rate-variability");
    expect(store.syncState("sleep")?.synced_to).toBe(NOW + 4000);
  });

  it("ends quietly too when the sign-in changes while daily totals are read, or at the very end", async () => {
    // Arrange
    signIn("g1");
    await syncer.runAll({ now: NOW, firstDays: 3 });
    const before = { totals: store.get("rollup:distance"), last: store.get("lastSync") };
    api.onTotals = () => signIn("g2");

    // Act: during the first totals.
    const r = await syncer.run({ now: NOW + 3600, firstDays: 3 });

    // Assert
    expect(r).toMatchObject({ more: true, errors: {} });
    expect({ totals: store.get("rollup:distance"), last: store.get("lastSync") }).toEqual(before);

    // Act: during the last request of a round, so that only "last sync" is left to write.
    let n = 0;
    api.onTotals = () => {
      if (++n === 2) signIn("g3");
    };
    const last = await syncer.run({ now: NOW + 7200, firstDays: 3 });

    // Assert
    expect(n).toBe(2);
    expect(last.more).toBe(true);
    expect(store.get("lastSync")).toEqual(before.last);
  });

  it("ends the round when Google refuses the login while a type is read", async () => {
    // Arrange
    await syncer.runAll({ now: NOW, firstDays: 3 });
    const asked = api.requests;
    api.onAsk = () => {
      throw new LoginRequired("Google refused the saved login. Sign in again.");
    };

    // Act
    const r = await syncer.run({ now: NOW + 3600, firstDays: 3 });

    // Assert: one request, the reason on the round, nothing else asked for.
    expect(api.requests - asked).toBe(1);
    expect(r.more).toBe(false);
    expect(r.errors).toEqual({ "heart-rate-variability": "Google refused the saved login. Sign in again." });
    expect(store.get("syncRound")).toBeNull();
    expect(store.syncState("sleep")?.synced_to).toBe(NOW);
  });

  it("ends the round when Google refuses the login while daily totals are read", async () => {
    await syncer.runAll({ now: NOW, firstDays: 3 });
    api.onTotals = () => {
      throw new LoginRequired("Google refused the saved login. Sign in again.");
    };
    const r = await syncer.run({ now: NOW + 3600, firstDays: 3 });
    expect(r.more).toBe(false);
    // The first totals name the reason; the second are not asked for.
    expect(r.errors).toEqual({ "distance totals": "Google refused the saved login. Sign in again." });
    expect(store.syncState("sleep")?.synced_to).toBe(NOW + 3600);
  });

  it("reads nothing for a person who is not connected, and closes a round that was under way", async () => {
    // Arrange: nobody is signed in.
    connected = false;
    const none = await syncer.runAll({ now: NOW, firstDays: 3 });
    expect(none.more).toBe(false);
    expect(api.requests).toBe(0);
    expect(store.get("lastSync")).toBeNull();
    // A round that stops after its first tick; then the login ends.
    connected = true;
    await syncer.run({ now: NOW, firstDays: 40, budget: { requests: 2 } });
    expect(syncer.progress.running).toBe(true);
    connected = false;
    expect(syncer.progress.running).toBe(false);
    const asked = api.requests;

    // Act
    const r = await syncer.run({ now: NOW + 60, firstDays: 40 });

    // Assert: nothing was asked, and the round is closed with the reason.
    expect(api.requests).toBe(asked);
    expect(r).toMatchObject({ more: false, running: false });
    expect(r.errors.login).toContain("sign in again");
    expect(store.get("syncRound")).toBeNull();
  });

  it("does not go on with a round that another sign-in left in the store", async () => {
    // Arrange: a round stopped after its first tick, under the first sign-in.
    signIn("g1");
    await syncer.run({ now: NOW, firstDays: 40, budget: { requests: 2 } });
    expect(store.get<{ gen: string }>("syncRound")?.gen).toBe("g1");

    // Act: the store becomes another sign-in's; the old round is still in it.
    signIn("g2");

    // Assert: it does not count as running, and the next tick starts a round of its own.
    expect(syncer.progress.running).toBe(false);
    await syncer.run({ now: NOW + 500, firstDays: 40, budget: { requests: 2 } });
    expect(store.get("syncRound")).toMatchObject({ gen: "g2", now: NOW + 500 });
  });
});

describe("two rounds of one sign-in", () => {
  it("lets a round that was replaced write nothing more", async () => {
    // Arrange: round 1 is in the middle of its sleep window; its request does not come back.
    const { store, dump } = memoryStoreWithDump();
    let ms = NOW * 1000;
    const clock = () => ms;
    const slow = new NamedApi();
    let release: () => void = () => {};
    let waiting: () => void = () => {};
    const reached = new Promise<void>((resolve) => (waiting = resolve));
    slow.hold = (type) => {
      if (type !== "sleep") return Promise.resolve();
      waiting();
      return new Promise<void>((resolve) => (release = resolve));
    };
    const first = new Syncer(store, slow, { clock }).run({ firstDays: 3 });
    await reached;

    // Act: three hours later another process takes over: its round replaces the old one and
    // finishes. Only then does the request of round 1 come back.
    ms += 3 * 3_600_000;
    const second = await new Syncer(store, new NamedApi(), { clock }).runAll({ firstDays: 3 });
    const after = dump();
    const asked = slow.requests;
    release();
    const late = await first;

    // Assert: round 2 stands. Round 1 wrote nothing, asked nothing more, and says it is not done.
    expect(second).toMatchObject({ more: false, errors: {}, startedAt: NOW + 3 * 3600 });
    expect(dump()).toEqual(after);
    expect(store.get<{ startedAt: number }>("lastSync")?.startedAt).toBe(NOW + 3 * 3600);
    expect(store.syncState("sleep")?.synced_to).toBe(NOW + 3 * 3600);
    expect(slow.requests).toBe(asked);
    expect(late.more).toBe(true);
  });

  it("lets only the first of two syncers that go on with the same round store a window", async () => {
    // Arrange: a round over three weeks of steps, saved before its first window. Two syncers
    // (two processes) go on with it. Google answers the first one late, and with other data:
    // 40 steps where the second one is told 90.
    const { store, dump } = memoryStoreWithDump();
    const AT = NOW - 20 * DAY;
    const steps = (count: number, wait: Promise<void> | null) => ({
      requests: 0,
      async *points(dt: DataType, start: number, end: number): AsyncGenerator<DataPoint> {
        this.requests++;
        if (dt.name !== "steps") return;
        if (wait && start <= AT) await wait;
        if (AT >= start && AT < end)
          yield {
            name: "users/111/dataTypes/steps/dataPoints/1",
            dataSource: { platform: "FITBIT" },
            steps: {
              count: String(count),
              interval: { startTime: iso(AT), endTime: iso(AT + 600), startUtcOffset: "0s" },
            },
          };
      },
      async dailyRollUp() {
        return {};
      },
    });
    const round = { now: NOW, firstDays: 21, only: ["steps"] };
    await new Syncer(store, steps(0, null)).run({ ...round, budget: { requests: 0 } });
    expect(store.get("syncRound")).toMatchObject({ now: NOW, cursor: {} });
    let answer: () => void = () => {};
    const slow = steps(40, new Promise<void>((resolve) => (answer = resolve)));
    const late = new Syncer(store, slow).run(round);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(slow.requests).toBe(1);

    // Act: the second syncer stores the first two windows and stops; then the late answer comes.
    const quick = await new Syncer(store, steps(90, null)).run({ ...round, budget: { requests: 2 } });
    const after = dump();
    answer();
    const lost = await late;

    // Assert: the 90 steps and the round's place stand. The late syncer wrote nothing, asked
    // for nothing more, and stopped.
    expect(quick.more).toBe(true);
    expect(store.raw("steps").map((r) => r.v)).toEqual([90]);
    expect(store.get<{ cursor: Record<string, number> }>("syncRound")?.cursor.steps).toBe(NOW - 7 * DAY);
    expect(dump()).toEqual(after);
    expect(slow.requests).toBe(1);
    expect(lost.more).toBe(true);
    // The round is finished by whoever goes on with it next.
    expect((await new Syncer(store, steps(90, null)).runAll(round)).errors).toEqual({});
    expect(store.syncState("steps")?.synced_to).toBe(NOW);
    expect(store.raw("steps").map((r) => r.v)).toEqual([90]);
  });

  it("does not open a round when the store has become another sign-in's at that very moment", async () => {
    // Arrange: between the look at the sign-in and the round's first write, another process
    // finishes a sign-in on the same store.
    const store = memoryStore();
    const api = new NamedApi();
    const syncer = new Syncer(store, api);
    const tx = store.tx.bind(store);
    let armed = true;
    store.tx = <T>(fn: () => T): T => {
      if (armed) {
        armed = false;
        setAccount(store, { sub: "sub-2", gen: "newer", recordId: null });
      }
      return tx(fn);
    };

    // Act
    const r = await syncer.run({ now: NOW, firstDays: 3 });

    // Assert: no round was saved for the old sign-in and nothing was asked; the next tick
    // opens a round for the new one.
    expect(r).toMatchObject({ more: true, running: false });
    expect(store.get("syncRound")).toBeNull();
    expect(api.requests).toBe(0);
    expect((await syncer.runAll({ now: NOW, firstDays: 3 })).errors).toEqual({});
  });

  it("never moves a cursor, the place of the daily totals or the last sync back", async () => {
    // Arrange: a round up to one hour from now.
    const store = memoryStore();
    const syncer = new Syncer(store, new NamedApi());
    await syncer.runAll({ now: NOW + 3600, firstDays: 3 });
    const before = {
      last: store.get("lastSync"),
      state: store.allSyncState().map((x) => [x.dtype, x.synced_to]),
      totals: store.get("rollup:distance"),
    };

    // Act: a round whose moment lies before that (a clock that was set back, a late process).
    const r = await syncer.runAll({ now: NOW - DAY, firstDays: 3 });

    // Assert: it ran and ended, and nothing moved back.
    expect(r.more).toBe(false);
    expect(store.get("syncRound")).toBeNull();
    expect({
      last: store.get("lastSync"),
      state: store.allSyncState().map((x) => [x.dtype, x.synced_to]),
      totals: store.get("rollup:distance"),
    }).toEqual(before);
  });
});

describe("history that appears later", () => {
  const FIRST = 30;
  const windows = (api: NamedApi, type: string, from: number) =>
    api.asks.slice(from).filter((a) => a.type === type).length;

  it("reads a type that holds nothing from the beginning again once a day, not every round", async () => {
    // Arrange: a first sync. Sleep has a record; weight has none.
    const store = memoryStore();
    const api = new NamedApi();
    const syncer = new Syncer(store, api);
    await syncer.runAll({ now: NOW, firstDays: FIRST });
    const whole = windows(api, "weight", 0);
    const wholeSleep = windows(api, "sleep", 0);
    expect(whole).toBe(1);
    expect(windows(api, "heart-rate", 0)).toBe(10);

    // Act and assert: the rounds of the next day read only the last two days again.
    let asked = api.asks.length;
    for (const later of [900, 12 * 3600, DAY - 900]) {
      await syncer.runAll({ now: NOW + later, firstDays: FIRST });
      expect(windows(api, "heart-rate", asked)).toBe(1);
      expect(api.asks.slice(asked).find((a) => a.type === "weight")?.start).toBeGreaterThan(NOW - 3 * DAY);
      asked = api.asks.length;
    }

    // Act: the first round a day after the whole read.
    await syncer.runAll({ now: NOW + DAY, firstDays: FIRST });

    // Assert: every type that holds nothing is read whole again; sleep, which holds a record, is not.
    expect(windows(api, "heart-rate", asked)).toBe(10);
    expect(api.asks.slice(asked).find((a) => a.type === "weight")?.start).toBe(NOW + DAY - FIRST * DAY);
    expect(windows(api, "sleep", asked)).toBe(1);
    expect(wholeSleep).toBe(1);
    // And then not again for a day.
    asked = api.asks.length;
    await syncer.runAll({ now: NOW + DAY + 900, firstDays: FIRST });
    expect(windows(api, "heart-rate", asked)).toBe(1);
  });

  it("does the same for daily totals that hold nothing", async () => {
    const store = memoryStore();
    const api = new NamedApi();
    const syncer = new Syncer(store, api);
    const first = (from: number) => api.totals.slice(from).find((t) => t.type === "distance")?.from;
    await syncer.runAll({ now: NOW, firstDays: FIRST });
    expect(first(0)).toBe("2026-10-28");
    let asked = api.totals.length;
    await syncer.runAll({ now: NOW + 900, firstDays: FIRST });
    // A week back from the last read, as for totals that are there.
    expect(first(asked)).toBe("2026-11-13");
    asked = api.totals.length;
    await syncer.runAll({ now: NOW + DAY, firstDays: FIRST });
    expect(first(asked)).toBe("2026-10-29");
  });

  it("does not try a whole read again in the same day when its very first request failed", async () => {
    // Arrange: a first sync; a day later the whole read of weight fails at once.
    const store = memoryStore();
    const api = new NamedApi();
    const syncer = new Syncer(store, api);
    await syncer.runAll({ now: NOW, firstDays: FIRST });
    api.onAsk = (type, start) => {
      if (type === "weight" && start < NOW - DAY * 3) throw new Error("network down");
    };
    const weight = (from: number) => api.asks.slice(from).filter((a) => a.type === "weight");
    let asked = api.asks.length;
    const failed = await syncer.runAll({ now: NOW + DAY, firstDays: FIRST });
    expect(failed.errors).toEqual({ weight: "network down" });
    expect(weight(asked).map((a) => a.start)).toEqual([NOW + DAY - FIRST * DAY]);

    // Act: the next round, a quarter of an hour later.
    asked = api.asks.length;
    const next = await syncer.runAll({ now: NOW + DAY + 900, firstDays: FIRST });

    // Assert: weight is read on from its cursor, as every day; the beginning waits for tomorrow.
    expect(next.errors).toEqual({});
    expect(weight(asked).map((a) => a.start)).toEqual([NOW - 2 * DAY]);
    asked = api.asks.length;
    await syncer.runAll({ now: NOW + 2 * DAY, firstDays: FIRST });
    expect(weight(asked)[0]?.start).toBe(NOW + 2 * DAY - FIRST * DAY);
  });

  it("goes on with a whole read that did not finish, though the type holds a record by then", async () => {
    // Arrange: a first sync of an account with no weight. Then two weights appear, 300 and 100
    // days old. The whole read of the next day stores the older one and fails after it.
    const store = memoryStore();
    const api = new AccountApi("111", {});
    const syncer = new Syncer(store, api);
    const LONG = 400;
    await syncer.runAll({ now: NOW, firstDays: LONG });
    api.has = { weight: [NOW - 300 * DAY, NOW - 100 * DAY] };
    let broken = true;
    api.onRequest = (type) => {
      const start = api.calls.at(-1)?.start ?? 0;
      api.failWith =
        broken && type === "weight" && start > NOW - 200 * DAY ? new Error("network down") : null;
    };
    const failed = await syncer.runAll({ now: NOW + DAY, firstDays: LONG });
    expect(failed.errors).toEqual({ weight: "network down" });
    expect(store.samples("weight").map((r) => r.t)).toEqual([NOW - 300 * DAY]);
    const stopped = api.calls.filter((c) => c.type === "weight").at(-1)?.start;

    // Act: the next daily attempt, with the failure gone.
    broken = false;
    const asked = api.calls.length;
    const next = await syncer.runAll({ now: NOW + 2 * DAY, firstDays: LONG });

    // Assert: it went on at the window that had failed, and found the other weight.
    expect(next.errors).toEqual({});
    expect(api.calls.slice(asked).find((c) => c.type === "weight")?.start).toBe(stopped);
    expect(store.samples("weight").map((r) => r.t)).toEqual([NOW - 300 * DAY, NOW - 100 * DAY]);
    // It has reached the end once: from now on weight is read on from its cursor, two weeks back
    // once a day.
    const then = api.calls.length;
    await syncer.runAll({ now: NOW + 3 * DAY, firstDays: LONG });
    expect(
      api.calls
        .slice(then)
        .filter((c) => c.type === "weight")
        .map((c) => c.start),
    ).toEqual([NOW - 12 * DAY]);
  });

  it("stores the daily totals of a window that comes in pages together, with the window's place", async () => {
    // Arrange: the first answer for distance has a row and names a next page; the second has one.
    const store = memoryStore();
    const pages: Array<Record<string, unknown>> = [];
    const day = (d: number, mm: string) => ({
      civilStartTime: { date: { year: 2026, month: 11, day: d } },
      distance: { millimetersSum: mm },
    });
    const api = {
      async *points(): AsyncGenerator<DataPoint> {},
      async dailyRollUp(dt: DataType, body: Record<string, unknown>) {
        if (dt.name !== "distance") return {};
        pages.push(body);
        return body.pageToken
          ? { rollupDataPoints: [day(26, "7000000")] }
          : { rollupDataPoints: [day(25, "5000000")], nextPageToken: "p2" };
      },
    };

    // Act
    const r = await new Syncer(store, api).runAll({ now: NOW, firstDays: 3 });

    // Assert: the second page was asked for with the token, and both rows are there.
    expect(r.errors).toEqual({});
    expect(pages.map((b) => b.pageToken)).toEqual([undefined, "p2"]);
    expect([...store.rollups("distance")]).toEqual([
      ["2026-11-25", 5000],
      ["2026-11-26", 7000],
    ]);
    expect(store.get("rollup:distance")).toBe("2026-11-27");
  });

  it("tries a whole read once a day whatever its result, and goes on where a failed one stopped", async () => {
    // Arrange: a first sync, 400 days in windows of 3 days for heart rate. A day later the whole
    // read of heart rate fails at its window 130 of 134.
    const store = memoryStore();
    const api = new NamedApi();
    const syncer = new Syncer(store, api);
    const LONG = 400;
    await syncer.runAll({ now: NOW, firstDays: LONG });
    let failFrom = NOW + DAY - 12 * DAY;
    api.onAsk = (type, start) => {
      if (type === "heart-rate" && start >= failFrom) throw new Error("network down");
    };
    const heart = (from: number) => api.asks.slice(from).filter((a) => a.type === "heart-rate");
    let asked = api.asks.length;
    const first = await syncer.runAll({ now: NOW + DAY, firstDays: LONG });
    expect(first.errors).toEqual({ "heart-rate": "network down" });
    // 130 windows are stored; the request for the next one fails.
    expect(heart(asked)).toHaveLength(131);
    const stopped = heart(asked).at(-1)?.start;
    expect(stopped).toBe(NOW - 9 * DAY);

    // Act and assert: the rounds of the rest of that day do not try the whole read again.
    for (const later of [900, 1800, 12 * 3600]) {
      asked = api.asks.length;
      await syncer.runAll({ now: NOW + DAY + later, firstDays: LONG });
      expect(heart(asked)).toHaveLength(1);
    }

    // Act: the next daily attempt, with the failure gone.
    failFrom = Number.POSITIVE_INFINITY;
    asked = api.asks.length;
    const next = await syncer.runAll({ now: NOW + 2 * DAY, firstDays: LONG });

    // Assert: it goes on at the window that failed, not at the beginning.
    expect(next.errors).toEqual({});
    expect(heart(asked)[0]?.start).toBe(stopped);
    expect(heart(asked).length).toBeLessThan(8);
    // A day after a whole read that finished, the next one starts at the beginning again.
    asked = api.asks.length;
    await syncer.runAll({ now: NOW + 3 * DAY, firstDays: LONG });
    expect(heart(asked)[0]?.start).toBe(NOW + 3 * DAY - LONG * DAY);
    expect(heart(asked)).toHaveLength(134);
  });
});
