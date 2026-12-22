import { describe, expect, it } from "vitest";
import { analyse } from "../analysis.ts";
import { fixture } from "../fixture.ts";
import {
  type BodyView,
  DEFAULT_PROFILE,
  type MoveView,
  type ObsRow,
  type Session,
  type TodayView,
  type WeekView,
  weekPlan,
} from "../index.ts";
import { bodyView } from "./body.ts";
import { homeFrom, homeView, splitValue } from "./home.ts";
import { moveView } from "./move.ts";
import { todayView } from "./today.ts";
import { weekView } from "./week.ts";

const DATE = "2026-11-30";
const day = (n: number) =>
  new Date(Date.parse(`${DATE}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dates = Array.from({ length: 14 }, (_, i) => day(i - 13));

function row(key: string, over: Partial<ObsRow>, last: Partial<ObsRow["points"][number]>): ObsRow {
  return {
    key,
    label: key,
    unit: "",
    digits: 0,
    method: key,
    value: null,
    band: null,
    forming: 0,
    concern: 0,
    points: dates.map((d, i) => ({
      date: d,
      v: 55 + (i % 3),
      line: null,
      band: [54, 60] as [number, number],
      out: null,
      ...(i === 13 ? last : {}),
    })),
    ...over,
  };
}

function today(over: Partial<TodayView> = {}): TodayView {
  return {
    date: DATE,
    isToday: true,
    headroom: {
      score: 43,
      verdict: "easy",
      provisional: null,
      flags: [],
      parts: [],
      forming: [],
    },
    action: "Planned rest day.",
    why: "You slept 6 h 05 min of the 8 h you need.",
    tonight: "Asleep by 23:30",
    signals: { counted: 2, of: 3 },
    waits: { rhr: null, hrv: null },
    calc: ["Sleep 42"],
    since: { delta: -11, yesterday: 54, note: "" },
    chart: {
      dates,
      rows: [
        row("shr", { unit: "bpm", value: "61 bpm" }, { v: 61, out: "high" }),
        row(
          "hrv",
          {
            unit: "ms",
            value: "44 ms",
            forming: 11,
            wait: "Range: 3 of 14 nights so far",
            nights: "context",
          },
          { v: 44, band: null },
        ),
        row("sleep", { value: "6 h 05" }, { v: 6.08, band: [6.8, 9], out: "low" }),
      ],
    },
    lastNight: { asleepMin: 365 },
    sleep: { needH: 8, shortfall14h: 20, sri: 78 },
    day: { steps: 7748, goal: 10_000, toGoal: 2252, upTo: 900, budget: null },
    weight: {
      trend: 81.745,
      latest: 80.8,
      latestDate: DATE,
      kgPerWeek: null,
      pctPerWeek: null,
      goal: "71-72 kg",
    },
    ...over,
  } as unknown as TodayView;
}

// DATE is a Monday. Gym on Tuesday, Thursday and Saturday, a run on Sunday; a walk was done on Monday.
const profile = {
  ...DEFAULT_PROFILE,
  weekly: { 0: "rest", 1: "gym", 2: "rest", 3: "gym", 4: "rest", 5: "gym", 6: "run" } as const,
};
const session = (date: string, cls: Session["cls"]): Session => ({
  id: `${date}-${cls}`,
  date,
  startMin: 600,
  minutes: 30,
  type: "X",
  label: "x",
  cls,
  distanceKm: null,
  meanHr: null,
  peakHr: null,
  load: null,
  zones: null,
  efficiency: null,
  source: "x",
  vigorousMin: null,
  trackerMeanHr: null,
  trackerVigorousMin: null,
});
/** The week as it stood on `date`, with the walk and any sessions given. */
const weekOn = (date: string, done: Session[] = []) =>
  ({ plan: weekPlan(profile, [session(day(0), "walk"), ...done], date) }) as unknown as WeekView;
const week = weekOn(DATE);
const move = {
  charts: [
    {
      id: "steps",
      series: [
        {
          name: "Day",
          kind: "bars",
          data: [
            [day(-1), 12_000],
            [DATE, 7748],
          ],
        },
      ],
    },
  ],
} as unknown as MoveView;
const body = {
  weight: { weighIns28: 6, pace: null },
  charts: [
    {
      id: "weight",
      series: [
        {
          name: "Trend",
          kind: "line",
          data: [
            [day(-40), 77],
            [day(-6), 82.4],
            [DATE, 81.7],
          ],
        },
      ],
    },
  ],
} as unknown as BodyView;
describe("homeFrom", () => {
  it("gives the score with one action, one reason and one line of meta", () => {
    const h = homeFrom({ today: today() });
    expect(h.score).toEqual({
      value: 43,
      verdict: "easy",
      provisional: null,
      action: "Planned rest day.",
      why: "You slept 6 h 05 min of the 8 h you need.",
      meta: "Yesterday 54, 2 of 3 signals",
      calc: ["Sleep 42"],
      parts: [],
    });
    expect(homeFrom({ today: today({ signals: { counted: 3, of: 3 } }) }).score.meta).toBe("Yesterday 54");
    expect(homeFrom({ today: today({ since: null }) }).score.meta).toBe("2 of 3 signals");
    expect(homeFrom({ today: today({ since: null, signals: { counted: 3, of: 3 } }) }).score.meta).toBeNull();
  });

  it("lists the parts of the score: what each scored, or what it waits for", () => {
    const state = (s: string) => ({ state: s }) as never;
    const h = homeFrom({
      today: today({
        headroom: { ...today().headroom, parts: [{ key: "sleep", score: 41.6, weight: 25 }] } as never,
        states: { sleep: state("out"), shr: state("in"), hrv: state("forming") } as never,
        waits: { rhr: null, hrv: "3 of 14 nights so far" } as never,
      }),
    });
    // Sleep is outside the target; sleeping heart rate has neither a score nor a wait, so it is left out.
    expect(h.score.parts).toEqual([
      { key: "sleep", label: "Sleep", score: 42, low: true, wait: null },
      { key: "hrv", label: "HRV", score: null, low: false, wait: "3 of 14 nights so far" },
    ]);
  });

  it("gives each tile its own state and the screen it opens", () => {
    const h = homeFrom({ today: today(), week, move, body });
    expect(h.tiles.map((t) => [t.key, t.tone])).toEqual([
      ["sleep", "out"],
      ["shr", "out"],
      ["hrv", "mute"],
      ["steps", "ink"],
      ["training", "ink"],
      ["body", "mute"],
    ]);
    expect(h.tiles.map((t) => t.to)).toEqual(["/sleep", "/heart", "/heart", "/move", "/training", "/body"]);
    // The bedtime for tonight sits with the Sleep tile.
    expect(h.tiles.map((t) => t.note)).toEqual(["Asleep by 23:30", null, null, null, null, null]);
  });

  it("words each number against the person's own range or target", () => {
    const tile = (h: ReturnType<typeof homeFrom>, key: string) => h.tiles.find((t) => t.key === key);
    const h = homeFrom({ today: today(), week, move, body });
    expect(tile(h, "sleep")).toMatchObject({ value: "6 h 05", state: "1 h 55 under need" });
    expect(tile(h, "shr")).toMatchObject({ value: "61", unit: "bpm", state: "Above your range" });
    expect(tile(h, "hrv")).toMatchObject({ value: "44", unit: "ms", state: "Range: 3 of 14 nights so far" });
    expect(tile(h, "steps")).toMatchObject({ value: "7,748", state: "2,252 to goal" });
    expect(tile(h, "training")).toMatchObject({ value: "0 of 4", unit: "sessions", state: "On plan" });
    // No pace yet: the weigh-ins there are against the ones a rate needs, as on the Body page.
    expect(tile(h, "body")).toMatchObject({
      value: "81.7",
      unit: "kg trend",
      state: "6 of 14 weigh-ins so far",
    });
  });

  it("shows real days in each tile's picture", () => {
    const h = homeFrom({ today: today(), week, move, body });
    const pic = (key: string) => h.tiles.find((t) => t.key === key)?.picture;
    const shr = pic("shr");
    expect(shr?.kind).toBe("nights");
    if (shr?.kind === "nights") {
      expect(shr.marks).toHaveLength(14);
      expect(shr.marks.at(-1)).toMatchObject({ date: DATE, v: 61, out: true, quiet: false });
    }
    const steps = pic("steps");
    expect(steps?.kind).toBe("bars");
    if (steps?.kind === "bars") {
      expect(steps.target).toBe(10_000);
      expect(steps.days.slice(-2)).toEqual([
        { date: day(-1), v: 12_000 },
        { date: DATE, v: 7748 },
      ]);
      // A day with no count is an empty place, not a zero.
      expect(steps.days[0]).toEqual({ date: day(-13), v: null });
    }
    const weight = pic("body");
    // Only the last 28 days of the trend.
    expect(weight).toEqual({
      kind: "line",
      days: [
        { date: day(-6), v: 82.4 },
        { date: DATE, v: 81.7 },
      ],
    });
    expect(pic("training")?.kind).toBe("week");
  });

  it("draws the weight trend only since it last started again, never across a gap", () => {
    // Arrange: two weigh-ins, 13 days without one, then three more; and a trend with one day after the gap.
    const withTrend = (data: Array<[string, number]>) =>
      ({
        ...body,
        charts: [{ id: "weight", series: [{ name: "Trend", kind: "line", data }] }],
      }) as unknown as BodyView;
    const run: Array<[string, number]> = [
      [day(-20), 76],
      [day(-19), 82.9],
      [day(-6), 75],
      [day(-3), 81.9],
      [DATE, 81.7],
    ];
    const picture = (data: Array<[string, number]>) =>
      homeFrom({ today: today(), body: withTrend(data) }).tiles.find((t) => t.key === "body")?.picture;

    // Act and assert: the days before the gap are not in the picture.
    expect(picture(run)).toEqual({
      kind: "line",
      days: [
        { date: day(-6), v: 75 },
        { date: day(-3), v: 81.9 },
        { date: DATE, v: 81.7 },
      ],
    });
    // Seven days apart is still one trend; one day after a gap is no line.
    expect(
      picture([
        [day(-7), 75],
        [DATE, 81.7],
      ]),
    ).toMatchObject({ kind: "line" });
    expect(
      picture([
        [day(-9), 75],
        [day(-8), 75],
        [DATE, 81.7],
      ]),
    ).toBeNull();
  });

  it("says what is missing where there is no number", () => {
    const empty = today({
      isToday: false,
      lastNight: null,
      day: { steps: null, goal: 10_000, toGoal: null, upTo: 0, budget: null } as never,
      weight: {
        trend: null,
        latest: null,
        latestDate: null,
        kgPerWeek: null,
        pctPerWeek: null,
        weighIns: "0 of 14 weigh-ins so far",
        rate: "0 of 14 weigh-ins so far",
        goal: null,
      },
      chart: {
        dates,
        rows: [row("shr", {}, { v: null }), row("sleep", {}, { v: null })],
      },
    });
    const h = homeFrom({ today: empty });
    expect(h.tiles.map((t) => [t.key, t.value, t.state])).toEqual([
      ["sleep", null, "No night recorded"],
      ["shr", null, "No night recorded"],
      ["hrv", null, "No data yet"],
      ["steps", null, "No steps yet"],
      ["training", null, "No plan yet"],
      ["body", null, "No weigh-ins yet"],
    ]);
    expect(h.outside).toBeNull();
    // The only night rows are ones a tile shows, so the night chart has nothing to add.
    expect(h.nights.rows).toEqual([]);
    expect(h.together).toBeNull();
  });

  it("shows the newest earlier night, named by its day, while today's night has not arrived", () => {
    const before = (r: ObsRow, over: Partial<ObsRow["points"][number]>) => {
      r.points[12] = { ...(r.points[12] as ObsRow["points"][number]), ...over };
      return r;
    };
    const waiting = today({
      lastNight: null,
      chart: {
        dates,
        rows: [
          // With no night today the row cannot say how its range stands; the earlier night can.
          before(row("shr", { unit: "bpm", forming: 7 }, { v: null }), { v: 62, out: "high" }),
          // A range that is still forming has no band on any night.
          // HRV has a 7-night mean for today without today's reading: the tile still shows the
          // last night that was measured, not the mean.
          before(
            row(
              "hrv",
              { unit: "ms", forming: 11, wait: "Range: 3 of 14 nights so far", nights: "context" },
              { v: null, line: 61, band: null },
            ),
            {
              v: 40,
              band: null,
            },
          ),
          before(row("sleep", { unit: "h", digits: 1 }, { v: null }), { v: 6.5, band: [6.8, 9], out: "low" }),
        ],
      },
    });
    const tiles = homeFrom({ today: waiting }).tiles;
    const of = (key: string) => tiles.find((t) => t.key === key);
    expect(of("sleep")).toMatchObject({ value: "6 h 30", state: "Sun: 1 h 30 under need", tone: "out" });
    expect(of("shr")).toMatchObject({
      value: "62",
      unit: "bpm",
      state: "Sun: above your range",
      tone: "out",
    });
    expect(of("hrv")).toMatchObject({
      value: "40",
      unit: "ms",
      // A wait is a count as it stands now, so it carries no day.
      state: "Range: 3 of 14 nights so far",
      tone: "mute",
    });
    // A night under the need but not short: the day and the need, in words that read as one line.
    const near = homeFrom({
      today: {
        ...waiting,
        chart: {
          ...waiting.chart,
          rows: [before(row("sleep", { unit: "h", digits: 1 }, { v: null }), { v: 7.5, band: [6.8, 9] })],
        },
      },
    }).tiles;
    expect(near.find((t) => t.key === "sleep")).toMatchObject({
      value: "7 h 30",
      state: "Sun night, of 8 h",
    });
    // The same day seen later, as a past day, has no night of its own and borrows none.
    const past = homeFrom({ today: { ...waiting, isToday: false } }).tiles;
    expect(past.find((t) => t.key === "shr")).toMatchObject({ value: null, state: "No night recorded" });
    // With no earlier night in the two weeks it looked through, the tile says how far it looked.
    const none = today({
      lastNight: null,
      chart: {
        dates,
        rows: [
          {
            ...row("shr", {}, {}),
            points: dates.map((d) => ({ date: d, v: null, line: null, band: null, out: null })),
          },
        ],
      },
    });
    expect(homeFrom({ today: none }).tiles.find((t) => t.key === "shr")).toMatchObject({
      value: null,
      state: "No night in 14 days",
    });
  });

  it("counts a finished day under its goal as outside the target, and a running day not yet", () => {
    const tone = (t: TodayView) => homeFrom({ today: t }).tiles.find((x) => x.key === "steps")?.tone;
    expect(tone(today())).toBe("ink");
    expect(tone(today({ isToday: false }))).toBe("out");
    expect(homeFrom({ today: today({ isToday: false }) }).tiles.find((x) => x.key === "steps")?.state).toBe(
      "2,252 under goal",
    );
    // Green is for the goal that was reached.
    expect(
      tone(today({ day: { steps: 10_400, goal: 10_000, toGoal: 0, upTo: 900, budget: null } as never })),
    ).toBe("good");
  });

  it("reads the week from the plan's day statuses: done, missed, and what is due today", () => {
    const training = (date: string, done: Session[] = []) =>
      homeFrom({ today: today({ date }), week: weekOn(date, done) }).tiles.find((t) => t.key === "training");
    // Tuesday: the first gym day is today. The tile says where the week stands, not what to do today.
    expect(training(day(1))).toMatchObject({ value: "0 of 4", state: "On plan", tone: "ink" });
    expect(training(day(1))?.picture).toMatchObject({
      kind: "week",
      days: [
        { status: "rest" },
        { status: "due", word: "Due today" },
        { status: "rest" },
        { status: "planned" },
        { status: "rest" },
        { status: "planned" },
        { status: "planned" },
      ],
    });
    // Friday: two gym days have passed without a gym session.
    expect(training(day(4))).toMatchObject({ value: "0 of 4", state: "2 missed", tone: "out" });
    // A gym session on its day is done; the walk on the rest day leaves it a rest day.
    const tuesdayDone = training(day(4), [session(day(1), "strength")]);
    expect(tuesdayDone).toMatchObject({ value: "1 of 4", state: "1 missed", tone: "out" });
    expect(
      tuesdayDone?.picture?.kind === "week" && tuesdayDone.picture.days.slice(0, 4).map((x) => x.status),
    ).toEqual(["rest", "done", "rest", "missed"]);
    // A week with nothing planned has nothing to judge.
    const idle = { plan: weekPlan(DEFAULT_PROFILE, [], DATE) } as unknown as WeekView;
    expect(homeFrom({ today: today(), week: idle }).tiles.find((t) => t.key === "training")).toMatchObject({
      value: "0 of 0",
      state: "Nothing planned",
      tone: "mute",
    });
    // Every planned session done on its day: the target is met.
    const all = [1, 3, 5].map((i) => session(day(i), "strength")).concat(session(day(6), "run"));
    expect(training(day(6), all)).toMatchObject({ value: "4 of 4", state: "Week done", tone: "good" });
  });

  it("words the pace of the weight trend, and marks only a sure wrong pace", () => {
    const paced = (where: string, sure: boolean) =>
      homeFrom({
        today: today(),
        body: { ...body, weight: { weighIns28: 20, pace: { where, sure, lossPct: [0, 1] } } } as never,
      }).tiles.find((t) => t.key === "body");
    expect(paced("on target", true)).toMatchObject({ state: "Inside target", tone: "good" });
    expect(paced("too fast", true)).toMatchObject({ state: "Faster than target", tone: "out" });
    expect(paced("gaining", true)).toMatchObject({ state: "Gaining", tone: "out" });
    expect(paced("slow", true)).toMatchObject({ state: "Slower than target", tone: "ink" });
    expect(paced("slow", false)).toMatchObject({ state: "Likely slower than target", tone: "mute" });
    expect(homeFrom({ today: today() }).tiles.find((t) => t.key === "body")?.state).toBe("Goal 71-72 kg");
    // Without a goal and without the Body view the tile only names the trend.
    const noGoal = today({ weight: { ...today().weight, goal: null } });
    expect(homeFrom({ today: noGoal }).tiles.find((t) => t.key === "body")).toMatchObject({
      state: "Trend",
      tone: "mute",
    });
  });

  it("splits a value from its unit", () => {
    expect(splitValue("61 bpm")).toEqual({ value: "61", unit: "bpm" });
    expect(splitValue("42 ms (7-night)")).toEqual({ value: "42", unit: "ms, 7-night" });
    expect(splitValue("6 h 05")).toEqual({ value: "6", unit: "h 05" });
    expect(splitValue("+0.3 C")).toEqual({ value: "+0.3", unit: "C" });
    expect(splitValue(null)).toEqual({ value: null, unit: null });
  });
});

describe("Home says each thing once", () => {
  it("keeps every tile in its place and counts the ones outside the range or target in one line", () => {
    // Arrange: the last night was short and its heart rate was above the range.
    const h = homeFrom({ today: today(), week, move, body });

    // Assert: the tiles do not move to the front; one line counts them.
    expect(h.tiles.map((t) => t.key)).toEqual(["sleep", "shr", "hrv", "steps", "training", "body"]);
    expect(h.tiles.filter((t) => t.tone === "out").map((t) => t.key)).toEqual(["sleep", "shr"]);
    expect(h.outside).toBe("2 outside your range or target");
    // Only the heart rate: a range. Only the short night: a target.
    const inRange = (r: ObsRow) => ({ ...r, points: r.points.map((p) => ({ ...p, out: null })) });
    const rows = today().chart.rows;
    const shrOnly = today({ lastNight: { asleepMin: 480 } as never });
    expect(homeFrom({ today: shrOnly }).outside).toBe("1 outside your range");
    const sleepOnly = today({ chart: { dates, rows: rows.map(inRange) } });
    expect(homeFrom({ today: sleepOnly }).outside).toBe("1 outside your target");
    // Nothing outside: no line.
    const calm = today({ lastNight: { asleepMin: 480 } as never, chart: { dates, rows: rows.map(inRange) } });
    expect(homeFrom({ today: calm }).outside).toBeNull();
    // Friday, with two gym days missed: Training is outside its target and stays in its place.
    const onFriday = homeFrom({ today: today({ date: day(4) }), week: weekOn(day(4)) });
    expect(onFriday.tiles.map((t) => t.key)).toEqual(["sleep", "shr", "hrv", "steps", "training", "body"]);
    expect(onFriday.outside).toBe("3 outside your range or target");
  });

  it("shows a night under the need in plain ink and keeps green for a target that was met", () => {
    const sleep = (asleepMin: number) =>
      homeFrom({ today: today({ lastNight: { asleepMin } as never }) }).tiles.find((t) => t.key === "sleep");
    expect(sleep(450)).toMatchObject({ value: "7 h 30", state: "of 8 h", tone: "ink" });
    expect(sleep(480)).toMatchObject({ value: "8 h 00", state: "Need met", tone: "good" });
    expect(sleep(365)).toMatchObject({ value: "6 h 05", state: "1 h 55 under need", tone: "out" });
  });
});

describe("homeView", () => {
  it("is the Home made from the same day's four views, with no one else in it", () => {
    const a = analyse(fixture());
    const h = homeView(a);
    expect(h).toEqual(
      homeFrom({ today: todayView(a), week: weekView(a), move: moveView(a), body: bodyView(a) }),
    );
    expect(h.tiles.map((t) => t.key).sort()).toEqual(["body", "hrv", "shr", "sleep", "steps", "training"]);
    expect(h.together).toBeNull();
  });
});
