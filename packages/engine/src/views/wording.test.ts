/**
 * One state, one wording. A wait that is a count is "what there is of what is needed"; a person's
 * own normal is a "range"; a length of time is hours and minutes; a past day does not speak of
 * today. These tests read the views as the pages get them.
 */

import { describe, expect, it } from "vitest";
import { type Analysis, analyse } from "../analysis.ts";
import { fixture } from "../fixture.ts";
import { hrvState } from "../headroom.ts";
import { METHODS } from "../science.ts";
import { addDays, dateEpoch } from "../time.ts";
import { hrMinutes, type SessionKind } from "../types.ts";
import { RANGE_FORMING, targetHours, waitOf } from "../words.ts";
import { heartView } from "./heart.ts";
import { homeView } from "./home.ts";
import { moveView, sharedMinutes } from "./move.ts";
import type { ObsRow } from "./shared.ts";
import { nightSignal, paceSignal, sleepSignal } from "./signals.ts";
import { onClock, sleepView } from "./sleep.ts";
import { actionFor, todayView } from "./today.ts";
import { togetherView } from "./together.ts";

const DATE = "2026-11-27";
const person = (days: number, over: Parameters<typeof fixture>[0] = {}) =>
  analyse(fixture({ days, ...over }));
const healthy = person(60);
const row = (a: Analysis, key: string) => todayView(a).chart.rows.find((r) => r.key === key) as ObsRow;
const every = (kind: SessionKind) => ({
  weekly: { 0: kind, 1: kind, 2: kind, 3: kind, 4: kind, 5: kind, 6: kind },
});

/** Every text a view holds, wherever it sits. */
function texts(view: unknown): string[] {
  if (typeof view === "string") return [view];
  if (Array.isArray(view)) return view.flatMap(texts);
  if (view && typeof view === "object") return Object.values(view).flatMap(texts);
  return [];
}

/** Every text of every view of one person, as the pages get them. */
const allTexts = (a: Analysis) =>
  texts([
    todayView(a),
    homeView(a),
    sleepView(a),
    heartView(a),
    moveView(a),
    togetherView([{ id: "x", name: "Asha", a }]),
  ]);

describe("the shared words", () => {
  it("names what waits before the count", () => {
    // Arrange, act and assert
    expect(waitOf("Score", 3, 7, "nights")).toBe("Score: 3 of 7 nights so far");
    expect(waitOf("Range", 5, 14, "nights")).toBe("Range: 5 of 14 nights so far");
    expect(RANGE_FORMING).toBe("Range still forming");
  });

  it("writes a need or a target as whole hours, and with minutes when it has them", () => {
    expect(targetHours(8)).toBe("8 h");
    expect(targetHours(7.5)).toBe("7 h 30");
    expect(targetHours(7.25)).toBe("7 h 15");
  });
});

