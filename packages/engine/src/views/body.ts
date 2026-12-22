import type { Analysis } from "../analysis.ts";
import {
  bmi,
  FFMI_MEDIAN,
  ffmi,
  goalDistance,
  goalText,
  lossTargetKg,
  type Maintenance,
  maintenance,
  type Pace,
  type Projection,
  type ProvisionalRate,
  paceOf,
  project,
  provisionalRate,
  type Rate,
  rateInterval,
  rateText,
  rateValue,
  SCAN_MDC,
  type ScanChange,
  scanChange,
  TREND_GAP_DAYS,
  WEIGHT_AXIS_MIN_KG,
  weighInsIn,
  weighInsText,
  weightRate,
  whtr,
} from "../body.ts";
import { addDays, type IsoDate } from "../time.ts";
import type { BodyScan, Measurement, PlanPhase } from "../types.ts";
import { plural } from "../words.ts";
import { type Chart, pts } from "./shared.ts";
import { limitTone, paceSignal, type Signal, type StateTone } from "./signals.ts";

/**
 * What the goal asks of the weight now: a loss (the trend is above the goal), nothing more (the
 * goal is reached), a gain (the trend is below it), or nothing (no goal, or no weigh-in yet).
 */
export type GoalAim = "lose" | "reached" | "gain" | "none";

/** The weight's pace against its target: what Body, the Week review and the Home tile all show. */
export interface WeightPace {
  trend: number | null;
  weighIns28: number;
  rate: Rate | null;
  /** The rate with its interval, signs kept, ready to show. */
  rateText: string | null;
  /** The full rate in two parts: "-0.62 kg a week" and "Between -0.67 and -0.57". */
  full: { value: string; interval: string } | null;
  /**
   * A first estimate while the full rule is not met: the rate ("-0.50 kg a week") and its
   * interval ("Between -0.81 and -0.19"). It is shown muted and marked; no change is advised from
   * it, and no goal date or maintenance is made from it.
   */
  provisional: { rate: ProvisionalRate; value: string; interval: string } | null;
  goal: {
    low: number;
    high: number;
    label: string;
    /** "71-72 kg", or "72 kg" for one weight. */
    text: string;
    /**
     * The way from the trend to the goal: the edge of the goal nearer to the trend, the
     * kilograms to it (0 once reached) and the words for it. Null without a weigh-in.
     */
    way: { edge: number; kg: number; text: string; tone: StateTone } | null;
  } | null;
  aim: GoalAim;
  /**
   * The target loss in the unit of the pace, from the profile's percent band and the trend:
   * "Target: lose 0.40 to 0.81 kg a week". Only a goal that is a loss has one.
   */
  target: { minKg: number; maxKg: number; text: string } | null;
  /** Where the full rate sits against the target, and whether the whole interval agrees. */
  pace: Pace | null;
  /**
   * Where the rate on the page (full or provisional) stands against the target, and that in
   * words: "inside target", "likely slower than target". A provisional rate has no colour.
   */
  verdict: { where: Pace["where"]; text: string; tone: StateTone } | null;
  /** The line under the pace: its interval, then the target and the verdict. Null without a weigh-in. */
  paceNote: string | null;
  /** The answer in one line, for the top of the page. It holds the count of weigh-ins while a rate waits for them. */
  lead: string;
  /** The one state every page shows: the pace verdict, the provisional rate, or the weigh-ins counted. */
  state: Signal;
}

export interface BodyView {
  date: IsoDate;
  weight: WeightPace & {
    latest: number | null;
    latestDate: IsoDate | null;
    /** Goal dates, from the full rate only. */
    projection: Projection | null;
    maintenance: Maintenance | null;
    plannedIntake: number | null;
    /**
     * How the weight chart is drawn: its trend line breaks over more than `gapDays` days without
     * a weigh-in, and its axis is fitted to the values and shows at least `minSpanKg`.
     */
    chart: { gapDays: number; minSpanKg: number };
  };
  /** The value, its band, and the healthy range of the bands in use: from the first up to the second. */
  bmi: { value: number; band: string; healthy: [number, number] } | null;
  /** Waist-to-height from a measurement taken the way the reference bands were defined (midway between rib and hip). */
  waist: { cm: number; date: IsoDate; ratio: number; band: string; tone: StateTone } | null;
  /** Latest waist readings at other sites: shown as ratios, never put in a band. */
  waistOther: Array<{ site: "stomach" | "waist"; cm: number; date: IsoDate; ratio: number }>;
  /** Fat-free mass index from the latest scan, with the median for young adults of the person's sex. */
  ffmi: { value: number; normalised: number; median: number; group: string } | null;
  scans: Array<BodyScan & { leanKg: number | null }>;
  scanChange: ScanChange | null;
  measurements: Measurement[];
  phases: Array<PlanPhase & { state: "done" | "now" | "next" }>;
  charts: Chart[];
}

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** A signal that is words only: the weight's state has no number of its own. */
const words = (state: Signal["state"], tone: StateTone, text: string): Signal => ({
  state,
  tone,
  value: null,
  text,
  line: text,
});

