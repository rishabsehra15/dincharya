import { describe, expect, it } from "vitest";
import { baseline, rollingMean, rollingMedian, windowValues } from "./baseline.ts";
import {
  bmi,
  dailyWeights,
  ewma,
  ffmi,
  goalDistance,
  goalText,
  maintenance,
  PROVISIONAL_RATE,
  project,
  provisionalRate,
  RATE_MIN_WEIGH_INS,
  rateInterval,
  rateText,
  rateValue,
  scanChange,
  TREND_GAP_DAYS,
  weighInsText,
  weightRate,
  whtr,
  withoutScanWeights,
} from "./body.ts";
import { ageOn, friendRow, stepPlateau, vo2Bucket } from "./longterm.ts";
import { labFlag, parseInBody, rangePosition } from "./records.ts";
import { addDays } from "./time.ts";
import type { BodyScan, LabResult } from "./types.ts";

const D0 = "2026-11-01";
const days = (vs: Array<number | null>, start = D0) =>
  new Map(vs.flatMap((v, i) => (v === null ? [] : [[addDays(start, i), v] as [string, number]])));

describe("baselines", () => {
  it("reads windows relative to a date", () => {
    const m = days([1, 2, 3, 4, 5]);
    expect(windowValues(m, addDays(D0, 4), -2, 0)).toEqual([3, 4, 5]);
    expect(rollingMean(m, addDays(D0, 4), 7, 3)).toBe(3);
    expect(rollingMean(m, addDays(D0, 1), 7, 3)).toBeNull();
    expect(rollingMedian(m, addDays(D0, 4), 3, 3)).toBe(4);
  });

  it("excludes the day itself and needs enough values", () => {
    const m = days([
      ...Array(14)
        .fill(null)
        .map((_, i) => (i % 2 ? 12 : 10)),
      100,
    ]);
    const b = baseline(m, addDays(D0, 14), 28, 14);
    expect(b?.mean).toBe(11);
    expect(b?.median).toBe(11);
    expect(b?.n).toBe(14);
    expect(baseline(m, addDays(D0, 13), 28, 14)).toBeNull();
  });
});

