import type { DayMap } from "./baseline.ts";
import { benjaminiHochberg, type Comparison, lag1, sd, welch } from "./stats.ts";
import { addDays, type IsoDate } from "./time.ts";
import { hoursText, plural } from "./words.ts";

/** A yes/no fact about a day, for example "a workout started after 19:00". */
export interface Exposure {
  key: string;
  /** Text that completes "On days with ...". */
  label: string;
  /** The whole opening phrase, when "On days with ..." reads badly: "On scheduled days off". */
  when?: string;
  days: Map<IsoDate, boolean>;
}

/** A measured outcome. `lag` is days after the exposure day (1 = the night that ends the next morning). */
export interface Outcome {
  key: string;
  label: string;
  unit: string;
  values: DayMap;
  lag: number;
  /** Decimals to show. */
  digits: number;
  /** Which direction is better for the person: -1 lower is better, 1 higher is better, 0 neutral. */
  better: -1 | 0 | 1;
  /** The label is plural ("steps that day are ..."). */
  plural?: boolean;
  /** Words for a larger and a smaller value, when "higher" and "lower" read badly (bedtime: later, earlier). */
  words?: [string, string];
}

export interface Finding {
  exposure: string;
  outcome: string;
  /** The result alone, for example "On days with no work, steps that day are 3,802 higher." */
  short: string;
  /** The result with its means, interval and day counts. */
  sentence: string;
  /** The two means as text, on the days with it and on the others; null for a time of day. */
  means: [string, string] | null;
  effect: Comparison;
  q: number;
  /** Effect in SD units of the outcome. */
  size: number;
  goodOrBad: "better" | "worse" | "neutral";
}

export interface Watching {
  exposure: string;
  outcome: string;
  nYes: number;
  nNo: number;
}

/** The difference of a tested question with its 95% interval, as numbers in the outcome's unit. */
export interface Interval {
  diff: number;
  lo: number;
  hi: number;
  /**
   * The scale the interval is drawn on, to each side of zero: the widest end of any interval among
   * the tested questions with the same unit, so that the pictures of one unit can be compared.
   */
  span: number;
}

/** One row per question asked: what happened to it. */
export interface QuestionResult {
  exposure: string;
  outcome: string;
  status: "held" | "none" | "waiting";
  /**
   * For tested questions: the difference with its 95% interval, as text. A length of time is
   * hours and minutes ("+48 min (6 min to 1 h 36)"), and a zero has no sign.
   */
  effect: string | null;
  /** The same as numbers, for the picture of the row; null while the question waits for days. */
  interval: Interval | null;
  /**
   * How sure the result is, in one plain line: "Held up" when it passes the correction for many
   * questions, "Not after correcting for 10 questions" when its interval excludes zero but it does
   * not pass, "No clear difference" when its interval includes zero. A question that waits says
   * what it waits for.
   */
  sure: string;
  /** For a result that held: whether it works for the person or against. */
  tone: Finding["goodOrBad"] | null;
  nYes: number;
  nNo: number;
}

export interface PatternResult {
  findings: Finding[];
  watching: Watching[];
  tested: number;
  results: QuestionResult[];
}

/** A question is tested once each group, with the exposure and without it, has this many days. */
export const PATTERN_MIN_DAYS = 8;

/** A result holds up when its q value, after the correction for many questions, is below this. */
export const PATTERN_Q_MAX = 0.1;