describe("a range that is still forming", () => {
  it("is said in one wording on the chart row, the tile, the score part and the reason", () => {
    // Arrange: four nights of history, so the night on screen has three nights before it.
    const young = person(4);

    // Act
    const v = todayView(young);
    const home = homeView(young);

    // Assert: the row and the state of each signal use the same words.
    expect(row(young, "shr")).toMatchObject({ band: "Range: 3 of 7 nights so far", forming: 4 });
    expect(row(young, "hrv")).toMatchObject({ band: "Range: 3 of 14 nights so far", forming: 11 });
    expect(row(young, "breathing")).toMatchObject({ band: "Range: 3 of 14 nights so far", forming: 11 });
    expect(row(young, "temp")).toMatchObject({ band: "Range: 3 of 7 nights so far", forming: 4 });
    expect(v.states.shr).toMatchObject({
      state: "forming",
      tone: "mute",
      text: "Range: 3 of 7 nights so far",
      line: "52 bpm, range: 3 of 7 nights so far",
    });
    expect(v.states.hrv.text).toBe("Range: 3 of 14 nights so far");
    expect(home.tiles.find((t) => t.key === "shr")?.state).toBe("Range: 3 of 7 nights so far");
    expect(home.tiles.find((t) => t.key === "hrv")?.state).toBe("Range: 3 of 14 nights so far");
    // A part of the score that does not count yet: its name, then the same count.
    expect(v.waits).toEqual({ hrv: "3 of 14 nights so far", rhr: "3 of 7 nights so far" });
    expect(v.calc).toContain("HRV: 3 of 14 nights so far.");
    expect(v.calc).toContain("Sleeping heart rate: 3 of 7 nights so far.");
    expect(v.reasons).toEqual([
      "Sleeping heart rate 52 bpm. Range: 3 of 7 nights so far.",
      "HRV: 3 of 14 nights so far.",
      "7 h 00 asleep against a need of 8 h.",
    ]);
  });

  it("counts the nights before the night on screen, one more each night", () => {
    // Arrange and act: the caption of each row on the first nights of a new person.
    const captions = (key: string, upTo: number) =>
      Array.from({ length: upTo }, (_, i) => row(person(i + 1), key).band);

    // Assert: no count is said twice, and the range is there the night after the last count.
    expect(captions("shr", 7)).toEqual([0, 1, 2, 3, 4, 5, 6].map((n) => `Range: ${n} of 7 nights so far`));
    expect(captions("temp", 7)).toEqual([0, 1, 2, 3, 4, 5, 6].map((n) => `Range: ${n} of 7 nights so far`));
    expect(captions("hrv", 14)).toEqual(
      Array.from({ length: 14 }, (_, n) => `Range: ${n} of 14 nights so far`),
    );
    expect(captions("breathing", 14)).toEqual(
      Array.from({ length: 14 }, (_, n) => `Range: ${n} of 14 nights so far`),
    );
    expect(row(person(8), "shr").band).toBe("Range 49-55 bpm, 7 nights");
    expect(row(person(15), "hrv").band).toBe("Range 58-62 ms, 14 nights");
    // The HRV state counts the same nights on its first two nights as on every later one.
    const first = fixture({ days: 2 });
    expect(hrvState(new Map(first.daily.hrv.map((d) => [d.date, d.v])), DATE)?.forming).toBe(13);
  });

  it("calls every person's own normal a range, never a band, a baseline or a usual", () => {
    // Arrange and act
    const rows = todayView(healthy).chart.rows;

    // Assert
    expect(rows.map((r) => r.band)).toEqual([
      "Range 49-55 bpm, 28 nights",
      "Range 58-62 ms, 28 nights",
      "Target 8 h; short under 6 h 48",
      "Range 13.6-14.4 /min, 30 nights",
      "Range -0.2 to +0.2 C, 30 nights",
    ]);
    expect(rows.every((r) => r.wait === undefined)).toBe(true);
    // "Test Band" is the name of the fixture's tracker, not a word of the portal.
    for (const a of [healthy, person(4), person(10)])
      for (const t of allTexts(a))
        expect(t.replaceAll("Test Band", "")).not.toMatch(/\b(band|Band|baseline|Baseline|Usual -)/);
  });

  it("names the 7-night mean when that is what the range waits for", () => {
    // Arrange: forty nights of history, with no HRV reading on the six nights before the last.
    const ds = fixture({ days: 40 });
    const gap = new Set(Array.from({ length: 6 }, (_, i) => addDays(DATE, -1 - i)));
    ds.daily.hrv = ds.daily.hrv.filter((d) => !gap.has(d.date));
    const back = analyse(ds);

    // Act
    const v = todayView(back);

    // Assert: the range has its nights; the mean has one of the three it needs.
    expect(row(back, "hrv")).toMatchObject({ band: "7-night mean: 1 of 3 nights so far", forming: 0 });
    expect(v.states.hrv).toMatchObject({ state: "forming", text: "7-night mean: 1 of 3 nights so far" });
    expect(v.waits).toEqual({ hrv: "7-night mean: 1 of 3 nights so far" });
    expect(v.calc).toContain("HRV: 7-night mean: 1 of 3 nights so far.");
  });

  it("gives the count of the day on screen also when its night left no reading", () => {
    // Arrange: five nights, and the last one did not sync.
    const cut = (days: number) => {
      const ds = fixture({ days });
      const last = Math.max(...ds.sleeps.map((x) => x.end));
      const daily = Object.fromEntries(
        Object.entries(ds.daily).map(([k, v]) => [k, v.filter((d) => d.date !== ds.date)]),
      ) as typeof ds.daily;
      return analyse({ ...ds, daily, sleeps: ds.sleeps.filter((x) => x.end !== last) });
    };

    // Act and assert: four nights lie before the day, whatever the night itself holds.
    const short = cut(5);
    expect(row(short, "shr")).toMatchObject({ value: null, band: "Range: 4 of 7 nights so far", forming: 3 });
    expect(row(short, "temp")).toMatchObject({
      value: null,
      band: "Range: 4 of 7 nights so far",
      forming: 3,
    });
    expect(row(short, "breathing")).toMatchObject({ band: "Range: 4 of 14 nights so far", forming: 10 });
    expect(todayView(short).states.shr.text).toBe("No night recorded");
    // With enough nights there is nothing to wait for, and no range of a night that is not there.
    const long = cut(20);
    expect(row(long, "shr")).toMatchObject({ value: null, band: null, forming: 0 });
    expect(row(long, "breathing")).toMatchObject({ band: null, forming: 0 });
  });

  it("says 'Range still forming' only where a row holds no count", () => {
    // Arrange: a row from elsewhere, with a night that has no range and no wait in words.
    const bare: ObsRow = {
      key: "shr",
      label: "Sleeping heart rate",
      unit: "bpm",
      digits: 0,
      method: "sleepingHr",
      value: null,
      band: null,
      forming: 0,
      concern: 1,
      points: [{ date: DATE, v: 57, line: null, band: null, out: null }],
    };

    // Act and assert
    expect(nightSignal(bare, DATE).text).toBe("Range still forming");
    expect(nightSignal({ ...bare, wait: "Range: 5 of 7 nights so far" }, DATE)).toMatchObject({
      state: "forming",
      text: "Range: 5 of 7 nights so far",
      line: "57 bpm, range: 5 of 7 nights so far",
    });
  });

  it("counts weigh-ins in the same wording", () => {
    expect(paceSignal(null, 6)).toMatchObject({
      state: "forming",
      tone: "mute",
      text: "6 of 14 weigh-ins so far",
    });
    expect(paceSignal(null, 13).text).toBe("13 of 14 weigh-ins so far");
  });
});

