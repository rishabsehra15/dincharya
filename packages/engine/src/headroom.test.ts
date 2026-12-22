import { describe, expect, it } from "vitest";
import {
  breathingState,
  headroom,
  hrvPoints,
  hrvState,
  PROVISIONAL_NIGHTS,
  RHR_HIGH_BPM,
  rhrOut,
  rhrPoints,
  rhrState,
  sleepPoints,
  strainAlert,
  strainRun,
  tempState,
} from "./headroom.ts";
import { addDays } from "./time.ts";

const D0 = "2026-10-01";
const days = (vs: Array<number | null>, start = D0) =>
  new Map(vs.flatMap((v, i) => (v === null ? [] : [[addDays(start, i), v] as [string, number]])));
const at = (i: number) => addDays(D0, i);

describe("HRV state", () => {
  it("needs three nights for a mean and fourteen earlier nights for a band", () => {
    expect(hrvState(new Map(), at(0))).toBeNull();
    const one = hrvState(days([40]), at(0));
    // The first night has no night before it, so all fourteen earlier nights are still to come.
    expect(one).toMatchObject({ band: null, z: null, forming: 14 });
    expect(one?.tonight).toBeCloseTo(40);
    const short = hrvState(days(Array(10).fill(50)), at(9));
    expect(short?.band).toBeNull();
    expect(short?.forming).toBe(5);
    // A mean that has not got its nights is no number: with one night, and a week after the last.
    expect(one?.roll7).toBeNull();
    expect(hrvState(days(Array(20).fill(50)), at(27))).toMatchObject({ roll7: null, tonight: null, z: null });
  });

  it("places the 7-night mean against mean +/- 0.5 SD of ln RMSSD", () => {
    const base = Array.from({ length: 28 }, (_, i) => (i % 2 ? 55 : 45));
    const steady = hrvState(days([...base, 50, 50, 50, 50, 50, 50, 50]), at(34));
    expect(steady?.z).toBeCloseTo(0, 0);
    expect(steady?.band?.[0]).toBeLessThan(50);
    expect(steady?.band?.[1]).toBeGreaterThan(50);
    const low = hrvState(days([...base, 30, 30, 30, 30, 30, 30, 30]), at(34));
    // Six of the low nights are already inside the 28-night baseline, which pulls it down.
    expect(low?.z).toBeLessThan(-1.5);
    expect(low?.roll7).toBeCloseTo(30);
  });
});

describe("sleeping heart rate state", () => {
  it("compares tonight with the median of the previous 28 nights", () => {
    const s = rhrState(days([...Array(10).fill(55), 59]), at(10));
    expect(s).toMatchObject({ tonight: 59, base: 55, delta: 4, forming: 0 });
    // The range is 3 bpm to each side of the normal, whatever the spread of the nights.
    expect(s?.band).toEqual([52, 58]);
    expect(rhrState(days([55, 55, 58]), at(2))).toMatchObject({ base: null, delta: null, forming: 5 });
    expect(rhrState(days([55]), at(3))).toBeNull();
  });

  it("draws the top of the range where a night starts to count as above it", () => {
    // Arrange: nights that spread widely (SD about 5 bpm) and nights that hardly move.
    const wide = [50, 60, 50, 60, 50, 60, 50, 60, 50, 60];
    const still = Array(10).fill(55);

    for (const base of [wide, still])
      for (const tonight of [53, 56, 57, 57.9, 58, 58.1, 59, 63]) {
        // Act
        const s = rhrState(days([...base, tonight]), at(10));

        // Assert: above the range is the same as at or over the band's top edge.
        expect(rhrOut(s) === "high", `${tonight} on ${base[1]}`).toBe(tonight >= (s?.band?.[1] as number));
      }
    expect(RHR_HIGH_BPM).toBe(3);
  });

  it("alerts on +4 bpm for two nights running", () => {
    const base = Array(14).fill(55);
    expect(strainAlert(days([...base, 59, 60]), at(15))).toBe(true);
    expect(strainAlert(days([...base, 56, 60]), at(15))).toBe(false);
    expect(strainAlert(days([...base, 60, null, 60]), at(16))).toBe(false);
    expect(strainAlert(days([55, 60, 60]), at(2))).toBe(false);
  });

  it("counts the nights in a row at +4 bpm or more", () => {
    const base = Array(14).fill(55);
    expect(strainRun(days([...base, 59, 60, 61]), at(16))).toBe(3);
    expect(strainRun(days([...base, 59, 60]), at(15))).toBe(2);
    // A night under +4 bpm, a night without a reading, or a night without a baseline ends the run.
    expect(strainRun(days([...base, 60, 56, 60]), at(16))).toBe(1);
    expect(strainRun(days([...base, 60, null, 60]), at(16))).toBe(1);
    expect(strainRun(days([...base, 56]), at(14))).toBe(0);
    expect(strainRun(days([55, 60, 60]), at(2))).toBe(0);
  });
});

