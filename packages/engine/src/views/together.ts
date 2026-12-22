import type { Analysis } from "../analysis.ts";
import { type DayMap, rollingMean } from "../baseline.ts";
import { type Headroom, rhrState, type Verdict } from "../headroom.ts";
import type { IsoDate } from "../time.ts";
import { hm } from "../words.ts";
import { type HomeTile, sharedTiles } from "./home.ts";
import { moveView } from "./move.ts";
import { type Chart, lastDates, mapOf, personTone, pts, type Tone } from "./shared.ts";
import { onClock } from "./sleep.ts";
import { scoreFor, todayView } from "./today.ts";
import { type DayTrace, traceView } from "./trace.ts";
import { weekView } from "./week.ts";

/** One person's place on the Together page. */
export interface TogetherPerson {
  id: string;
  name: string;
  /** The person's colour on every shared chart: the first person blue, the second pink. */
  tone: Tone;
  today: {
    score: number | null;
    verdict: Verdict | null;
    /** Set while the score is provisional; the card then marks it and shows it smaller. */
    provisional: Headroom["provisional"];
    action: string;
    /** The reason as on the person's own pages, with the person's name where those say "you". */
    why: string;
  };
  /** The person's own Home tiles that can be compared, worded "own range". */
  tiles: HomeTile[];
  /** The person's day as a line, on their own clock. */
  trace: DayTrace;
}

/** One person's main sleep on the clock. */
export interface TogetherSpan {
  /** Minutes after 18:00 on the evening before the night's date, on the person's own clock. */
  start: number;
  end: number;
  asleepMin: number;
}

/** One night of everyone, in the order of the people; null for a person without that night. */
export interface TogetherNight {
  date: IsoDate;
  spans: Array<TogetherSpan | null>;
  /** Minutes in which everyone's main sleep ran at the same moment; null unless all have the night. */
  overlapMin: number | null;
}

export interface TogetherView {
  date: IsoDate;
  isToday: boolean;
  /** What the people share on this day, in one or two sentences. */
  lead: string;
  people: TogetherPerson[];
  /** The last two weeks of nights, oldest first; days on which nobody has a night are left out. */
  nights: TogetherNight[];
  charts: Chart[];
}

export interface TogetherInput {
  id: string;
  name: string;
  a: Analysis;
}

/** A person's lines on the four shared charts, without a colour. */
export interface TogetherSeries {
  score: Array<[IsoDate, number]>;
  asleep: Array<[IsoDate, number]>;
  steps: Array<[IsoDate, number]>;
  heart: Array<[IsoDate, number]>;
}

/**
 * One person's share of the Together page. It is plain data, made where that person's analysis
 * lives, so the page can be put together without two people's analyses in one place.
 */
export interface TogetherPart {
  date: IsoDate;
  isToday: boolean;
  person: Omit<TogetherPerson, "tone">;
  series: TogetherSeries;
  /** Minutes the night of the day was under the need, 0 when it was met; null without that night. */
  under: number | null;
  /** The main sleeps of the last two weeks, with their moments as epoch seconds. */
  nights: Array<TogetherSpan & { date: IsoDate; from: number; to: number }>;
}

const DAYS = 90;
const NIGHTS = 14;

/** One person's numbers and chart lines for the Together page. */
export function togetherPart({ id, name, a }: TogetherInput): TogetherPart {
  const d = a.ds.date;
  const dates = lastDates(d, DAYS);
  const t = todayView(a, name);
  const night = a.nights.get(d) ?? null;
  const asleepH: DayMap = new Map([...a.nights].map(([k, n]) => [k, (n.asleepMin + n.napMin) / 60]));
  // A day still running is not a day's steps yet, so the mean stops at yesterday.
  const stepDates = d === a.today ? dates.filter((x) => x < d) : dates;
  return {
    date: d,
    isToday: t.isToday,
    person: {
      id,
      name,
      today: {
        score: t.headroom.score,
        verdict: t.headroom.verdict,
        provisional: t.headroom.provisional,
        action: t.action,
        why: t.why,
      },
      tiles: sharedTiles({ today: t, week: weekView(a), move: moveView(a) }),
      trace: traceView(a),
    },
    under: night
      ? Math.max(0, Math.round(a.ds.profile.sleepNeedH * 60 - night.asleepMin - night.napMin))
      : null,
    nights: lastDates(d, NIGHTS).flatMap((date) => {
      const n = a.nights.get(date);
      if (!n) return [];
      const { start, end } = onClock(n.sleep);
      return [
        {
          date,
          start,
          end,
          asleepMin: n.asleepMin,
          from: n.sleep.start,
          to: n.sleep.end,
        },
      ];
    }),
    series: {
      score: pts(mapOf(dates, (x) => scoreFor(a, x).h.score)),
      asleep: pts(mapOf(dates, (x) => rollingMean(asleepH, x, 7, 4))),
      steps: pts(mapOf(stepDates, (x) => rollingMean(a.steps, x, 7, 4))),
      heart: pts(mapOf(dates, (x) => rhrState(a.shr, x)?.delta ?? null)),
    },
  };
}