describe("a score that waits", () => {
  it("says what there is of what it needs, not how long it takes", () => {
    // Arrange and act: the score comes with the sleeping heart rate range, after seven nights.
    const why = (days: number) => todayView(person(days)).why;

    // Assert
    expect(why(1)).toBe("Score: 0 of 7 nights so far.");
    expect(why(4)).toBe("Score: 3 of 7 nights so far.");
    expect(why(7)).toBe("Score: 6 of 7 nights so far.");
    expect(todayView(person(8)).headroom.score).not.toBeNull();
  });

  it("says a provisional score is provisional, in words that are no reason for the day's action", () => {
    // Arrange: ten nights, so the range rests on nine; a rest day in the plan.
    const v = todayView(person(10));

    // Assert
    expect(v.headroom.provisional).toEqual({ nights: 9, needed: 5 });
    expect(v.action).toBe("Planned rest day.");
    expect(v.why).toBe("Score is provisional: heart rate range has 9 of 14 nights so far.");
    expect(todayView(person(8)).why).toBe(
      "Score is provisional: heart rate range has 7 of 14 nights so far.",
    );
    expect(todayView(person(14)).why).toBe(
      "Score is provisional: heart rate range has 13 of 14 nights so far.",
    );
    expect(homeView(person(10)).score.why).toBe(v.why);
  });

  it("names the reading that is missing when the night has a sleep record and no heart rate", () => {
    // Arrange: twenty nights; the last night has its sleep record but no heart rate and no HRV.
    const ds = fixture({ days: 20 });
    const last = ds.sleeps.at(-1);
    if (!last) throw new Error("fixture has no sleep");
    const hr = [...ds.hr.t].flatMap((t, i) =>
      t >= last.start - 60 && t < last.end
        ? []
        : [{ t, off: ds.hr.off[i] as number, bpm: ds.hr.bpm[i] as number, n: 20 }],
    );
    const a = analyse({ ...ds, hr: hrMinutes(hr), daily: { ...ds.daily, hrv: [] } });

    // Act
    const v = todayView(a);

    // Assert: the range has its nights, so the wait is not a count.
    expect(v.lastNight).not.toBeNull();
    expect(v.headroom.score).toBeNull();
    expect(v.why).toBe("No sleeping heart rate was recorded for this night.");
    expect(v.waits).toEqual({ hrv: "Not available from this tracker", rhr: "No night recorded" });
    expect(v.calc).toContain("Sleeping heart rate: no night recorded.");
  });
});

describe("a score that waits for another signal", () => {
  /** The data set with its heart-rate stream cut to the minutes from `from` on. */
  const hrFrom = (ds: ReturnType<typeof fixture>, from: number) => ({
    ...ds,
    hr: hrMinutes(
      [...ds.hr.t].flatMap((t, i) =>
        t >= from ? [{ t, off: ds.hr.off[i] as number, bpm: ds.hr.bpm[i] as number, n: 20 }] : [],
      ),
    ),
  });

  it("counts the nights of the HRV range when that range comes first", () => {
    // Arrange: thirteen nights of HRV, and a heart-rate stream for the last four nights only.
    const ds = fixture({ days: 13 });
    const fourth = ds.sleeps.at(-4);
    if (!fourth) throw new Error("fixture has no sleep");

    // Act
    const v = todayView(analyse(hrFrom(ds, fourth.start - 120)));

    // Assert: the HRV range is two nights away, the sleeping heart rate range four.
    expect(v.headroom.score).toBeNull();
    expect(v.waits).toEqual({ hrv: "12 of 14 nights so far", rhr: "3 of 7 nights so far" });
    expect(v.why).toBe("Score: 12 of 14 nights so far.");
  });

  it("says a range of no width is still forming, because there is no count to wait for", () => {
    // Arrange: thirty nights with the same HRV value, so the range has no width to judge against.
    const ds = fixture({ days: 30 });
    ds.daily.hrv = ds.daily.hrv.map((d) => ({ ...d, v: 1 }));

    // Act
    const v = todayView(analyse(ds));

    // Assert
    expect(v.headroom.forming).toEqual([{ key: "hrv", nights: 0 }]);
    expect(v.waits).toEqual({ hrv: "Range still forming" });
    expect(v.calc).toContain("HRV: range still forming.");
    expect(v.reasons).toContain("HRV: range still forming.");
  });
});

