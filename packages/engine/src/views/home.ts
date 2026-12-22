/**
 * The phone Home: one small shape for one person and one day, made from the views the portal
 * already serves. Every number here is from those views, and every state from the functions those
 * views use; this module only picks and places them. Home says each thing once.
 */

import type { Budget } from "../activity.ts";
import type { Analysis } from "../analysis.ts";
import { TREND_GAP_DAYS } from "../body.ts";
import type { Headroom, Verdict } from "../headroom.ts";
import type { DayStatus } from "../training.ts";
import { type BodyView, bodyView, weightState } from "./body.ts";
import { type MoveView, moveView } from "./move.ts";
import type { ObsPoint, ObsRow } from "./shared.ts";
import { nightSignal, type Signal, type StateTone, sleepSignal, stepsSignal, type Whose } from "./signals.ts";
import { type TodayView, todayView } from "./today.ts";
import { type WeekView, weekView } from "./week.ts";

/** One night of a signal for a tile's picture. */
export interface NightMark {
  date: string;
  v: number | null;
  band: [number, number] | null;
  out: boolean;
  /** A night that is not judged on its own: drawn small and grey. */
  quiet: boolean;
}

export type Picture =
  | { kind: "nights"; marks: NightMark[] }
  | { kind: "bars"; days: Array<{ date: string; v: number | null }>; target: number | null }
  | { kind: "line"; days: Array<{ date: string; v: number }> }
  | { kind: "week"; days: Array<{ date: string; status: DayStatus; word: string }> };

export type TileKey = "sleep" | "shr" | "hrv" | "steps" | "training" | "body";

export interface HomeTile {
  key: TileKey;
  label: string;
  /** The screen the tile opens. */
  to: string;
  /** The number, or null when there is none; `state` then says what is missing. */
  value: string | null;
  unit: string | null;
  /** The number against the person's own range or target, in a few words. */
  state: string;
  tone: StateTone;
  /** One more line under the state, where a tile has one: the bedtime for tonight on Sleep. */
  note: string | null;
  picture: Picture | null;
}

export interface Home {
  date: string;
  isToday: boolean;
  /** All the hero holds: the score, one action, one reason and one small line of meta. */
  score: {
    value: number | null;
    /** Null on a day without a verdict: no score yet, or a provisional one. */
    verdict: Verdict | null;
    provisional: Headroom["provisional"];
    action: string;
    why: string;
    /** The score of the day before and the signals counted: "Yesterday 54, 2 of 3 signals". */
    meta: string | null;
    calc: string[];
    /** The three parts of the score, each 0 to 100, or what a part still waits for. */
    parts: Array<{
      key: "hrv" | "rhr" | "sleep";
      label: string;
      score: number | null;
      low: boolean;
      wait: string | null;
    }>;
  };
  /** How many tiles are outside the range or target: "2 outside your range". Null when none is. */
  outside: string | null;
  /** Always in the same places: Sleep, Sleeping HR, HRV, Steps, Training, Body. */
  tiles: HomeTile[];
  /** The night signals that no tile shows. */
  nights: { dates: string[]; rows: ObsRow[] };
  /**
   * Everyone's score, when the portal holds two people or more. One person's view cannot know the
   * others, so this is null here and the caller that can read everyone fills it.
   */
  together: Array<{
    id: string;
    name: string;
    tone: string;
    action: string;
    score: number | null;
    provisional: boolean;
    /** The day the score is of. It is the day before where a person's own day has not come yet. */
    date: string;
  }> | null;
  /** How the day's minutes were spent so far, when the tracker was worn. */
  /** The day's minutes; `to` is the time they are counted to when the readings are behind the clock. */
  day: { budget: Budget; upTo: number; to: string | null } | null;
}

export interface HomeInput {
  today: TodayView;
  week?: WeekView | undefined;
  move?: MoveView | undefined;
  body?: BodyView | undefined;
}

const DAY_MS = 86_400_000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const daysApart = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);