describe("weight", () => {
  it("keeps the first weigh-in of each local day", () => {
    const t = (iso: string) => Date.parse(iso) / 1000;
    const w = dailyWeights([
      { t: t("2026-11-02T20:00:00Z"), off: 0, v: 75 },
      { t: t("2026-11-02T07:00:00Z"), off: 0, v: 74 },
      { t: t("2026-11-02T23:30:00Z"), off: 3600, v: 73 },
    ]);
    expect([...w]).toEqual([
      ["2026-11-02", 74],
      ["2026-11-03", 73],
    ]);
  });

  it("moves the trend a tenth of the gap for each day since the last weigh-in", () => {
    const t = ewma(days([80, 70, null, 70, 70]));
    expect(t.get(D0)).toBe(80);
    // A weigh-in the next day takes 10%.
    expect(t.get(addDays(D0, 1))).toBeCloseTo(79);
    // No trend on a day without a weigh-in; the day still counts: 0.9^2 of the gap is left.
    expect(t.has(addDays(D0, 2))).toBe(false);
    expect(t.get(addDays(D0, 3))).toBeCloseTo(70 + 9 * 0.81);
    expect(t.get(addDays(D0, 4))).toBeCloseTo(70 + 9 * 0.81 * 0.9);
  });

  it("lets the old trend fade over days without a weigh-in, with no jump at any gap length", () => {
    // Arrange: one weigh-in, then the next one 7, 8 or 40 days later.
    const after = (gapDays: number) =>
      ewma(days([80, ...Array(gapDays - 1).fill(null), 70])).get(addDays(D0, gapDays)) as number;

    // Assert: what is left of the old trend is 0.9 for each day, so a week apart is about half new
    // and 8 days is only a little more than 7.
    expect(after(7)).toBeCloseTo(70 + 10 * 0.9 ** 7);
    expect(after(8)).toBeCloseTo(70 + 10 * 0.9 ** 8);
    expect(after(7) - after(8)).toBeLessThan(0.5);
    // After a long gap almost nothing of the old value is left.
    expect(after(40)).toBeCloseTo(70, 0);
    // The chart breaks the line over more than a week without a weigh-in.
    expect(TREND_GAP_DAYS).toBe(7);
  });

  it("gives a provisional rate from 7 weigh-ins that span 14 days, and none from less", () => {
    // Arrange: weigh-ins on the given days after D0, losing 0.1 kg a day, with `noise` kg up and down.
    const on = (offsets: number[], noise: number) =>
      new Map(offsets.map((o, k) => [addDays(D0, o), 75 - 0.1 * o + (k % 2 ? noise : -noise)]));
    const every3 = [0, 3, 6, 9, 12, 15, 18];
    const date = addDays(D0, 18);

    // Act
    const p = provisionalRate(on(every3, 0.1), date);

    // Assert: the slope of the 7 weigh-ins, with its interval and the days they span.
    expect(PROVISIONAL_RATE).toEqual({ minWeighIns: 7, minSpanDays: 14, maxHalfWidthPct: 0.5 });
    expect(p).toMatchObject({ n: 7, spanDays: 18 });
    expect(p?.kgPerWeek).toBeCloseTo(-0.7);
    expect(p?.lo).toBeLessThan(-0.7);
    expect(p?.hi).toBeGreaterThan(-0.7);
    expect(((p?.hi ?? 0) - (p?.lo ?? 0)) / 2).toBeLessThan(0.2);
    // The full rule still gives nothing from 7 weigh-ins.
    expect(weightRate(on(every3, 0.1), date)).toBeNull();
    // Exactly 14 days between the first and the last weigh-in is enough.
    expect(provisionalRate(on([4, 6, 8, 10, 12, 15, 18], 0.1), date)?.spanDays).toBe(14);
    // Too few: 6 weigh-ins. Too close: 7 weigh-ins inside 13 days.
    expect(provisionalRate(on(every3.slice(1), 0.1), date)).toBeNull();
    expect(provisionalRate(on([5, 7, 9, 11, 13, 15, 18], 0.1), date)).toBeNull();
    // Too wide: an interval of more than 0.5% of body weight a week on each side says nothing.
    expect(provisionalRate(on(every3, 0.8), date)).toBeNull();
    // With 14 weigh-ins the full rule gives the rate, so there is no provisional one.
    const daily = days(Array.from({ length: 28 }, (_, i) => 75 - 0.1 * i));
    expect(weightRate(daily, addDays(D0, 27))).not.toBeNull();
    expect(provisionalRate(daily, addDays(D0, 27))).toBeNull();
  });

  it("words a rate and its interval with their signs, in parts and as one text", () => {
    // Arrange: a loss whose interval reaches into a gain, and a gain.
    const rate = (kgPerWeek: number, lo: number, hi: number) =>
      ({ kgPerWeek, lo, hi, pctPerWeek: 0, fitted: 70, n: 7, residualSd: 0.3, windowDays: 28 }) as const;

    // Act and assert
    expect(rateValue(rate(-0.3, -0.7, 0.1))).toBe("-0.30 kg a week");
    expect(rateInterval(rate(-0.3, -0.7, 0.1))).toBe("between -0.70 and +0.10");
    expect(rateText(rate(-0.3, -0.7, 0.1))).toBe("-0.30 kg a week (between -0.70 and +0.10)");
    expect(rateText(rate(0.25, 0, 0.5))).toBe("+0.25 kg a week (between +0.00 and +0.50)");
  });

  it("words the weigh-ins as a count of what there is against what a rate needs", () => {
    expect(RATE_MIN_WEIGH_INS).toBe(14);
    expect(weighInsText(7)).toBe("7 of 14 weigh-ins so far");
    expect(weighInsText(0)).toBe("0 of 14 weigh-ins so far");
  });

  it("measures the way to a goal from its nearer edge", () => {
    // Above the range: the upper edge is the target, and the distance is to that edge.
    expect(goalDistance(81.13, 71, 72)).toEqual({ edge: 72, kg: expect.closeTo(9.13, 5) });
    // Below the range: the lower edge.
    expect(goalDistance(58, 60, 70.5)).toEqual({ edge: 60, kg: 2 });
    // Inside the range nothing is left; the edge is the nearer one.
    expect(goalDistance(70, 60, 70.5)).toEqual({ edge: 70.5, kg: 0 });
    expect(goalDistance(61, 60, 70.5)).toEqual({ edge: 60, kg: 0 });
    // One weight as the goal, and a range given in either order.
    expect(goalDistance(70, 65, 65)).toEqual({ edge: 65, kg: 5 });
    expect(goalDistance(74, 65, 64)).toEqual({ edge: 65, kg: 9 });
    expect(goalText(71, 72)).toBe("71-72 kg");
    expect(goalText(65, 65)).toBe("65 kg");
  });

  it("fits the weekly rate with an interval and needs 14 weigh-ins", () => {
    const exact = weightRate(days(Array.from({ length: 28 }, (_, i) => 75 - 0.1 * i)), addDays(D0, 27));
    expect(exact?.kgPerWeek).toBeCloseTo(-0.7);
    expect(exact?.fitted).toBeCloseTo(72.3);
    expect(exact?.pctPerWeek).toBeCloseTo((-0.7 / 72.3) * 100);
    expect(exact?.lo).toBeCloseTo(-0.7);
    const noisy = weightRate(
      days(Array.from({ length: 28 }, (_, i) => 75 - 0.1 * i + (i % 2 ? 0.4 : -0.4))),
      addDays(D0, 27),
    );
    expect(noisy?.lo).toBeLessThan(noisy?.kgPerWeek ?? 0);
    expect(noisy?.hi).toBeGreaterThan(noisy?.kgPerWeek ?? 0);
    expect((noisy?.hi ?? 0) - (noisy?.lo ?? 0)).toBeLessThan(0.5);
    expect(weightRate(days(Array(13).fill(75)), addDays(D0, 12))).toBeNull();
  });

  it("ignores weigh-ins outside the window", () => {
    const m = days([...Array(30).fill(90), ...Array.from({ length: 28 }, (_, i) => 75 - 0.1 * i)]);
    expect(weightRate(m, addDays(D0, 57))?.kgPerWeek).toBeCloseTo(-0.7);
  });

  it("projects a goal window, and says unknown when the interval allows no loss", () => {
    const rate = {
      kgPerWeek: -0.5,
      lo: -0.7,
      hi: -0.3,
      pctPerWeek: -0.7,
      fitted: 70,
      n: 20,
      residualSd: 0.3,
      windowDays: 28,
    };
    const goal = { low: 64, high: 65 };
    const p = project(rate, goal, "2026-11-27", rate.fitted);
    expect(p.central).toBe(addDays("2026-11-27", 70));
    expect(p.fast).toBe(addDays("2026-11-27", 50));
    expect(p.slow).toBe(addDays("2026-11-27", 117));
    expect(project({ ...rate, hi: 0.1 }, goal, "2026-11-27", rate.fitted).slow).toBeNull();
    expect(project(rate, goal, "2026-11-27", 64.5).central).toBe("2026-11-27");
    expect(project({ ...rate, kgPerWeek: -0.01 }, goal, "2026-11-27", rate.fitted).central).toBeNull();
    // Under the goal only a gain leads to it, and its fast end is the larger gain.
    expect(project(rate, goal, "2026-11-27", 60)).toEqual({ central: null, fast: null, slow: null });
    const gain = project({ ...rate, kgPerWeek: 0.5, lo: 0.25, hi: 1 }, goal, "2026-11-27", 60);
    expect(gain).toEqual({
      central: addDays("2026-11-27", 56),
      fast: addDays("2026-11-27", 28),
      slow: addDays("2026-11-27", 112),
    });
  });

  it("estimates maintenance from planned intake and the rate", () => {
    const m = maintenance(
      {
        kgPerWeek: -0.5,
        lo: -0.7,
        hi: -0.3,
        pctPerWeek: 0,
        fitted: 70,
        n: 20,
        residualSd: 0.3,
        windowDays: 28,
      },
      2100,
    );
    expect(m.kcal).toBeCloseTo(2650);
    expect(m.lo).toBeCloseTo(2430);
    expect(m.hi).toBeCloseTo(2870);
  });
});