describe("a range from fewer nights than its window", () => {
  it("is a range on every text of the screen: the tile, the caption, the reason and the Heart lead", () => {
    // Arrange: nine nights, so the range of the last night rests on eight.
    const thin = person(9);

    // Act
    const today = todayView(thin);
    const heart = heartView(thin);

    // Assert
    expect(today.states.shr.text).toBe("In your range");
    expect(row(thin, "shr").band).toBe("Range 49-55 bpm, 8 nights");
    expect(today.why).toBe("Score is provisional: heart rate range has 8 of 14 nights so far.");
    expect(heart.states.shr.text).toBe("In your range");
    expect(heart.lead).toBe("Sleeping heart rate 52 bpm, in your range. The range rests on 8 nights.");
    for (const t of [...texts(today), ...texts(heart)])
      expect(t).not.toMatch(/needs .* more night|need about two weeks|forms in/);
  });

  it("words the Heart lead from the night's own state while there is no range, or no night", () => {
    expect(heartView(person(4)).lead).toBe("Sleeping heart rate 52 bpm. Range: 3 of 7 nights so far.");
    expect(heartView(person(1)).lead).toBe("Sleeping heart rate 52 bpm. Range: 0 of 7 nights so far.");
    const empty = analyse({
      ...fixture({ days: 1 }),
      hr: hrMinutes([]),
      sleeps: [],
      daily: { rhr: [], hrv: [], breathing: [], spo2: [], skinTemp: [], vo2: [] },
    });
    expect(heartView(empty).lead).toBe("No night recorded.");
  });

  it("names a run above a young range with the nights the range rests on", () => {
    const one = heartView(person(9, { sickBpm: 4, sickNights: 1 }));
    expect(one.lead).toBe("Sleeping heart rate is above your range. The range rests on 8 nights.");
    const two = heartView(person(9, { sickBpm: 4, sickNights: 2 }));
    expect(two.lead).toBe(
      "Sleeping heart rate has been above your range for 2 nights running. The range rests on 8 nights.",
    );
  });

  it("gives the median with the nights it is made from, and compares only with a month that is there", () => {
    // Ten nights: a median, no month before it.
    expect(heartView(person(10)).lead).toBe("Sleeping heart rate 52 bpm over 10 nights.");
    expect(heartView(person(29)).lead).toBe("Sleeping heart rate 52 bpm over 28 nights.");
    // Sixty nights: the month before is there.
    expect(heartView(healthy).lead).toBe(
      "Sleeping heart rate 52 bpm over 28 nights, level with the month before.",
    );
    // The month before was 4 bpm higher: every heart rate up to the evening before the 28 nights.
    const ds = fixture();
    const cut = dateEpoch(addDays(DATE, -27)) - 6 * 3600;
    ds.hr.bpm.forEach((bpm, i) => {
      if ((ds.hr.t[i] as number) < cut) ds.hr.bpm[i] = bpm + 4;
    });
    expect(heartView(analyse(ds)).lead).toBe(
      "Sleeping heart rate 52 bpm over 28 nights, -4 bpm against the month before.",
    );
  });

  it("states the wait of each median as a count, and null once the median is there", () => {
    for (let days = 1; days <= 12; days++) {
      const r = heartView(person(days)).resting;
      expect(r.median28Wait, `${days} nights`).toBe(
        r.median28 === null ? `${days} of 10 nights so far` : null,
      );
    }
    expect(heartView(person(9)).resting.median28).toBeNull();
    expect(heartView(person(10)).resting.median28).not.toBeNull();
    expect(heartView(person(29)).resting.median90Wait).toBe("90-night median: 29 of 30 nights so far");
    expect(heartView(person(30)).resting).toMatchObject({ median90Wait: null });
    expect(heartView(person(30)).resting.median90).not.toBeNull();
  });
});