describe("breathing and temperature", () => {
  it("flags breathing above its range or 3 breaths a minute above the mean", () => {
    const base = Array.from({ length: 30 }, (_, i) => 14 + (i % 2 ? 0.2 : -0.2));
    expect(breathingState(days([...base, 14.1]), at(30))).toMatchObject({ flag: false });
    expect(breathingState(days([...base, 15]), at(30))?.flag).toBe(true);
    const wide = Array.from({ length: 30 }, (_, i) => 14 + (i % 2 ? 2 : -2));
    expect(breathingState(days([...wide, 17.2]), at(30))?.flag).toBe(true);
    expect(breathingState(days([14, 14, 20]), at(2))).toMatchObject({ band: null, flag: false, n: 2 });
    expect(breathingState(days([14]), at(5))).toBeNull();
  });

  it("uses days 90 to 30 before when there is enough history", () => {
    const old = Array.from({ length: 61 }, () => 12);
    const recent = Array.from({ length: 30 }, () => 16);
    const s = breathingState(days([...old.map((v, i) => v + (i % 2 ? 0.2 : -0.2)), ...recent, 16]), at(91));
    expect(s?.mean).toBeCloseTo(12, 0);
    expect(s?.flag).toBe(true);
  });

  it("takes the middle of the two middle nights for a skin temperature range of an even count", () => {
    // Arrange: eight nights, four at 34 and four at 35, and a night at 34.5.
    const temp = new Map([34, 34, 34, 34, 35, 35, 35, 35, 34.5].map((v, i) => [addDays("2026-11-01", i), v]));

    // Act and assert
    expect(tempState(temp, "2026-11-09")?.tonight).toBe(0);
  });

  it("reports skin temperature as a deviation from the 30-night median", () => {
    const base = Array.from({ length: 10 }, (_, i) => 34 + (i % 2 ? 0.2 : -0.2));
    const s = tempState(days([...base, 34.7]), at(10));
    expect(s?.tonight).toBeCloseTo(0.7, 5);
    expect(s?.flag).toBe(false);
    expect(tempState(days([34, 34.2]), at(1))).toMatchObject({ mean: null, n: 1 });
  });
});

describe("points", () => {
  it("scores each part on its published anchors", () => {
    expect(hrvPoints(0)).toBe(100);
    expect(hrvPoints(-0.5)).toBe(100);
    expect(hrvPoints(-1)).toBe(70);
    expect(hrvPoints(-2)).toBe(25);
    expect(hrvPoints(-9)).toBe(0);
    expect(hrvPoints(1)).toBe(90);
    expect(rhrPoints(-3)).toBe(100);
    expect(rhrPoints(3)).toBe(65);
    expect(rhrPoints(4)).toBe(45);
    expect(rhrPoints(9)).toBe(0);
    expect(sleepPoints(1.1)).toBe(100);
    expect(sleepPoints(0.9)).toBe(85);
    expect(sleepPoints(0.75)).toBe(55);
    expect(sleepPoints(0.4)).toBe(0);
  });
});