describe("markers", () => {
  it("bands BMI with standard and lower cut-offs", () => {
    expect(bmi(84, 180, "standard")).toMatchObject({ band: "overweight" });
    expect(bmi(76, 180, "standard").band).toBe("healthy");
    expect(bmi(76, 180, "lower").band).toBe("overweight");
    expect(bmi(91, 180, "lower").band).toBe("obesity");
    expect(bmi(56, 180, "lower").band).toBe("underweight");
    // The healthy range of the bands in use comes with the value, so a page can name it.
    expect(bmi(84, 180, "standard").healthy).toEqual([18.5, 25]);
    expect(bmi(76, 180, "lower").healthy).toEqual([18.5, 23]);
  });

  it("bands waist to height", () => {
    expect(whtr(98.1, 180)).toMatchObject({ band: "increased" });
    expect(whtr(85, 180).band).toBe("healthy");
    expect(whtr(110, 180).band).toBe("high");
    expect(whtr(65, 180).band).toBe("low");
    expect(whtr(98.1, 180).value).toBeCloseTo(0.545, 4);
  });

  it("computes FFMI and Kouri's height-normalised form", () => {
    const f = ffmi(81.6, 18.7, 183);
    expect(f.value).toBeCloseTo(18.782, 2);
    expect(f.normalised).toBeCloseTo(18.593, 2);
  });

  it("calls a scan change real only above the scanner's noise", () => {
    const scan = (fatPct: number, fatKg: number, weightKg: number): BodyScan => ({
      id: "s",
      date: D0,
      device: "x",
      weightKg,
      fatPct,
      fatKg,
      muscleKg: null,
      visceral: null,
      bmrKcal: null,
      ecwRatio: null,
      phaseAngle: null,
    });
    const c = scanChange(scan(21.5, 17.7, 82), scan(22.9, 18.7, 81.6));
    expect(c.fatPct).toMatchObject({ real: false });
    expect(c.fatPct?.delta).toBeCloseTo(1.4);
    expect(c.leanKg?.delta).toBeCloseTo(-1.4);
    expect(scanChange(scan(25, 19, 76), scan(22, 16.5, 73)).fatPct?.real).toBe(true);
    expect(scanChange({ ...scan(25, 19, 76), fatKg: null }, scan(22, 16.5, 73)).leanKg).toBeNull();
  });

  it("places VO2 max in a FRIEND bucket for age and sex", () => {
    expect(vo2Bucket(41.3, "male", 30)).toMatchObject({ bucket: "25th-50th", median: 42.4 });
    expect(vo2Bucket(60, "male", 30).bucket).toBe("above 90th");
    expect(vo2Bucket(30, "female", 30).bucket).toBe("25th-50th");
    expect(vo2Bucket(20, "male", 45).bucket).toBe("below 25th");
    expect(friendRow("male", 85)?.from).toBe(70);
    expect(friendRow("female", 18)?.from).toBe(20);
    // Outside the table the group is named, because it is not the person's own.
    expect(vo2Bucket(30, "male", 85).ages).toEqual([70, 79]);
    expect(vo2Bucket(30, "male", 18).ages).toEqual([20, 29]);
    expect(vo2Bucket(30, "male", 79).ages).toBeNull();
    expect(ageOn("1996-05-20", "2026-05-19")).toBe(29);
    expect(ageOn("1996-05-20", "2026-05-20")).toBe(30);
    expect(stepPlateau(30)).toEqual([8000, 10000]);
    expect(stepPlateau(65)).toEqual([6000, 8000]);
  });
});