describe("a length of time", () => {
  it("is hours and minutes in the arithmetic of the score and in the reason", () => {
    // Arrange and act
    const v = todayView(healthy);

    // Assert
    expect(v.calc[0]).toBe("HRV: 100 of 100 (7-night mean 60 ms, range 58-62 ms), weight 40.");
    expect(v.calc[2]).toBe(
      "Sleep: 72 of 100 (87 for 7 h 18 of 8 h, minus 15 for 8 h 54 short over 14 days), weight 25.",
    );
    expect(v.why).toBe("Heart signals are in range. You slept 7 h 18 of the 8 h you need.");
    expect(v.reasons.at(-1)).toBe("7 h 18 asleep against a need of 8 h.");
    expect(v.lastNight).toMatchObject({ asleep: "7 h 18" });
    expect(v.sleep.need).toBe("8 h");
  });

  it("is hours and minutes in the Sleep lead, with the bedtime against the plan's time", () => {
    const v = sleepView(healthy);
    expect(v.lead).toBe(
      "7 h 18 a night over 28 days, 42 min under your need. Usual bedtime 23:43, 13 min after the 23:30 target.",
    );
    expect(v.need).toBe("8 h");
  });

  it("leaves the need out of the Sleep lead when the average meets it, and says 'before' for an early bedtime", () => {
    // Arrange: a need of seven hours, so the 00:00 bedtime of the profile is the target.
    const v = sleepView(person(60, { profile: { sleepNeedH: 7 } }));

    // Assert
    expect(v.lead).toBe("7 h 18 a night over 28 days. Usual bedtime 23:43, 17 min before the 00:00 target.");
  });

  it("gives the average alone when the last 14 days hold too few nights for a usual bedtime", () => {
    // Arrange: twenty-eight nights of history, with no night recorded in the last fourteen days.
    const ds = fixture({ days: 28 });
    const from = dateEpoch(addDays(DATE, -13)) - 12 * 3600;
    const a = analyse({ ...ds, sleeps: ds.sleeps.filter((x) => x.end < from) });

    // Act
    const v = sleepView(a);

    // Assert
    expect(v.lead).toMatch(/^7 h \d\d a night over 28 days, \d\d min under your need\.$/);
    expect(v.summary).toMatchObject({
      bedMean: null,
      timingWait: "0 of 7 nights so far",
      shortfallWait: "0 of 7 nights so far",
      asleep7Wait: "0 of 4 nights so far",
    });
  });

  it("gives the change of time asleep since the day before in hours and minutes", () => {
    // Arrange: a need of seven hours; eight hours asleep one night and 6 h 40 the other.
    const nights = (before: number, last: number) => {
      const ds = fixture({ profile: { sleepNeedH: 7 } });
      (ds.sleeps.at(-2) as { asleepMin: number }).asleepMin = before;
      (ds.sleeps.at(-1) as { asleepMin: number }).asleepMin = last;
      return todayView(analyse(ds)).since;
    };

    // Act and assert: sleep moved the score, and it is not the day's stated reason.
    expect(nights(480, 400)?.note).toBe("You slept 1 h 20 less.");
    expect(nights(400, 480)?.note).toBe("You slept 1 h 20 longer.");
  });

  it("words the reasons of a night below the normal and of HRV above the range", () => {
    // Arrange: one night 2 bpm lower; and a week of HRV a third higher, with the sleep need met.
    const low = todayView(person(60, { sickBpm: -2, sickNights: 1 }));
    const ds = fixture({ profile: { sleepNeedH: 7 } });
    const week = new Set(Array.from({ length: 7 }, (_, i) => addDays(DATE, -i)));
    ds.daily.hrv = ds.daily.hrv.map((d) => (week.has(d.date) ? { ...d, v: d.v * 1.3 } : d));
    const high = todayView(analyse(ds));

    // Assert
    expect(low.reasons[0]).toBe("Sleeping heart rate 50 bpm, 2.0 below your normal.");
    expect(high.why).toBe("HRV is above your range.");
    expect(high.reasons.join(" ")).toMatch(/HRV 7-night mean \d+ ms, above your range \(\d+-\d+ ms\)\./);
  });

  it("names no time for a day that has no reading yet", () => {
    // Arrange: the morning of a day on which nothing has come in.
    const ds = fixture({});
    const next = { ...ds, date: addDays(DATE, 1), now: ds.now + 20 * 3600 };

    // Act and assert: it does not say "Day to 00:00".
    expect(todayView(analyse(next)).day).toMatchObject({ upTo: 0, to: null });
  });

  it("does not wait for HRV that a tracker never gives", () => {
    // Arrange: 60 nights of a watch whose HRV is another measure, so none of it is used.
    const ds = fixture({});
    ds.daily.hrv = ds.daily.hrv.map((d) => ({ ...d, src: "HEALTH_KIT" }));
    const v = todayView(analyse(ds));

    // Assert: the score is made from the other two, and says so.
    expect(v.headroom.score).not.toBeNull();
    expect(v.signals).toEqual({ counted: 2, of: 3 });
    expect(v.waits.hrv).toBe("Not available from this tracker");
    expect(v.reasons).toContain("HRV: not available from this tracker.");
    expect(v.calc).toContain("HRV: not available from this tracker.");
    expect(v.states.hrv).toMatchObject({ value: null });
    // With few nights it may still come, so the count is shown.
    const young = fixture({ days: 6 });
    young.daily.hrv = [];
    expect(todayView(analyse(young)).waits.hrv).toBe("0 of 14 nights so far");
  });

  it("speaks only of the signals that count for the night", () => {
    // Arrange: nights that left HRV and sleep, HRV alone, and sleeping heart rate and sleep.
    const ds = fixture({ profile: { sleepNeedH: 7 } });
    const last = ds.sleeps.at(-1) as (typeof ds.sleeps)[number];
    const rows = [...ds.hr.t].map((t, i) => ({
      t,
      off: ds.hr.off[i] as number,
      bpm: ds.hr.bpm[i] as number,
      n: 20,
    }));
    const noHeart = { ...ds, hr: hrMinutes(rows.filter((r) => r.t < last.start || r.t >= last.end)) };
    const onlyHrv = { ...noHeart, sleeps: ds.sleeps.slice(0, -1) };
    const noHrv = { ...ds, daily: { ...ds.daily, hrv: [] } };
    const said = (d: typeof ds) => {
      const v = todayView(analyse(d));
      return [v.why, `${v.signals.counted} of ${v.signals.of}`];
    };

    // Act and assert
    expect(said(ds)).toEqual(["Every signal is inside your normal range.", "3 of 3"]);
    expect(said(noHeart)).toEqual(["HRV and sleep are inside your normal range.", "2 of 3"]);
    expect(said(onlyHrv)).toEqual([
      "HRV is inside your normal range. No other signal counts for this night.",
      "1 of 3",
    ]);
    expect(said(noHrv)).toEqual(["Sleeping heart rate and sleep are inside your normal range.", "2 of 3"]);
    // A short night is still the reason; the heart signal that was not there is not called in range.
    const longer = { ...noHeart, profile: { ...ds.profile, sleepNeedH: 8 } };
    expect(todayView(analyse(longer)).why).toBe("HRV is in range. You slept 7 h 18 of the 8 h you need.");
  });

  it("gives the time a person woke at in a night the clock changed in", () => {
    // Arrange: asleep from midnight BST to 08:00 GMT on 25 October, nine hours; awake for the last.
    const at = (iso: string) => Date.parse(iso) / 1000;
    const night = {
      start: at("2026-10-24T23:00:00Z"),
      end: at("2026-10-25T08:00:00Z"),
      startOff: 3600,
      endOff: 0,
    };

    // Act
    const s = onClock(night);
    const spring = onClock({ ...night, startOff: 0, endOff: 3600 });

    // Assert: minutes after 18:00.
    expect([s.start, s.end]).toEqual([6 * 60, 14 * 60]);
    expect(s.at(night.end)).toBe(14 * 60);
    expect([spring.start, spring.end]).toEqual([5 * 60, 15 * 60]);
    // Without a change every moment is where it was.
    const plain = onClock({ ...night, startOff: 0 });
    expect(plain.at(night.start + 3600)).toBe(plain.start + 60);
  });

  it("counts no activity for a day without a reading", () => {
    // Arrange: the tracker has a total for every day, and no minute of the last three was read.
    const ds = fixture({});
    const from = Date.parse(`${addDays(DATE, -2)}T00:00:00Z`) / 1000;
    const rows = [...ds.hr.t].flatMap((t, i) =>
      t < from ? [{ t, off: ds.hr.off[i] as number, bpm: ds.hr.bpm[i] as number, n: 20 }] : [],
    );
    const bare = { ...ds, hr: hrMinutes(rows), steps: ds.steps.filter((s) => s.start < from) };
    const last3 = [0, 1, 2].map((n) => addDays(DATE, -n));
    const zones = new Map(last3.map((d) => [d, 30]));

    // Act and assert
    expect(sharedMinutes(analyse({ ...bare, zoneMinutesDaily: zones }), last3)).toBeNull();
    expect(sharedMinutes(analyse({ ...ds, zoneMinutesDaily: zones }), last3)).toMatchObject({
      days: 3,
      tracker: 90,
    });
  });

  it("does not judge a day by a workout that came after it", () => {
    // Arrange: two later workouts with a higher heart rate than any before.
    const ds = fixture({});
    const top = (d: typeof ds) => analyse({ ...d, date: DATE }).limits?.max;
    const later = [1, 2].map((n) => ({
      ...(ds.workouts.at(-1) as (typeof ds.workouts)[number]),
      id: `later-${n}`,
      start: ds.now + n * 86_400,
      end: ds.now + n * 86_400 + 1800,
    }));
    const beats = new Map(ds.workoutHr);
    for (const w of later)
      beats.set(
        w.id,
        Array.from({ length: 180 }, (_, i) => ({ t: w.start + i * 10, off: 0, v: 205 })),
      );

    // Act and assert
    expect(top({ ...ds, workouts: [...ds.workouts, ...later], workoutHr: beats })).toBe(top(ds));
  });

  it("names the signal that is outside its range when every part scores well", () => {
    // Arrange: a week of HRV that puts the 7-night mean just under the range, a night of sleep that
    // is not short, and one night of fast breathing.
    const met = { profile: { sleepNeedH: 7 } };
    const ds = fixture(met);
    const week = new Set(Array.from({ length: 7 }, (_, i) => addDays(DATE, -i)));
    let f = 1;
    let low = todayView(analyse(ds));
    while (!low.headroom.flags.includes("hrv-low") && f > 0.8) {
      f -= 0.005;
      const slower = ds.daily.hrv.map((d) => (week.has(d.date) ? { ...d, v: d.v * f } : d));
      low = todayView(analyse({ ...ds, daily: { ...ds.daily, hrv: slower } }));
    }
    const quick = fixture(met);
    (quick.daily.breathing.at(-1) as { v: number }).v += 4;
    const fast = todayView(analyse(quick));

    // Assert: the day is held back, and the line says by what.
    expect(low.headroom.parts.every((p) => p.score >= 90)).toBe(true);
    expect(low.headroom.verdict).toBe("easy");
    expect(low.why).toBe("HRV is below your range.");
    expect(fast.headroom.flags).toEqual(["breathing-high"]);
    expect(fast.headroom.verdict).toBe("steady");
    expect(fast.why).toBe("Breathing rate is above your range.");
    expect(todayView(analyse(quick), "Alex").why).toBe("Breathing rate is above Alex's range.");
  });

  it("writes a need that is not a whole number of hours with its minutes", () => {
    // Arrange: a need of seven and a half hours.
    const half = person(60, { profile: { sleepNeedH: 7.5 } });

    // Act and assert
    expect(sleepSignal(420, 7.5)).toMatchObject({
      value: "7 h 00",
      text: "of 7 h 30",
      line: "7 h 00 of 7 h 30",
    });
    expect(row(half, "sleep").band).toBe("Target 7 h 30; short under 6 h 23");
    expect(todayView(half).sleep.need).toBe("7 h 30");
    expect(sleepView(half).need).toBe("7 h 30");
    expect(sleepView(half).charts[0]?.refs?.[0]?.label).toBe("Need 7 h 30");
  });

  it("is never decimal hours in any text of a view", () => {
    const people = [healthy, person(4), person(10), person(60, { profile: { sleepNeedH: 7.5 } })];
    for (const a of people) for (const t of allTexts(a)) expect(t).not.toMatch(/\d\.\d+ h\b/);
  });

  it("is never the long form with 'min' after the hours", () => {
    for (const a of [healthy, person(10)])
      for (const t of allTexts(a)) expect(t).not.toMatch(/\d h \d\d min/);
  });
});