function fmt(x: number, digits: number): string {
  return x.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** The size of an amount of the outcome, without a sign: hours as hours and minutes, else a number. */
function sizeText(o: Outcome, x: number): string {
  return o.unit === "h" ? hoursText(Math.abs(x)) : fmt(Math.abs(x), o.digits);
}

/** Which side of zero an amount is on once it is rounded for the page: 0 for one that reads as zero. */
function sideOf(o: Outcome, x: number): -1 | 0 | 1 {
  if (!/[1-9]/.test(sizeText(o, x))) return 0;
  return x < 0 ? -1 : 1;
}

/** An amount with its sign. A zero has none, so "-0.0" is never printed; `plus` marks a gain. */
function signedText(o: Outcome, x: number, plus = false): string {
  const side = sideOf(o, x);
  return `${side < 0 ? "-" : side > 0 && plus ? "+" : ""}${sizeText(o, x)}`;
}

/** The difference and its 95% interval as the row prints them: "+3,408 steps (821 to 5,995)". */
function effectText(o: Outcome, c: Comparison): string {
  const unit = o.unit === "h" ? "" : ` ${o.unit}`;
  return `${signedText(o, c.diff, true)}${unit} (${signedText(o, c.lo)} to ${signedText(o, c.hi)})`;
}

/**
 * How sure a tested question is, in one line. The interval is judged as the page prints it, so a
 * line never contradicts the numbers beside it: an end that reads as zero is zero.
 */
function sureText(o: Outcome, c: Comparison, held: boolean, questions: number): string {
  if (held) return "Held up";
  const lo = sideOf(o, c.lo);
  return lo !== 0 && lo === sideOf(o, c.hi)
    ? `Not after correcting for ${plural(questions, "question")}`
    : "No clear difference";
}

/**
 * Tests every exposure-outcome pair with Welch's test (variance inflated for autocorrelation) and
 * keeps those with q < 0.10 after Benjamini-Hochberg. Pairs with under 8 days in a group are watched.
 */
export function findPatterns(
  exposures: readonly Exposure[],
  outcomes: readonly Outcome[],
  pairs: ReadonlyArray<[string, string]>,
  qMax = PATTERN_Q_MAX,
): PatternResult {
  const tested: { e: Exposure; o: Outcome; c: Comparison; sdo: number }[] = [];
  const watching: Watching[] = [];
  const results: QuestionResult[] = [];
  for (const [ek, ok] of pairs) {
    const e = exposures.find((x) => x.key === ek);
    const o = outcomes.find((x) => x.key === ok);
    if (!e || !o) continue;
    const yes: number[] = [];
    const no: number[] = [];
    const ordered: number[] = [];
    for (const d of [...e.days.keys()].sort()) {
      const v = o.values.get(addDays(d, o.lag));
      if (v === undefined || !Number.isFinite(v)) continue;
      ordered.push(v);
      (e.days.get(d) ? yes : no).push(v);
    }
    if (yes.length < PATTERN_MIN_DAYS || no.length < PATTERN_MIN_DAYS) {
      watching.push({ exposure: e.label, outcome: o.label, nYes: yes.length, nNo: no.length });
      results.push({
        exposure: e.label,
        outcome: o.label,
        status: "waiting",
        effect: null,
        interval: null,
        sure: `Needs ${PATTERN_MIN_DAYS} days each way`,
        tone: null,
        nYes: yes.length,
        nNo: no.length,
      });
      continue;
    }
    const c = welch(yes, no, lag1(ordered));
    const sdo = sd(ordered);
    if (c && sdo) tested.push({ e, o, c, sdo });
  }
  const qs = benjaminiHochberg(tested.map((t) => t.c.p));
  // One scale for each unit: the widest end of any interval among the questions with that unit.
  const spans = new Map<string, number>();
  for (const { o, c } of tested)
    spans.set(o.unit, Math.max(spans.get(o.unit) ?? 0, Math.abs(c.lo), Math.abs(c.hi)));
  const findings: Finding[] = [];
  tested.forEach((t, i) => {
    const q = qs[i] as number;
    const { e, o, c } = t;
    const higher = c.diff > 0;
    const dir = o.better === 0 ? "neutral" : (higher ? 1 : -1) === o.better ? "better" : "worse";
    const held = q < qMax;
    results.push({
      exposure: e.label,
      outcome: o.label,
      status: held ? "held" : "none",
      effect: effectText(o, c),
      interval: { diff: c.diff, lo: c.lo, hi: c.hi, span: spans.get(o.unit) as number },
      sure: sureText(o, c, held, tested.length),
      tone: held ? dir : null,
      nYes: c.nA,
      nNo: c.nB,
    });
    if (!held) return;
    const [more, less] = o.words ?? ["higher", "lower"];
    // A length of time carries its own unit; a count whose label starts with its unit needs none.
    const unit = o.unit === "h" || o.unit === o.label.split(" ")[0] ? "" : ` ${o.unit}`;
    const amount = `${sizeText(o, c.diff)}${unit}`;
    const short = `${e.when ?? `On days with ${e.label}`}, ${o.label} ${o.plural ? "were" : "was"} ${amount} ${higher ? more : less} on average`;
    const sentence = `${short} (${fmt(c.meanA, o.digits)} against ${fmt(c.meanB, o.digits)}; 95% interval of the difference ${signedText(o, c.lo)} to ${signedText(o, c.hi)}; ${c.nA} and ${c.nB} days).`;
    findings.push({
      exposure: e.key,
      outcome: o.key,
      short: `${short}.`,
      sentence,
      means:
        o.words?.[0] === "later"
          ? null
          : [`${sizeText(o, c.meanA)}${unit}`, `${sizeText(o, c.meanB)}${unit}`],
      effect: c,
      q,
      size: Math.abs(c.diff) / t.sdo,
      goodOrBad: dir,
    });
  });
  findings.sort((a, b) => a.q - b.q || b.size - a.size);
  const order = { held: 0, none: 1, waiting: 2 };
  results.sort((x, y) => order[x.status] - order[y.status]);
  return { findings, watching, tested: tested.length, results };
}

/** Days at or above the median of `values` (needs 14 days). */
export function aboveMedian(values: DayMap): Map<IsoDate, boolean> | null {
  const vs = [...values.values()];
  if (vs.length < 14) return null;
  const s = [...vs].sort((a, b) => a - b);
  const med = s[Math.floor(s.length / 2)] as number;
  return new Map([...values].map(([d, v]) => [d, v >= med]));
}