describe("records", () => {
  const TSV = [
    "Date\tMeasurement device.\tWeight(kg)\tSkeletal Muscle Mass(kg)\tSoft Lean Mass(kg)\tBody Fat Mass(kg)\tBMI(kg/m2)\tPercent Body Fat(%)\tBasal Metabolic Rate(kcal)\tVisceral Fat Level(Level)\tECW Ratio\tWhole Body Phase Angle",
    "20261118081500\t380\t81.6\t36.2\t-\t18.7\t24.9\t22.9\t1737\t6\t0.375\t6.1",
    "20260210081200\t380\t84.2\t35.8\t-\t20.5\t25.7\t24.3\t1746\t7\t0.377\t6.0",
    "bad row",
    "",
  ].join("\n");

  it("parses an InBody export, oldest first, and treats '-' as missing", () => {
    const scans = parseInBody(TSV);
    expect(scans.map((s) => s.date)).toEqual(["2026-02-10", "2026-11-18"]);
    expect(scans[1]).toMatchObject({
      id: "inbody-20261118081500",
      device: "InBody 380",
      weightKg: 81.6,
      fatPct: 22.9,
      fatKg: 18.7,
      muscleKg: 36.2,
      visceral: 6,
      bmrKcal: 1737,
    });
    expect(() => parseInBody("a,b,c\n1,2,3")).toThrow("not an InBody export");
  });

  it("does not count a scan's own weight as a weigh-in when it arrives through the phone", () => {
    // The scan app writes its weight to the phone's health store; it then comes in as a weigh-in.
    const at = (date: string, hour: number, v: number) => ({
      t: Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00Z`) / 1000,
      off: 0,
      v,
    });
    const scan = (date: string, weightKg: number) => ({ date, weightKg }) as never;
    const ws = [
      at("2026-11-17", 7, 81.0),
      at("2026-11-18", 7, 80.8),
      at("2026-11-18", 21, 81.6),
      at("2026-11-19", 7, 81.6),
    ];
    const kept = withoutScanWeights(ws, [scan("2026-11-18", 81.6), scan("2026-11-18", 81.9)]);
    // The evening value of 18 Nov is the scan. The morning weigh-in of that day stays, and so
    // does the same value on another day: it is not a scan's.
    expect(kept.map((w) => [new Date(w.t * 1000).toISOString().slice(0, 13), w.v])).toEqual([
      ["2026-11-17T07", 81.0],
      ["2026-11-18T07", 80.8],
      ["2026-11-19T07", 81.6],
    ]);
    // A value that only comes close is a weigh-in; with no scans nothing is left out.
    expect(withoutScanWeights([at("2026-11-18", 21, 81.7)], [scan("2026-11-18", 81.6)])).toHaveLength(1);
    expect(withoutScanWeights(ws, [])).toHaveLength(4);
  });

  it("reads the app's CSV file too: commas, a byte-order mark first, and quoted cells", () => {
    // The InBody app saves a .csv: the same columns with commas, after a byte-order mark.
    const CSV = `\uFEFF${TSV.replaceAll("\t", ",")}`;
    expect(parseInBody(CSV)).toEqual(parseInBody(TSV));
    // A cell in quotes may hold a comma; Windows line ends are taken as well.
    const quoted = [
      '"Date","Measurement device.","Weight(kg)","Note, free text","Percent Body Fat(%)"',
      '20261118081500,380,"81.6","a, b",22.9',
    ].join("\r\n");
    expect(parseInBody(quoted)).toMatchObject([
      { date: "2026-11-18", device: "InBody 380", weightKg: 81.6, fatPct: 22.9 },
    ]);
  });

  it("flags lab results against the lab's own range", () => {
    const r = (value: number | null, low: number | null, high: number | null): LabResult => ({
      test: "t",
      value,
      unit: "u",
      low,
      high,
      panel: "p",
    });
    expect(labFlag(r(78.1, 80, 99))).toBe("low");
    expect(labFlag(r(111, 62, 106))).toBe("high");
    expect(labFlag(r(228, 211, 911))).toBe("near low");
    expect(labFlag(r(6.28, 4.1, 6.3))).toBe("near high");
    expect(labFlag(r(33, 20, 42))).toBe("in range");
    expect(labFlag(r(91, null, null))).toBe("no range");
    expect(labFlag(r(5, null, 4))).toBe("high");
    expect(labFlag(r(5, 6, null))).toBe("low");
    expect(labFlag(r(null, 1, 2))).toBe("no range");
    expect(rangePosition(r(30, 20, 40))).toBe(0.5);
    expect(rangePosition(r(30, null, 40))).toBeNull();
  });
});
