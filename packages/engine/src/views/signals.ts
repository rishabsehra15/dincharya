/**
 * One state for each signal of a day. A value is judged here once, and every tile, fact, lead and
 * card takes its colour and its words from the result.
 */

import { type Pace, weighInsText } from "../body.ts";
import { isShortNight } from "../headroom.ts";
import type { IsoDate } from "../time.ts";
import { hm, RANGE_FORMING, targetHours } from "../words.ts";
import type { ObsRow } from "./shared.ts";

/** Outside the range or target, inside it, a range that is still forming, or nothing measured. */
export type SignalState = "out" | "in" | "forming" | "none";

/**
 * How a state is drawn. Orange: outside the range or target. Green: a target that was met, and
 * nothing else. Ink: inside the range, or under a target without having missed it. Grey: nothing
 * is judged yet.
 */
export type StateTone = "out" | "good" | "ink" | "mute";

export interface Signal {
  state: SignalState;
  tone: StateTone;
  /** The number as it is shown, or null when there is none: "63 bpm", "7 h 30". */
  value: string | null;
  /**
   * The number against the person's own range or target, in a few words that do not repeat it:
   * "Above your range", "of 8 h", "Range: 5 of 14 nights".
   */
  text: string;
  /** The number and the words on one line: "63 bpm, above your range", "7 h 30 of 8 h". */
  line: string;
}

/** Whose range the words name: the reader's own page says "your", a page of several people "own". */
export type Whose = "your" | "own";

const int = (n: number) => Math.round(n).toLocaleString("en-GB");

const lowerFirst = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

function signal(state: SignalState, tone: StateTone, value: string | null, text: string): Signal {
  // Words that go on from the number ("of 8 h") follow it without a comma.
  const join = text.startsWith("of ") ? " " : ", ";
  const line = value === null ? text : `${value}${join}${lowerFirst(text)}`;
  return { state, tone, value, text, line };
}

const NO_NIGHT = "No night recorded";

/**
 * A night signal (sleeping heart rate, HRV) on `date`, from its chart row: the row's point holds
 * whether the night is outside the range, so the chart, the tile and the fact cannot disagree.
 */
export function nightSignal(row: ObsRow | undefined, date: IsoDate, whose: Whose = "your"): Signal {
  const p = row?.points.find((x) => x.date === date);
  if (!row || !p || (p.v === null && p.line === null)) return signal("none", "mute", null, NO_NIGHT);
  // The number is the one that is judged. Where that is the 7-night mean, or without a reading of
  // the night itself, the mean is the number and says so.
  const judged = row.nights === "context" && p.line !== null && p.band !== null;
  const value =
    p.v !== null && !judged
      ? `${p.v.toFixed(row.digits)} ${row.unit}`.trim()
      : `${(p.line as number).toFixed(row.digits)} ${row.unit} (7-night)`;
  // The row says what its range waits for; a row that holds no count can only say that it forms.
  if (!p.band) return signal("forming", "mute", value, row.wait ?? RANGE_FORMING);
  if (p.out) return signal("out", "out", value, `${p.out === "high" ? "Above" : "Below"} ${whose} range`);
  return signal("in", "ink", value, `In ${whose} range`);
}

/** Time asleep (naps included) against the need: short, under the need without being short, or met. */
export function sleepSignal(asleepMin: number | null, needH: number): Signal {
  if (asleepMin === null) return signal("none", "mute", null, NO_NIGHT);
  const need = needH * 60;
  const value = hm(asleepMin);
  if (isShortNight(asleepMin, need)) return signal("out", "out", value, `${hm(need - asleepMin)} under need`);
  if (Math.round(asleepMin) < need) return signal("in", "ink", value, `of ${targetHours(needH)}`);
  return signal("in", "good", value, "Need met");
}

/** Steps against the goal. A day still running is not behind its goal yet; a finished day under it is. */
export function stepsSignal(steps: number | null, goal: number, live: boolean): Signal {
  if (steps === null) return signal("none", "mute", null, "No steps yet");
  const value = int(steps);
  if (steps >= goal) return signal("in", "good", value, "Goal reached");
  const left = int(goal - steps);
  return live
    ? signal("in", "ink", value, `${left} to goal`)
    : signal("out", "out", value, `${left} under goal`);
}

const PACE_WORD: Record<Pace["where"], string> = {
  gaining: "Gaining",
  slow: "Slower than target",
  "on target": "On target",
  "too fast": "Faster than target",
};

/**
 * The weight pace against the target band. Only a pace whose whole interval agrees is judged:
 * on target is a target met, gaining or faster than the target is outside it.
 */
export function paceSignal(pace: Pace | null, weighIns28: number): Signal {
  if (!pace) return signal("forming", "mute", null, weighInsText(weighIns28));
  const word = PACE_WORD[pace.where];
  if (!pace.sure) return signal("forming", "mute", null, `Likely ${word.toLowerCase()}`);
  if (pace.where === "on target") return signal("in", "good", null, word);
  if (pace.where === "slow") return signal("in", "ink", null, word);
  return signal("out", "out", null, word);
}

/** The colour of a number that has a limit on one side only: orange past it, plain ink inside. */
export const limitTone = (out: boolean): StateTone => (out ? "out" : "ink");