describe("headroom", () => {
  const hrv = (z: number | null) => ({
    roll7: 50,
    tonight: 50,
    band: z === null ? null : ([45, 55] as [number, number]),
    z,
    nights: 30,
    forming: z === null ? 9 : 0,
  });
  const rhr = (delta: number | null) => ({
    tonight: 55 + (delta ?? 0),
    base: delta === null ? null : 55,
    sd: 2,
    delta,
    band: null,
    nights: 30,
    forming: delta === null ? 4 : 0,
  });
  const base = {
    asleepMin: 480,
    needMin: 480,
    shortfall14h: 0,
    breathing: null,
    alert: false,
    rhrNights: 29,
  };

  it("is 100 and 'go' when every signal is at its normal", () => {
    const h = headroom({ ...base, hrv: hrv(0), rhr: rhr(0) });
    expect(h).toMatchObject({ score: 100, verdict: "go", flags: [], provisional: null });
  });

  it("weights the parts 40, 35 and 25", () => {
    const h = headroom({ ...base, hrv: hrv(-1), rhr: rhr(4), asleepMin: 480 * 0.8 });
    expect(h.score).toBe(Math.round((70 * 40 + 45 * 35 + 65 * 25) / 100));
    expect(h.verdict).toBe("easy");
    expect(h.flags).toEqual(["hrv-low", "rhr-high", "sleep-short"]);
  });

  it("rescales the weights when a part is still forming", () => {
    const h = headroom({ ...base, hrv: hrv(null), rhr: rhr(4.4), asleepMin: 446 });
    expect(h.score).toBe(Math.round((rhrPts(4.4) * 35 + sleepPts(446 / 480) * 25) / 60));
    expect(h.forming).toEqual([{ key: "hrv", nights: 9 }]);
    expect(h.verdict).toBe("steady");
    // A score that only lacks HRV is not provisional.
    expect(h.provisional).toBeNull();
  });

  it("is provisional, with no verdict, while the sleeping heart rate range rests on fewer than 14 nights", () => {
    // Arrange: the tenth night, so its range rests on nine nights; the strain alert is on.
    const h = headroom({ ...base, hrv: hrv(0), rhr: rhr(5), rhrNights: 9, alert: true });

    // Assert: the score is still made, and it is marked instead of turned into "rest" or "train".
    expect(h.score).toBe(35);
    expect(h.provisional).toEqual({ nights: 9, needed: 5 });
    expect(h.verdict).toBeNull();
    expect(PROVISIONAL_NIGHTS).toBe(14);
    // The fourteenth earlier night ends it.
    expect(headroom({ ...base, hrv: hrv(0), rhr: rhr(0), rhrNights: 14 })).toMatchObject({
      provisional: null,
      verdict: "go",
    });
    expect(headroom({ ...base, hrv: hrv(0), rhr: rhr(0), rhrNights: 13 }).provisional).toEqual({
      nights: 13,
      needed: 1,
    });
    // A night with no sleeping heart rate rests on the same range, so it waits for it too.
    const none = headroom({ ...base, hrv: hrv(0), rhr: null, rhrNights: 0 });
    expect(none).toMatchObject({ score: 100, verdict: null, provisional: { nights: 0, needed: 14 } });
  });

  it("gives no score to a night that left no reading, even with a 7-night HRV mean", () => {
    // The mean exists without tonight's value; with no sleeping heart rate and no sleep record
    // either, the night has not arrived, and the earlier nights are not a score for it.
    const waiting = { ...hrv(0), tonight: null };
    const none = headroom({ ...base, hrv: waiting, rhr: null, asleepMin: null });
    expect(none.score).toBeNull();
    expect(none.verdict).toBeNull();
    // One reading from the night is enough: its own HRV value, or its sleep record.
    expect(headroom({ ...base, hrv: hrv(0), rhr: null, asleepMin: null }).score).toBe(100);
    expect(headroom({ ...base, hrv: waiting, rhr: null, asleepMin: 480 }).score).toBe(100);
  });

  it("gives no score from sleep alone", () => {
    const h = headroom({ ...base, hrv: null, rhr: null });
    expect(h.score).toBeNull();
    expect(h.verdict).toBeNull();
    expect(h.forming.map((f) => f.key)).toEqual(["hrv", "rhr"]);
  });

  it("treats one flag as steady, HRV below band as easy, and an alert as rest capped at 35", () => {
    expect(headroom({ ...base, hrv: hrv(0), rhr: rhr(3) }).verdict).toBe("steady");
    expect(headroom({ ...base, hrv: hrv(-0.8), rhr: rhr(0) }).verdict).toBe("easy");
    expect(headroom({ ...base, hrv: hrv(0.9), rhr: rhr(0) }).verdict).toBe("steady");
    const alert = headroom({ ...base, hrv: hrv(0), rhr: rhr(5), alert: true });
    expect(alert).toMatchObject({ verdict: "rest", score: 35 });
  });

  it("takes points off for a breathing flag and a large 14-day shortfall", () => {
    const br = { tonight: 18, mean: 14, band: [13, 15] as [number, number], z: 4, flag: true, n: 30 };
    expect(headroom({ ...base, hrv: hrv(0), rhr: rhr(0), breathing: br }).score).toBe(90);
    const short = headroom({ ...base, hrv: hrv(0), rhr: rhr(0), shortfall14h: 10 });
    expect(short.score).toBe(Math.round((100 * 75 + 85 * 25) / 100));
  });
});

function rhrPts(d: number) {
  return rhrPoints(d);
}
function sleepPts(r: number) {
  return sleepPoints(r);
}