/** "61 bpm" as a number and its unit; "42 ms (7-night)" keeps what the number is. */
export function splitValue(text: string | null): { value: string | null; unit: string | null } {
  if (!text) return { value: null, unit: null };
  const m = /^([+-]?\d[\d.,]*)\s+(.+)$/.exec(text);
  if (!m) return { value: text, unit: null };
  return { value: m[1] as string, unit: (m[2] as string).replace(/\s*\((.+)\)$/, ", $1") };
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekday = (date: string) => WEEKDAY[new Date(`${date}T12:00:00Z`).getUTCDay()] as string;

/**
 * The night a tile shows: the night of the viewed date or, while today's own reading has not
 * arrived, the newest night before it that was measured. `late` says the night is an earlier one,
 * so the tile names its day. A 7-night mean without a reading of that night counts only when
 * there is nothing measured to show.
 */
function shownNight(row: ObsRow, today: TodayView): { p: ObsPoint; late: boolean } | null {
  const p = row.points.find((x) => x.date === today.date);
  if (p && p.v !== null) return { p, late: false };
  if (today.isToday) {
    const before = row.points.filter((x) => x.date < today.date && x.v !== null).at(-1);
    if (before) return { p: before, late: true };
  }
  return p && p.line !== null ? { p, late: false } : null;
}

/**
 * What a night tile says when it has no night to show. On the day itself the tile looked through
 * the row's nights (two weeks) for an earlier one, so it says how far it looked; a night further
 * back may exist. A past day is asked about that day only.
 */
const noNight = (row: ObsRow | undefined, today: TodayView) =>
  today.isToday && row ? `No night in ${row.points.length} days` : "No night recorded";

/**
 * A state of an earlier night, named by its day: "Sun: above your range", "Sun night, of 8 h".
 * A wait is a count as it stands now, so it carries no day.
 */
function onDay(date: string, s: Signal): string {
  if (s.state === "forming") return s.text;
  if (s.text.startsWith("of ")) return `${weekday(date)} night, ${s.text}`;
  return `${weekday(date)}: ${s.text.charAt(0).toLowerCase()}${s.text.slice(1)}`;
}

function nightTile(
  today: TodayView,
  key: "shr" | "hrv",
  label: string,
  days: number,
  whose: Whose = "your",
): HomeTile {
  const row = today.chart.rows.find((r) => r.key === key);
  const base = { key, label, to: "/heart", note: null } as const;
  if (!row) return { ...base, value: null, unit: null, state: "No data yet", tone: "mute", picture: null };
  const night = shownNight(row, today);
  if (!night)
    return {
      ...base,
      value: null,
      unit: null,
      state: noNight(row, today),
      tone: "mute",
      picture: nights(row, days),
    };
  const s = nightSignal(row, night.p.date, whose);
  return {
    ...base,
    ...splitValue(s.value),
    state: night.late ? onDay(night.p.date, s) : s.text,
    tone: s.tone,
    picture: nights(row, days),
  };
}

function nights(row: ObsRow, days: number): Picture {
  return {
    kind: "nights",
    marks: row.points.slice(-days).map((p) => ({
      date: p.date,
      // Where the 7-night mean is what is judged, the picture shows that line's value.
      v: row.nights === "context" && p.line !== null ? p.line : p.v,
      band: p.band,
      out: p.out !== null,
      quiet: row.nights === "context" && p.line === null,
    })),
  };
}

function sleepTile(today: TodayView, days: number): HomeTile {
  const row = today.chart.rows.find((r) => r.key === "sleep");
  const n = today.lastNight;
  const picture = row ? nights(row, days) : null;
  // The bedtime for tonight sits here, with the sleep it is about.
  const base = {
    key: "sleep",
    label: "Sleep",
    to: "/sleep",
    unit: null,
    note: today.tonight,
    picture,
  } as const;
  if (n) {
    const s = sleepSignal(n.asleepMin, today.sleep.needH);
    return { ...base, value: s.value, state: s.text, tone: s.tone };
  }
  // Today's night has not arrived: the newest night before it, named by its day. The row holds
  // hours asleep, naps included.
  const night = row ? shownNight(row, today) : null;
  if (!night || night.p.v === null) return { ...base, value: null, state: noNight(row, today), tone: "mute" };
  const s = sleepSignal(night.p.v * 60, today.sleep.needH);
  return { ...base, value: s.value, state: onDay(night.p.date, s), tone: s.tone };
}

function stepsTile(today: TodayView, move: MoveView | undefined, days: number): HomeTile {
  const d = today.day;
  const series = move?.charts.find((c) => c.id === "steps")?.series.find((x) => x.kind === "bars");
  const by = new Map((series?.data ?? []).map((x) => [x[0], x[1]]));
  const picture: Picture | null = series
    ? {
        kind: "bars",
        days: Array.from({ length: days }, (_, i) => {
          const date = addDays(today.date, i - days + 1);
          return { date, v: by.get(date) ?? null };
        }),
        target: d.goal,
      }
    : null;
  const s = stepsSignal(d.steps, d.goal, today.isToday);
  return {
    key: "steps",
    label: "Steps",
    to: "/move",
    value: s.value,
    unit: null,
    state: s.text,
    tone: s.tone,
    note: null,
    picture,
  };
}

/**
 * The week's planned sessions against the plan's own day statuses. The tile says where the week
 * stands; what to do today is the hero's action line and is not repeated here.
 */
function trainingTile(week: WeekView | undefined): HomeTile {
  const base = { key: "training", label: "Training", to: "/training", note: null } as const;
  if (!week) return { ...base, value: null, unit: null, state: "No plan yet", tone: "mute", picture: null };
  const { plan } = week;
  const done = plan.done.gym + plan.done.run;
  const planned = plan.planned.gym + plan.planned.run;
  const missed = plan.missed.gym + plan.missed.run;
  const [state, tone]: [string, StateTone] =
    missed > 0
      ? [`${missed} missed`, "out"]
      : planned === 0
        ? ["Nothing planned", "mute"]
        : done >= planned
          ? ["Week done", "good"]
          : ["On plan", "ink"];
  return {
    ...base,
    value: `${done} of ${planned}`,
    unit: "sessions",
    state,
    tone,
    picture: { kind: "week", days: plan.days.map(({ date, status, word }) => ({ date, status, word })) },
  };
}

function bodyTile(today: TodayView, body: BodyView | undefined, days: number): HomeTile {
  const w = today.weight;
  const trend = body?.charts.find((c) => c.id === "weight")?.series.find((x) => x.name === "Trend");
  const from = addDays(today.date, -days + 1);
  const inWindow = (trend?.data ?? []).filter((x) => x[0] >= from && x[0] <= today.date);
  // The picture is the trend since it last started again: a line is never drawn across a gap.
  const restart = inWindow.findLastIndex(
    (x, i) => i > 0 && daysApart((inWindow[i - 1] as (typeof inWindow)[number])[0], x[0]) > TREND_GAP_DAYS,
  );
  const line = inWindow.slice(Math.max(0, restart));
  const picture: Picture | null =
    line.length > 1 ? { kind: "line", days: line.map((x) => ({ date: x[0], v: x[1] })) } : null;
  const base = { key: "body", label: "Body", to: "/body", note: null, picture } as const;
  if (w.trend === null) return { ...base, value: null, unit: null, state: "No weigh-ins yet", tone: "mute" };
  // The same state as on the Body page: the pace verdict, the provisional rate, or the weigh-ins
  // counted. Without the Body view there is none: the tile names the goal.
  const s = body ? weightState(body.weight) : null;
  return {
    ...base,
    value: w.trend.toFixed(1),
    // The number is the trend, not a weigh-in, and says so, as Today's weight panel does.
    unit: "kg trend",
    state: s ? s.text : w.goal ? `Goal ${w.goal}` : "Trend",
    tone: s ? s.tone : "mute",
  };
}

/**
 * The tiles that can stand beside another person's, in Home's order and with Home's numbers and
 * states. Body is left out: two people's weights are not a comparison.
 */
export function sharedTiles(input: HomeInput, nightsShown = 14): HomeTile[] {
  const { today, week, move } = input;
  return [
    sleepTile(today, nightsShown),
    nightTile(today, "shr", "Sleeping HR", nightsShown, "own"),
    nightTile(today, "hrv", "HRV", nightsShown, "own"),
    stepsTile(today, move, nightsShown),
    trainingTile(week),
  ];
}

/** The night signals that a tile shows. The night chart on Home leaves them out. */
const TILE_ROWS = new Set(["shr", "hrv", "sleep"]);
/** The tiles judged against the person's own range; the others are judged against a target. */
const RANGE_TILES = new Set<TileKey>(["shr", "hrv"]);

/** "2 outside your range", "1 outside your target", or both words when the tiles are of both kinds. */
function outsideLine(tiles: HomeTile[]): string | null {
  const out = tiles.filter((t) => t.tone === "out");
  if (!out.length) return null;
  const range = out.some((t) => RANGE_TILES.has(t.key));
  const target = out.some((t) => !RANGE_TILES.has(t.key));
  return `${out.length} outside your ${range && target ? "range or target" : range ? "range" : "target"}`;
}

const PARTS = [
  { key: "sleep", label: "Sleep", state: "sleep" },
  { key: "rhr", label: "Sleeping HR", state: "shr" },
  { key: "hrv", label: "HRV", state: "hrv" },
] as const;

/** The parts in a fixed order, low where the signal itself is outside its range or target. */
function partsOf(today: TodayView): Home["score"]["parts"] {
  const h = today.headroom;
  return PARTS.flatMap(({ key, label, state }): Home["score"]["parts"] => {
    const part = h.parts.find((p) => p.key === key);
    if (part)
      return [
        { key, label, score: Math.round(part.score), low: today.states[state].state === "out", wait: null },
      ];
    const waits = key === "sleep" ? undefined : today.waits[key];
    return waits ? [{ key, label, score: null, low: false, wait: waits }] : [];
  });
}

/** The Home shape for one person and one day. `nights` is how many days a tile's picture shows. */
export function homeFrom(input: HomeInput, nightsShown = 14): Home {
  const { today, week, move, body } = input;
  const h = today.headroom;
  const tiles = [
    sleepTile(today, nightsShown),
    nightTile(today, "shr", "Sleeping HR", nightsShown),
    nightTile(today, "hrv", "HRV", nightsShown),
    stepsTile(today, move, nightsShown),
    trainingTile(week),
    bodyTile(today, body, 28),
  ];
  // Short enough for one line beside the gauge: the score of the day before, then the signals counted.
  const before = today.since ? `Yesterday ${today.since.yesterday}` : null;
  const counted =
    h.score !== null && today.signals.counted < today.signals.of
      ? `${today.signals.counted} of ${today.signals.of} signals`
      : null;
  return {
    date: today.date,
    isToday: today.isToday,
    score: {
      value: h.score,
      verdict: h.verdict,
      provisional: h.provisional,
      action: today.action,
      why: today.why,
      meta: [before, counted].filter((x) => x !== null).join(", ") || null,
      calc: today.calc,
      parts: partsOf(today),
    },
    outside: outsideLine(tiles),
    tiles,
    nights: { dates: today.chart.dates, rows: today.chart.rows.filter((r) => !TILE_ROWS.has(r.key)) },
    together: null,
    day: today.day.budget ? { budget: today.day.budget, upTo: today.day.upTo, to: today.day.to } : null,
  };
}

/** The Home of the day an analysis is for. */
export function homeView(a: Analysis): Home {
  return homeFrom({ today: todayView(a), week: weekView(a), move: moveView(a), body: bodyView(a) });
}
