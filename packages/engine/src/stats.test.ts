import { describe, expect, it } from "vitest";
import {
  benjaminiHochberg,
  incBeta,
  lag1,
  mean,
  median,
  normCdf,
  ols,
  piecewise,
  quantile,
  sd,
  tQuantile,
  tTwoSided,
  welch,
} from "./stats.ts";
import {
  addDays,
  clock,
  dateRange,
  daysBetween,
  duration,
  localDate,
  localMinute,
  weekday,
  weekStart,
  zoneOffset,
} from "./time.ts";

describe("descriptive", () => {
  it("handles empty and small inputs", () => {
    expect(mean([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(quantile([1, 2, 3, 4], 0.25)).toBeCloseTo(1.75);
    expect(sd([1])).toBeNull();
    expect(sd([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
  });

  it("maps piecewise through anchors and stays flat outside", () => {
    const a = [
      [0, 100],
      [1, 70],
      [2, 25],
    ] as const;
    expect(piecewise(-5, a)).toBe(100);
    expect(piecewise(0.5, a)).toBe(85);
    expect(piecewise(1.5, a)).toBeCloseTo(47.5);
    expect(piecewise(9, a)).toBe(25);
  });

  it("fits a straight line with its standard error", () => {
    const xs = [0, 1, 2, 3, 4];
    const fit = ols(
      xs,
      xs.map((x) => 2 + 3 * x),
    );
    expect(fit?.slope).toBeCloseTo(3);
    expect(fit?.intercept).toBeCloseTo(2);
    expect(fit?.seSlope).toBeCloseTo(0);
    expect(ols([1, 1, 1], [1, 2, 3])).toBeNull();
    expect(ols([1, 2], [1, 2])).toBeNull();
  });

  it("measures lag-1 autocorrelation", () => {
    expect(lag1([1, 2, 3, 4, 5, 6])).toBeGreaterThan(0.4);
    expect(lag1([1, -1, 1, -1, 1, -1])).toBeLessThan(-0.8);
    expect(lag1([1, 1, 1])).toBe(0);
  });
});

describe("distributions", () => {
  it("matches reference values", () => {
    expect(normCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(normCdf(-1)).toBeCloseTo(0.1587, 4);
    expect(incBeta(0.5, 2, 3)).toBeCloseTo(0.6875, 6);
    expect(tTwoSided(2.228, 10)).toBeCloseTo(0.05, 3);
    expect(tQuantile(0.025, 10)).toBeCloseTo(2.228, 2);
    expect(tQuantile(0.025, 1000)).toBeCloseTo(1.962, 2);
  });

  it("runs Welch's test and widens it for autocorrelation", () => {
    const a = [5.1, 4.9, 5.3, 5.0, 5.2, 4.8, 5.1, 5.0];
    const b = [4.1, 4.3, 3.9, 4.2, 4.0, 4.1, 4.4, 3.8];
    const plain = welch(a, b);
    const wide = welch(a, b, 0.5);
    expect(plain?.diff).toBeCloseTo(0.95, 6);
    expect(plain?.p).toBeLessThan(0.001);
    expect((wide?.hi ?? 0) - (wide?.lo ?? 0)).toBeGreaterThan((plain?.hi ?? 0) - (plain?.lo ?? 0));
    expect(welch([1], b)).toBeNull();
    expect(welch([1, 1], [1, 1])).toBeNull();
  });

  it("adjusts p-values with Benjamini-Hochberg in input order", () => {
    const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.2]);
    expect(q[0]).toBeCloseTo(0.04);
    expect(q[1]).toBeCloseTo(0.0533, 3);
    expect(q[2]).toBeCloseTo(0.0533, 3);
    expect(q[3]).toBeCloseTo(0.2);
  });
});

describe("time", () => {
  it("converts instants to local dates and minutes", () => {
    expect(localDate(86_399, 0)).toBe("1970-01-01");
    expect(localDate(86_399, 3600)).toBe("1970-01-02");
    expect(localMinute(3600 + 30 * 60, 0)).toBe(90);
    expect(localMinute(0, -3600)).toBe(1380);
  });

  it("does date arithmetic", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(daysBetween("2026-11-01", "2026-11-27")).toBe(26);
    expect(weekday("2026-11-27")).toBe(4);
    expect(weekStart("2026-11-29")).toBe("2026-11-23");
    expect(dateRange("2026-11-29", "2026-12-01")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
  });

  it("formats clocks and durations", () => {
    expect(clock(450)).toBe("07:30");
    expect(clock(1450)).toBe("00:10");
    expect(clock(-30)).toBe("23:30");
    expect(duration(446)).toBe("7 h 26 min");
    expect(duration(42)).toBe("42 min");
  });

  it("finds a zone's offset across daylight saving", () => {
    expect(zoneOffset(Date.parse("2026-07-01T12:00:00Z") / 1000, "Europe/London")).toBe(3600);
    expect(zoneOffset(Date.parse("2026-12-01T12:00:00Z") / 1000, "Europe/London")).toBe(0);
  });
});