/** Everyone's nights by date, and how long the sleeps of a night ran at the same moment. */
function sharedNights(parts: TogetherPart[]): TogetherNight[] {
  const dates = [...new Set(parts.flatMap((p) => p.nights.map((n) => n.date)))].sort();
  return dates.map((date) => {
    const ns = parts.map((p) => p.nights.find((n) => n.date === date) ?? null);
    const all = ns.filter((n) => n !== null);
    return {
      date,
      spans: ns.map((n) => n && { start: n.start, end: n.end, asleepMin: n.asleepMin }),
      overlapMin:
        all.length === parts.length && all.length > 1
          ? Math.max(0, Math.min(...all.map((n) => n.to)) - Math.max(...all.map((n) => n.from))) / 60
          : null,
    };
  });
}

/** What the people share: how each night stands against the person's need, and the time in bed together. */
function sharedLead(parts: TogetherPart[], nights: TogetherNight[]): string {
  if (parts.length < 2) return "Add a second person in Settings to see two people side by side.";
  const missing = parts.filter((p) => p.under === null).map((p) => p.person.name);
  if (missing.length)
    return `No sleep recorded for ${missing.join(" and ")}${parts[0]?.isToday ? " yet" : ""}.`;
  const slept = parts.every((p) => p.under === 0)
    ? `${parts.length === 2 ? "Both" : "Everyone"} slept as long as needed`
    : parts
        .map((p) => `${p.person.name} ${p.under ? `slept ${hm(p.under)} under need` : "slept enough"}`)
        .join(", ");
  const together = nights.find((n) => n.date === parts[0]?.date)?.overlapMin ?? null;
  return together === null ? `${slept}.` : `${slept}. In bed at the same time for ${hm(together)}.`;
}

/**
 * Everyone in the portal on the same charts, from each person's part. The order of the parts gives
 * each person their colour. Each line is that person's own number; where two people cannot be
 * compared in raw units (heart rate), the chart shows each against their own normal.
 */
export function mergeTogether(parts: TogetherPart[]): TogetherView {
  const line = (key: keyof TogetherSeries): Chart["series"] =>
    parts.map((p, i) => ({
      name: p.person.name,
      kind: "line" as const,
      tone: personTone(i),
      data: p.series[key],
    }));
  const charts: Chart[] = [
    {
      id: "score",
      title: "Headroom",
      unit: "",
      digits: 0,
      domain: [0, 100],
      series: line("score"),
      method: "headroom",
    },
    {
      id: "asleep",
      title: "Time asleep, 7-night mean",
      unit: "h",
      digits: 1,
      series: line("asleep"),
      method: "sleepNeed",
    },
    {
      id: "steps",
      title: "Steps a day, 7-day mean",
      unit: "steps",
      digits: 0,
      zero: true,
      series: line("steps"),
      method: "steps",
    },
    {
      id: "heart",
      title: "Sleeping heart rate against own normal",
      unit: "bpm",
      digits: 1,
      series: line("heart"),
      refs: [{ label: "Own normal", v: 0 }],
      method: "sleepingHr",
    },
  ];
  const nights = sharedNights(parts);
  return {
    date: parts[0]?.date ?? "",
    isToday: parts[0]?.isToday ?? true,
    lead: sharedLead(parts, nights),
    nights,
    people: parts.map((p, i) => ({ ...p.person, tone: personTone(i) })),
    charts,
  };
}

/** Everyone on the same charts, when every person's analysis is at hand. */
export function togetherView(input: TogetherInput[]): TogetherView {
  return mergeTogether(input.map(togetherPart));
}