describe("a count of nights or days", () => {
  it("is never '1 nights' or '1 days'", () => {
    for (let days = 1; days <= 16; days++)
      for (const t of allTexts(person(days))) expect(t, t).not.toMatch(/(?<![\d,.])1 (nights|days)\b/);
  });
});

describe("the Sleep tile and the night's state", () => {
  it("states the number once: the value, then the need it is set against", () => {
    // Arrange and act
    const under = sleepSignal(450, 8);

    // Assert
    expect(under).toEqual({
      state: "in",
      tone: "ink",
      value: "7 h 30",
      text: "of 8 h",
      line: "7 h 30 of 8 h",
    });
    const tile = homeView(healthy).tiles.find((t) => t.key === "sleep");
    expect(tile).toMatchObject({ value: "7 h 18", state: "of 8 h", note: "Asleep by 23:30" });
  });
});

describe("a past day", () => {
  const on = (date: string, over: Parameters<typeof fixture>[0] = {}) => {
    const ds = fixture(over);
    ds.date = date;
    return todayView(analyse(ds));
  };

  it("has no 'today' in its action line", () => {
    // Arrange: two nights 7 bpm up, seen on the day itself and one and two days later.
    const sick = { sickBpm: 7, sickNights: 2, profile: every("gym") };
    const live = todayView(analyse(fixture(sick)));
    // Thursday is a gym day; Wednesday is a rest day in the plan.
    const past = on("2026-11-26", { sickBpm: 7, sickNights: 3 });
    const pastRest = on("2026-11-25", { sickBpm: 7, sickNights: 4 });

    // Assert
    expect(live).toMatchObject({ isToday: true, action: "Rest today." });
    expect(past.headroom.verdict).toBe("rest");
    expect(past).toMatchObject({ isToday: false, action: "Rest day." });
    expect(pastRest).toMatchObject({ isToday: false, action: "Rest day, as planned." });
    expect(on("2026-11-26").action).toBe("A day for the gym as planned.");
    expect(homeView(analyse({ ...fixture(), date: "2026-11-26" })).score.action).toBe(
      "A day for the gym as planned.",
    );
  });

  it("words every action of a past day as what the day was for, with no order and no 'today'", () => {
    // Arrange and act
    const kinds: SessionKind[] = ["gym", "run", "optional-run", "rest"];
    const past = (verdict: "go" | "steady" | "easy" | "rest") =>
      kinds.map((k) => actionFor(verdict, k, false));

    // Assert
    expect(past("go")).toEqual([
      "A day for the gym as planned.",
      "A day for the run as planned.",
      "A day for an easy run, if wanted.",
      "Planned rest day.",
    ]);
    expect(past("steady")).toEqual([
      "A day for the gym, with the hard sets kept controlled.",
      "A day for a run at an easy pace.",
      "A day for an easy run or none.",
      "Planned rest day.",
    ]);
    expect(past("easy")).toEqual([
      "A day for a short, light gym session.",
      "A day for a walk or a very easy jog.",
      "A day without the run.",
      "Planned rest day.",
    ]);
    expect(past("rest")).toEqual(["Rest day.", "Rest day.", "Rest day.", "Rest day, as planned."]);
    // A day without a verdict gives the plan alone, on any date.
    expect(kinds.map((k) => actionFor(null, k, false))).toEqual(kinds.map((k) => actionFor(null, k, true)));
    // The day itself keeps its own words.
    expect(actionFor("rest", "gym", true)).toBe("Rest today.");
    expect(actionFor("easy", "optional-run", true)).toBe("Skip the run.");
    for (const verdict of ["go", "steady", "easy", "rest"] as const)
      for (const line of past(verdict)) expect(line).not.toMatch(/today|tonight/i);
  });

  it("gives a bedtime for tonight only on the day itself", () => {
    // Arrange and act
    const live = todayView(healthy);
    const past = on("2026-11-26");

    // Assert
    expect(live.tonight).toBe("Asleep by 23:30");
    expect(past.tonight).toBeNull();
    // The Sleep tile carries the bedtime, so it has none on a past day.
    const home = homeView(analyse({ ...fixture(), date: "2026-11-26" }));
    expect(home.tiles.find((t) => t.key === "sleep")?.note).toBeNull();
  });
});