/** Where a pace stands against the target, in the words every page uses. */
const VERDICT: Record<Pace["where"], string> = {
  gaining: "gaining",
  slow: "slower than target",
  "on target": "inside target",
  "too fast": "faster than target",
};

/** The same for the lead, which speaks to the person. */
const LEAD_VERDICT: Record<Pace["where"], string> = {
  gaining: "while your target is a loss",
  slow: "slower than your target",
  "on target": "inside your target",
  "too fast": "faster than your target",
};

/** A full rate whose interval reaches past an edge of the target is only likely where it is. */
const verdictText = (pace: Pace) => `${pace.sure ? "" : "likely "}${VERDICT[pace.where]}`;

/**
 * The weight's one state. A goal that is reached says so. Else the full rate's verdict against
 * the target, in its colour; a rate with nothing to be judged against, or a provisional one, as
 * the rate itself; and before any rate, the weigh-ins counted.
 */
export function weightState(
  w: Pick<WeightPace, "pace" | "weighIns28" | "provisional" | "goal" | "full">,
): Signal {
  if (w.goal?.way?.kg === 0) return words("in", w.goal.way.tone, w.goal.way.text);
  if (w.pace) return words(...stateOf(w.pace, w.weighIns28), capital(verdictText(w.pace)));
  if (w.full) return words("none", "mute", w.full.value);
  if (w.provisional) return words("forming", "mute", `${w.provisional.value}, provisional`);
  return words("forming", "mute", weighInsText(w.weighIns28));
}

/**
 * The rate in one line, for a panel that has room for the number: "-0.62 kg a week, inside
 * target", "-0.50 kg a week, provisional", or the weigh-in count while there is no rate.
 */
export function rateLine(w: Pick<WeightPace, "pace" | "weighIns28" | "provisional" | "full">): string {
  if (w.full) return w.pace ? `${w.full.value}, ${verdictText(w.pace)}` : w.full.value;
  if (w.provisional) return `${w.provisional.value}, provisional`;
  return weighInsText(w.weighIns28);
}

/** Only a pace whose whole interval agrees is judged, and coloured: the rule every signal shares. */
function stateOf(pace: Pace, weighIns28: number): [Signal["state"], StateTone] {
  const s = paceSignal(pace, weighIns28);
  return [s.state, s.tone];
}

/** "Losing 0.62 kg a week", "Gaining 0.20 kg a week", or "Weight is level" for a rate shown as 0.00. */
function moving(rate: Rate): string {
  const kg = Math.abs(rate.kgPerWeek).toFixed(2);
  if (kg === "0.00") return "Weight is level";
  return `${rate.kgPerWeek < 0 ? "Losing" : "Gaining"} ${kg} kg a week`;
}

/** What the goal asks of the weight now, from the way to it: reached is the same "reached" the page shows. */
function aimOf(trend: number | null, goal: WeightPace["goal"]): GoalAim {
  if (trend === null || !goal?.way) return "none";
  if (goal.way.kg === 0) return "reached";
  return trend > goal.way.edge ? "lose" : "gain";
}

