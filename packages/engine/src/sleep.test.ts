import { describe, expect, it } from "vitest";
import { asleepMinutes, isNap, nights, shortfall, socialJetlag, sri, timing } from "./sleep.ts";
import type { Sleep } from "./types.ts";

const T = (iso: string) => Date.parse(iso) / 1000;
const sl = (start: string, end: string, extra: Partial<Sleep> = {}): Sleep => ({
  id: start,
  start: T(start),
  end: T(end),
  startOff: 0,
  endOff: 0,
  asleepMin: null,
  nap: false,
  main: false,
  stages: [],
  ...extra,
});

describe("nights", () => {
  it("keys a night by its wake date and reads clock times in local time", () => {
    const n = nights([sl("2026-11-01T23:30:00Z", "2026-11-02T07:30:00Z", { asleepMin: 440 })]).get(
      "2026-11-02",
    );
    expect(n).toMatchObject({ asleepMin: 440, inBedMin: 480, bedMin: 690, wakeMin: 450, midMin: 930 });
    expect(n?.efficiency).toBeCloseTo(440 / 480);
  });

  it("keeps a bedtime after midnight later than one before it", () => {
    const n = nights([sl("2026-11-02T00:30:00Z", "2026-11-02T07:00:00Z")]).get("2026-11-02");
    expect(n?.bedMin).toBe(750);
    expect(n?.asleepMin).toBe(390);
  });

  it("uses the UTC offset for the date and the clock", () => {
    const n = nights([
      sl("2026-07-01T22:30:00Z", "2026-07-02T06:00:00Z", { startOff: 3600, endOff: 3600 }),
    ]).get("2026-07-02");
    expect(n).toMatchObject({ bedMin: 690, wakeMin: 420 });
  });

  it("prefers the main sleep, then the longest, and adds naps to the day", () => {
    const ns = nights([
      sl("2026-11-01T22:00:00Z", "2026-11-02T03:00:00Z"),
      sl("2026-11-02T04:00:00Z", "2026-11-02T08:00:00Z", { main: true }),
      sl("2026-11-02T13:00:00Z", "2026-11-02T13:40:00Z"),
      sl("2026-11-02T15:00:00Z", "2026-11-02T15:20:00Z", { nap: true, asleepMin: 15 }),
    ]);
    expect([...ns.keys()]).toEqual(["2026-11-02"]);
    expect(ns.get("2026-11-02")).toMatchObject({ wakeMin: 480, napMin: 55 });
    const longest = nights([
      sl("2026-11-02T04:00:00Z", "2026-11-02T06:00:00Z"),
      sl("2026-11-01T22:00:00Z", "2026-11-02T03:00:00Z"),
    ]);
    expect(longest.get("2026-11-02")?.wakeMin).toBe(180);
  });

  it("recognises naps and counts asleep time from stages", () => {
    expect(isNap(sl("2026-11-02T13:00:00Z", "2026-11-02T14:00:00Z"))).toBe(true);
    expect(isNap(sl("2026-11-02T21:00:00Z", "2026-11-02T23:00:00Z"))).toBe(false);
    expect(isNap(sl("2026-11-02T10:00:00Z", "2026-11-02T14:00:00Z"))).toBe(false);
    const staged = sl("2026-11-02T00:00:00Z", "2026-11-02T02:00:00Z", {
      stages: [
        { start: T("2026-11-02T00:00:00Z"), end: T("2026-11-02T01:00:00Z"), type: "LIGHT" },
        { start: T("2026-11-02T01:00:00Z"), end: T("2026-11-02T01:20:00Z"), type: "AWAKE" },
        { start: T("2026-11-02T01:20:00Z"), end: T("2026-11-02T02:00:00Z"), type: "DEEP" },
      ],
    });
    expect(asleepMinutes(staged)).toBe(100);
  });
});

const regular = (
  days: number,
  bed = "23:00",
  wakeH = 7,
  shiftMin: (i: number) => number = () => 0,
): Sleep[] =>
  Array.from({ length: days }, (_, i) => {
    const day = new Date(Date.UTC(2026, 10, 1 + i));
    const [h, m] = bed.split(":").map(Number) as [number, number];
    const start = day.getTime() / 1000 - 86_400 + h * 3600 + m * 60 + shiftMin(i) * 60;
    const end = day.getTime() / 1000 + wakeH * 3600 + shiftMin(i) * 60;
    return {
      id: `n${i}`,
      start,
      end,
      startOff: 0,
      endOff: 0,
      asleepMin: (end - start) / 60,
      nap: false,
      main: true,
      stages: [],
    };
  });

describe("debt and regularity", () => {
  it("sums the shortfall over 14 days and needs half the nights", () => {
    const ns = nights(regular(14));
    expect(shortfall(ns, "2026-11-14", 8)).toBeCloseTo(0);
    expect(shortfall(ns, "2026-11-14", 9)).toBeCloseTo(14);
    expect(shortfall(nights(regular(6)), "2026-11-14", 8)).toBeNull();
  });

  it("scores a perfectly regular sleeper 100 and a shifting one lower", () => {
    expect(sri(regular(14), "2026-11-14")).toBeCloseTo(100, 5);
    const shifted = sri(
      regular(14, "23:00", 7, (i) => (i % 2 ? 120 : 0)),
      "2026-11-14",
    );
    // 240 of every 1,440 minute pairs differ; the unknown tail after the last wake moves it by about a point.
    expect(Math.abs((shifted as number) - 200 * ((1440 - 240) / 1440 - 0.5))).toBeLessThan(1.5);
    expect(sri(regular(4), "2026-11-04")).toBeNull();
    expect(sri([], "2026-11-14")).toBeNull();
  });

  it("counts awake stages as awake", () => {
    const base = regular(8);
    const withWake = base.map((s, i) =>
      i % 2 ? { ...s, stages: [{ start: s.start + 3600, end: s.start + 7200, type: "AWAKE" as const }] } : s,
    );
    const v = sri(withWake, "2026-11-08", 8);
    expect(Math.abs((v as number) - 200 * ((1440 - 60) / 1440 - 0.5))).toBeLessThan(1.5);
  });

  it("measures the spread of bedtime and wake time", () => {
    const t = timing(nights(regular(8, "23:00", 7, (i) => (i % 2 ? 30 : -30))), "2026-11-08");
    expect(t?.bedSd).toBeCloseTo(32.07, 1);
    expect(t?.wakeSd).toBeCloseTo(32.07, 1);
    expect(t?.bedMean).toBeCloseTo(660);
    expect(timing(nights(regular(6)), "2026-11-06")).toBeNull();
  });

  it("measures social jetlag between workdays and free days", () => {
    // 2026-11-01 is a Sunday. Free nights (ending Sat and Sun) run 90 minutes later.
    const ss = regular(28, "23:00", 7, (i) => (i % 7 === 0 || i % 7 === 6 ? 90 : 0));
    expect(socialJetlag(nights(ss), "2026-11-28", [0, 1, 2, 3, 4])).toBeCloseTo(90);
    expect(socialJetlag(nights(regular(3)), "2026-11-03", [0, 1, 2, 3, 4])).toBeNull();
  });
});