describe("Together", () => {
  it("names the person in the reason on a card, never 'You' or 'your'", () => {
    // Arrange: one person under the need, one with a raised heart rate, one with every signal in range.
    const raised = person(60, { sickBpm: 4, sickNights: 1 });
    const calm = person(60, { profile: { sleepNeedH: 7 } });
    const lowHrv = person(60, { sickBpm: 0.5, sickNights: 3 });

    // Act
    const v = togetherView([
      { id: "a", name: "Asha", a: healthy },
      { id: "b", name: "Ben", a: raised },
      { id: "c", name: "Chris", a: calm },
      { id: "d", name: "Dev", a: lowHrv },
    ]);
    const why = v.people.map((p) => p.today.why);

    // Assert
    expect(why).toEqual([
      "Heart signals are in range. Asha slept 7 h 18 of the 8 h needed.",
      "Sleeping heart rate is 4.0 bpm above Ben's normal.",
      "Every signal is inside Chris's normal range.",
      "HRV is below Dev's range.",
    ]);
    for (const p of v.people) for (const t of texts(p)) expect(t).not.toMatch(/\b(You|you|your|Your)\b/);
    // The same reasons on each person's own pages speak to the reader.
    expect(todayView(calm).why).toBe("Every signal is inside your normal range.");
    expect(todayView(raised).why).toBe("Sleeping heart rate is 4.0 bpm above your normal.");
    expect(todayView(lowHrv).why).toBe("HRV is below your range.");
  });
});