/** The weight's pace against its target, as it stood on the viewed date. */
export function weightPace(a: Analysis): WeightPace {
  const date = a.ds.date;
  const p = a.ds.profile;
  const lastD =
    [...a.weight.keys()]
      .filter((d) => d <= date)
      .sort()
      .at(-1) ?? null;
  // Weight comes from weigh-ins only. A scan's own weight (clothed, at another time of day) is
  // kept inside the scan for its fat and lean mass and is never shown or used as a weight.
  const trend = lastD ? (a.weightTrend.get(lastD) as number) : null;
  const rate = weightRate(a.weight, date);
  const early = rate ? null : provisionalRate(a.weight, date);
  const weighIns28 = weighInsIn(a.weight, date);
  const goal = p.goal
    ? {
        low: p.goal.weightLowKg,
        high: p.goal.weightHighKg,
        label: p.goal.label,
        text: goalText(p.goal.weightLowKg, p.goal.weightHighKg),
        way: trend === null ? null : wayTo(trend, p.goal.weightLowKg, p.goal.weightHighKg),
      }
    : null;

  // Only a goal that is a loss has a loss target. It is the percent band taken from the trend.
  const aim = aimOf(trend, goal);
  const kg = aim === "lose" && trend !== null ? lossTargetKg(p.lossRatePct, trend) : null;
  const target = kg
    ? {
        minKg: kg.min,
        maxKg: kg.max,
        text: `Target: lose ${kg.min.toFixed(2)} to ${kg.max.toFixed(2)} kg a week`,
      }
    : null;
  const pace = rate && kg ? paceOf(rate, kg) : null;
  const full = rate ? { value: rateValue(rate), interval: capital(rateInterval(rate)) } : null;
  const provisional = early
    ? { rate: early, value: rateValue(early), interval: capital(rateInterval(early)) }
    : null;
  const state = weightState({ pace, weighIns28, provisional, goal, full });

  // The rate on the page, and where it stands. A provisional one is placed and never judged.
  const shown = rate ?? early;
  const first = early && kg ? paceOf(early, kg) : null;
  const verdict = pace
    ? { where: pace.where, text: verdictText(pace), tone: state.tone }
    : first
      ? { where: first.where, text: VERDICT[first.where], tone: "mute" as const }
      : null;

  const basis = shown
    ? `${capital(rateInterval(shown))}${rate ? `, from ${plural(rate.n, "weigh-in")}` : ""}. `
    : "";
  // Without a loss target the line says why there is none; without a weigh-in there is no line.
  const noTarget =
    trend === null
      ? null
      : aim === "reached"
        ? "No loss target: the goal is reached."
        : aim === "gain"
          ? "No loss target: the goal is above the trend."
          : "No target: no weight goal is set.";
  const against = target ? (verdict ? `${target.text}, ${verdict.text}.` : target.text) : noTarget;

  const count = weighInsText(weighIns28);
  const reached = aim === "reached" ? "Goal reached. " : "";
  let lead = `${reached}Weigh in each morning: ${count} for a weekly rate.`;
  if (shown) {
    const likely = pace && !pace.sure && pace.where !== "gaining" ? "likely " : "";
    const answer = verdict
      ? `${moving(shown)}, ${likely}${LEAD_VERDICT[verdict.where]}.`
      : aim === "reached"
        ? `${reached}${moving(shown)}.`
        : aim === "gain"
          ? `${moving(shown)}. Your goal is above your weight, so there is no loss target.`
          : `${moving(shown)}. No weight goal is set, so there is no target.`;
    // Signs are kept, so an interval that runs from loss to gain reads as what it is.
    lead = rate
      ? `${answer}${rate.lo < 0 && rate.hi > 0 ? " The direction is not clear yet." : ""}`
      : `${answer} Provisional: ${count}.`;
  }

  return {
    trend,
    weighIns28,
    rate,
    rateText: rate ? rateText(rate) : null,
    full,
    provisional,
    goal,
    aim,
    target,
    pace,
    verdict,
    paceNote: against === null ? null : `${basis}${against}`,
    lead,
    state,
  };
}

