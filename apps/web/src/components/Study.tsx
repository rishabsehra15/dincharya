import type { Design, Evidence, Source } from "@dincharya/engine";
import { ArrowUpRight } from "lucide-react";
import { count, int, pubmedUrl } from "../format.ts";
import s from "./Study.module.css";

/** What a grade is called, and how much of the gauge it fills. */
export const GRADE: Record<Evidence["grade"], { name: string; level: number }> = {
  strong: { name: "Strong evidence", level: 3 },
  moderate: { name: "Moderate evidence", level: 2 },
  early: { name: "Early evidence", level: 1 },
  "design choice": { name: "Our own choice", level: 0 },
};

/** The kinds of study in the order of how much one of them can settle, each in plain words. */
export const KINDS: Array<{ id: Design; name: string; about: string }> = [
  { id: "meta-analysis", name: "Meta-analysis", about: "Adds up the results of many studies." },
  {
    id: "systematic review",
    name: "Systematic review",
    about: "Finds and weighs every study on a question.",
  },
  { id: "guideline", name: "Guideline", about: "An expert panel's advice, drawn from the research." },
  {
    id: "randomised trial",
    name: "Randomised trial",
    about: "Chance decides who gets what, so a difference has a cause.",
  },
  { id: "trial", name: "Trial", about: "Everyone gets the same treatment, before and after." },
  {
    id: "cohort",
    name: "Cohort",
    about: "Follows people for a time. It shows what goes together, not what causes it.",
  },
  { id: "validation", name: "Validation", about: "Checks a device or a formula against a better measure." },
  {
    id: "observational",
    name: "Observational",
    about: "Measures people as they are. It cannot show a cause.",
  },
  { id: "modelling", name: "Model", about: "Mathematics fitted to earlier data." },
  { id: "review", name: "Review", about: "An expert's summary of a field." },
  { id: "method", name: "Statistics", about: "The method behind a calculation." },
];

const KIND = Object.fromEntries(KINDS.map((k) => [k.id, k])) as Record<Design, (typeof KINDS)[number]>;

export const kindName = (design: Design): string => KIND[design]?.name ?? design;

/** The evidence behind a number as a gauge of three; an empty one is a choice and not a finding. */
export function Gauge({ grade }: { grade: Evidence["grade"] }) {
  const { level } = GRADE[grade];
  return (
    <span className={s.gauge} data-level={level} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/** The grade in words beside its gauge, and why it is that grade. */
export function EvidenceNote({ evidence }: { evidence: Evidence }) {
  return (
    <div className={s.evidence}>
      <p>
        <Gauge grade={evidence.grade} />
        <b>{GRADE[evidence.grade].name}</b>
      </p>
      <p>{evidence.why}</p>
    </div>
  );
}

/** From 10 people to a million, each step ten times the one before: a small study looks small. */
export const crowd = (people: number): number =>
  Math.min(1, Math.max(0.04, (Math.log10(people) - 0.6) / (6 - 0.6)));

/**
 * One study: what it found first, then who it studied and how, and the paper itself. `uses` names
 * the numbers it stands behind, where the card is not already under one of them.
 */
export function StudyCard({ study, uses }: { study: Source; uses?: string[] }) {
  const url = pubmedUrl(study.ref);
  return (
    <li className={s.study}>
      <p className={s.top}>
        <span className={s.kind}>{kindName(study.design)}</span>
        {study.people !== null && (
          <span className={s.people}>
            <b className="num">{int(study.people)}</b> {study.people === 1 ? "person" : "people"}
          </span>
        )}
      </p>
      {study.people !== null && (
        <span className={s.crowd} aria-hidden="true">
          <i style={{ width: `${crowd(study.people) * 100}%` }} />
        </span>
      )}
      <p className={s.finding}>{study.finding}</p>
      {study.who && <p className={s.who}>{study.who.charAt(0).toUpperCase() + study.who.slice(1)}</p>}
      <p className={s.paper}>
        {url ? (
          <a href={url} target="_blank" rel="noreferrer noopener" title={study.title}>
            <span>
              <b>{study.cite}</b> <cite>{study.journal}</cite>
            </span>
            <ArrowUpRight size={16} strokeWidth={2.25} aria-hidden />{" "}
            <span className="visually-hidden">(opens the paper)</span>
          </a>
        ) : (
          <span>
            <b>{study.cite}</b> <cite>{study.journal}</cite>
          </span>
        )}
      </p>
      {uses && uses.length > 0 && <p className={s.uses}>Behind: {uses.join(", ")}</p>}
    </li>
  );
}

export const studies = (n: number): string => count(n, "study", "studies");
