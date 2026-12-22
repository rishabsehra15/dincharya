import type { Evidence, Method, Source } from "@dincharya/engine";
import { KINDS } from "../components/Study.tsx";

/** The questions a person brings, the numbers that answer each, and the page that shows them. */
export const QUESTIONS: Array<{ id: string; ask: string; methods: string[]; to: string; page: string }> = [
  {
    id: "ready",
    ask: "Am I ready to train hard today?",
    methods: ["headroom", "hrv", "sleepingHr", "strainAlert", "breathing", "skinTemp", "spo2"],
    to: "/",
    page: "Today",
  },
  {
    id: "sleep",
    ask: "Do I sleep enough, and at steady times?",
    methods: ["sleepNeed", "sri", "sleepTiming", "sleepStages"],
    to: "/sleep",
    page: "Sleep",
  },
  {
    id: "training",
    ask: "Is my training the right amount?",
    methods: ["mvpa", "intensity", "hrZones", "trainingLoad", "runEfficiency"],
    to: "/training",
    page: "Training",
  },
  {
    id: "heart",
    ask: "How fit is my heart?",
    methods: ["vo2max", "rhrLongTerm"],
    to: "/heart",
    page: "Heart",
  },
  {
    id: "move",
    ask: "Do I move enough in a day?",
    methods: ["steps", "cadence", "still"],
    to: "/move",
    page: "Move",
  },
  {
    id: "body",
    ask: "Is my body changing the way I want?",
    methods: ["weightTrend", "lossRate", "energy", "bodyComp", "bmi", "waist", "ffmi"],
    to: "/body",
    page: "Body",
  },
  {
    id: "habits",
    ask: "What goes with my better days?",
    methods: ["patterns", "dayTrace"],
    to: "/patterns",
    page: "Patterns",
  },
];

export const GRADES: Array<Evidence["grade"]> = ["strong", "moderate", "early", "design choice"];

export interface Study extends Source {
  /** The numbers it stands behind. */
  uses: string[];
}

const RANK = new Map(KINDS.map((k, i) => [k.id, i]));

/** Every study once, with the numbers it stands behind: the kinds that settle most come first. */
export function allStudies(methods: Record<string, Method>): Study[] {
  const by = new Map<string, Study>();
  for (const m of Object.values(methods))
    for (const x of m.sources) {
      const seen = by.get(x.id);
      if (seen) seen.uses.push(m.name);
      else by.set(x.id, { ...x, uses: [m.name] });
    }
  return [...by.values()].sort(
    (a, b) =>
      (RANK.get(a.design) ?? 99) - (RANK.get(b.design) ?? 99) ||
      (b.people ?? 0) - (a.people ?? 0) ||
      b.year - a.year,
  );
}