export function bodyView(a: Analysis): BodyView {
  const { ds } = a;
  const date = ds.date;
  const p = ds.profile;
  const weight = weightPace(a);
  const { rate, goal, trend: current } = weight;
  const lastD =
    [...a.weight.keys()]
      .filter((d) => d <= date)
      .sort()
      .at(-1) ?? null;

  const scans = [...ds.records.scans].sort((x, y) => x.date.localeCompare(y.date));
  const lastScan = scans[scans.length - 1];
  const prevScan = scans[scans.length - 2];
  const latestAt = (site: Measurement["site"]) =>
    [...ds.records.measurements]
      .filter((m) => m.site === site && m.date <= date)
      .sort((x, y) => y.date.localeCompare(x.date))[0];
  const waistM = latestAt("waist-mid");
  const waistOther = (["waist", "stomach"] as const)
    .map((site) => latestAt(site))
    .filter((m): m is Measurement => m !== undefined)
    .map((m) => ({
      site: m.site as "stomach" | "waist",
      cm: m.cm,
      date: m.date,
      ratio: m.cm / p.heightCm,
    }));

  const from = addDays(date, -179);
  const weightChart: Chart = {
    id: "weight",
    title: "Weight",
    unit: "kg",
    digits: 1,
    series: [
      { name: "Weigh-in", kind: "dots", tone: "mute", data: pts(a.weight, from) },
      { name: "Trend", kind: "line", tone: "ink", data: pts(a.weightTrend, from), connect: true },
    ],
    // A goal is a target, drawn like every other target: one reference line, at the edge of the
    // goal nearer to the trend. It is never a band, which is the mark of a person's own range.
    ...(goal?.way ? { refs: [{ label: `Goal ${goal.text}`, v: goal.way.edge }] } : {}),
    method: "weightTrend",
  };
  const fatPts = scans
    .filter((s) => s.fatPct !== null)
    .map((s) => [s.date, s.fatPct as number] as [IsoDate, number]);
  const fatChart: Chart = {
    id: "fat",
    title: "Body fat from scans",
    unit: "%",
    digits: 1,
    series: [
      { name: "Scan", kind: "dots", tone: "ink", data: fatPts },
      { name: "Between scans", kind: "line", tone: "mute", connect: true, data: fatPts },
    ],
    method: "bodyComp",
    note: `A change under ${SCAN_MDC.fatPct} points between two scans is inside the scanner's own noise.`,
  };

  return {
    date,
    weight: {
      ...weight,
      latest: lastD ? (a.weight.get(lastD) as number) : null,
      latestDate: lastD,
      projection: rate && goal ? project(rate, goal, date, current ?? rate.fitted) : null,
      maintenance: rate && p.plannedIntakeKcal ? maintenance(rate, p.plannedIntakeKcal) : null,
      plannedIntake: p.plannedIntakeKcal,
      chart: { gapDays: TREND_GAP_DAYS, minSpanKg: WEIGHT_AXIS_MIN_KG },
    },
    bmi: current === null ? null : bmi(current, p.heightCm, p.bmiBands),
    waist: waistM ? { cm: waistM.cm, date: waistM.date, ...remap(whtr(waistM.cm, p.heightCm)) } : null,
    waistOther,
    ffmi:
      lastScan && lastScan.fatKg !== null
        ? {
            ...ffmi(lastScan.weightKg, lastScan.fatKg, p.heightCm),
            median: FFMI_MEDIAN[p.sex],
            group: p.sex === "female" ? "women" : "men",
          }
        : null,
    scans: scans.map((s) => ({ ...s, leanKg: s.fatKg === null ? null : s.weightKg - s.fatKg })).reverse(),
    scanChange: lastScan && prevScan ? scanChange(prevScan, lastScan) : null,
    measurements: [...ds.records.measurements].sort((x, y) => y.date.localeCompare(x.date)),
    phases: p.phases.map((ph) => ({
      ...ph,
      state: date > ph.end ? ("done" as const) : date >= ph.start ? ("now" as const) : ("next" as const),
    })),
    charts: [weightChart, fatChart],
  };
}

/**
 * The way from the trend to the goal, in the one decimal the page shows. A goal that is reached
 * is a target met; one still ahead is not outside a target, so it stays plain ink.
 */
function wayTo(
  trend: number,
  low: number,
  high: number,
): { edge: number; kg: number; text: string; tone: StateTone } {
  const { edge, kg } = goalDistance(trend, low, high);
  const shown = Math.round(kg * 10) / 10;
  return shown === 0
    ? { edge, kg: 0, text: "Goal reached", tone: "good" }
    : { edge, kg: shown, text: `${shown.toFixed(1)} kg to go`, tone: "ink" };
}

function remap(w: { value: number; band: string }): { ratio: number; band: string; tone: StateTone } {
  return { ratio: w.value, band: w.band, tone: limitTone(w.band !== "healthy") };
}