describe("the waits of Sleep, Today and Move", () => {
  it("states each wait of the Sleep page as a count, and null once the number is there", () => {
    for (let days = 1; days <= 16; days++) {
      const v = sleepView(person(days));
      const m = v.summary;
      const at = `${days} nights`;
      expect(m.asleep7Wait, at).toBe(m.asleep7 === null ? `${days} of 4 nights so far` : null);
      expect(m.shortfallWait, at).toBe(m.shortfall14h === null ? `${days} of 7 nights so far` : null);
      expect(m.timingWait, at).toBe(m.bedMean === null ? `${days} of 7 nights so far` : null);
      expect(m.timingWait === null, at).toBe(m.wakeMean !== null);
      expect(m.sriWait, at).toBe(
        m.sri === null ? `${Math.max(0, days - 2)} of 5 days in a row so far` : null,
      );
      if (m.asleep28 === null) expect(v.lead, at).toBe(`28-day average: ${days} of 14 nights so far.`);
      else expect(v.lead, at).toMatch(/^\d h \d\d a night over 28 days/);
    }
    // The numbers come at four, seven and fourteen nights.
    expect(sleepView(person(3)).summary.asleep7).toBeNull();
    expect(sleepView(person(4)).summary.asleep7).not.toBeNull();
    expect(sleepView(person(6)).summary.shortfall14h).toBeNull();
    expect(sleepView(person(7)).summary.shortfall14h).not.toBeNull();
    expect(sleepView(person(13)).summary.asleep28).toBeNull();
    expect(sleepView(person(14)).summary.asleep28).not.toBeNull();
  });

  it("gives Today the same sleep waits as the Sleep page", () => {
    for (const days of [3, 6, 7, 20]) {
      const a = person(days);
      const t = todayView(a).sleep;
      const m = sleepView(a).summary;
      expect([t.shortfallWait, t.sriWait]).toEqual([m.shortfallWait, m.sriWait]);
    }
    expect(todayView(person(3)).sleep).toMatchObject({
      shortfall14h: null,
      shortfallWait: "3 of 7 nights so far",
      sri: null,
      sriWait: "1 of 5 days in a row so far",
    });
  });

  it("states the wait of a usual day of steps as a count of finished days", () => {
    for (let days = 1; days <= 12; days++) {
      const s = moveView(person(days)).steps;
      // The day on screen is still running, so the days before it are the ones counted.
      expect(s.usualWait, `${days} days`).toBe(s.median28 === null ? `${days - 1} of 10 days so far` : null);
    }
    expect(moveView(person(10)).steps.median28).toBeNull();
    expect(moveView(person(11)).steps.median28).not.toBeNull();
  });
});

describe("the method notes", () => {
  it("call a person's own normal a range", () => {
    // Arrange
    const note = (id: string) =>
      [METHODS[id]?.what, ...(METHODS[id]?.how ?? []), ...(METHODS[id]?.limits ?? [])].join(" ");

    // Assert
    for (const id of ["headroom", "hrv", "sleepingHr", "strainAlert", "breathing", "skinTemp"])
      expect(note(id), id).not.toMatch(/\b[Bb]and\b|[Bb]aseline/);
    expect(note("headroom")).toContain("HRV below its range means an easy day");
    expect(note("hrv")).toContain("Your range: 28-night mean +/- 0.5 SD of ln RMSSD");
    expect(note("sleepingHr")).toContain("needs 7");
  });
});
