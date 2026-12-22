import type { Design, Evidence, Method } from "@dincharya/engine";
import { Link } from "@tanstack/react-router";
import { ChevronRight, HelpCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { useMethods } from "../api.ts";
import { MethodBody } from "../components/Method.tsx";
import { CardHead, Failed, Loading, Page } from "../components/Page.tsx";
import { SheetButton } from "../components/SheetButton.tsx";
import { Gauge, GRADE, KINDS, StudyCard, studies } from "../components/Study.tsx";
import { useWidth } from "../components/useWidth.ts";
import { int } from "../format.ts";
import { Sheet } from "../phone/Sheet.tsx";
import r from "./Research.module.css";
import { allStudies, GRADES, QUESTIONS, type Study } from "./research.ts";

/** What a kind of study can show, in three colours: sums of studies, trials, and everything else. */
const weight = (d: Design): 1 | 2 | 3 =>
  d === "meta-analysis" || d === "systematic review" || d === "guideline"
    ? 3
    : d === "randomised trial" || d === "trial"
      ? 2
      : 1;

const STEPS = [10, 1000, 100_000, 10_000_000];

/**
 * Every study that counted its people, by its year and by how many there were. The dot nearest to
 * the pointer is the one that is read out. The list under it holds the same studies for a reader
 * who does not see the picture.
 */
function Sky({ all, on, pick }: { all: Study[]; on: string; pick: (id: string) => void }) {
  const [box, W] = useWidth<HTMLDivElement>(0);
  const H = W > 560 ? 330 : 250;
  const pad = { l: 8, r: 16, t: 14, b: 26 };
  const from = Math.min(...all.map((x) => x.year));
  const to = Math.max(...all.map((x) => x.year));
  const xOf = (y: number) => pad.l + 20 + ((y - from) / Math.max(1, to - from)) * (W - pad.l - pad.r - 26);
  const years = Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((y) => y % 5 === 0);
  // A study of one person sits on the lowest line and not under it.
  const yOf = (n: number) => pad.t + (1 - (Math.log10(Math.max(n, 8)) - 0.8) / 6.9) * (H - pad.t - pad.b);
  const dots = all.map((x) => ({ x, cx: xOf(x.year), cy: yOf(x.people as number) }));
  const near = (e: React.PointerEvent) => {
    const b = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - b.left, e.clientY - b.top];
    let best = dots[0];
    for (const d of dots)
      if (best && Math.hypot(d.cx - px, d.cy - py) < Math.hypot(best.cx - px, best.cy - py)) best = d;
    if (best) pick(best.x.id);
  };
  const lit = dots.find((d) => d.x.id === on);
  return (
    <div ref={box} className={r.sky}>
      {W > 0 && (
        <svg
          width={W}
          height={H}
          aria-hidden="true"
          onPointerDown={near}
          onPointerMove={(e) => e.pointerType === "mouse" && near(e)}
        >
          {STEPS.map((n) => (
            <g key={n}>
              <line x1={pad.l} x2={W - pad.r} y1={yOf(n)} y2={yOf(n)} className={r.line} />
              <text x={pad.l} y={yOf(n) - 5}>
                {n === 10_000_000 ? "10 million people" : int(n)}
              </text>
            </g>
          ))}
          {years.map((y) => (
            <text key={y} x={xOf(y)} y={H - 6} textAnchor="middle">
              {y}
            </text>
          ))}
          {lit && <line x1={lit.cx} x2={lit.cx} y1={lit.cy} y2={H - pad.b} className={r.drop} />}
          {dots.map((d) => (
            <circle
              key={d.x.id}
              cx={d.cx}
              cy={d.cy}
              r={d.x.id === on ? 9 : 6}
              data-w={weight(d.x.design)}
              data-on={d.x.id === on || undefined}
            />
          ))}
        </svg>
      )}
    </div>
  );
}

function KindsNote() {
  return (
    <ul className={r.kinds}>
      {KINDS.map((k) => (
        <li key={k.id}>
          <b>{k.name}</b>
          <span>{k.about}</span>
        </li>
      ))}
    </ul>
  );
}

function Numbers({ methods, grade }: { methods: Record<string, Method>; grade: Evidence["grade"] | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = QUESTIONS.map((q) => ({
    ...q,
    rows: q.methods
      .map((id) => methods[id])
      .filter((m): m is Method => m !== undefined && (grade === null || m.evidence.grade === grade)),
  })).filter((q) => q.rows.length > 0);
  return (
    <div className={r.questions}>
      {shown.map((q) => (
        <section key={q.id} className={`${r.question} card`} aria-labelledby={`q-${q.id}`}>
          <CardHead title={q.ask} id={`q-${q.id}`} />
          <ul>
            {q.rows.map((m) => (
              <li key={m.id}>
                <button type="button" onClick={() => setOpen(m.id)} aria-haspopup="dialog">
                  <Gauge grade={m.evidence.grade} />
                  <span>
                    <b>{m.name}</b>
                    <small>
                      {GRADE[m.evidence.grade].name}, {studies(m.sources.length)}
                    </small>
                  </span>
                  <ChevronRight size={17} strokeWidth={2.25} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <Link to={q.to} className={r.mine}>
            See yours on {q.page}
          </Link>
        </section>
      ))}
      {open && (
        <Sheet title={methods[open]?.name ?? ""} onClose={() => setOpen(null)}>
          <MethodBody id={open} />
        </Sheet>
      )}
    </div>
  );
}

function Studies({ all }: { all: Study[] }) {
  const [kind, setKind] = useState<Design | null>(null);
  const kinds = KINDS.filter((k) => all.some((x) => x.design === k.id));
  const shown = all.filter((x) => kind === null || x.design === kind);
  return (
    <section className={r.all} aria-label="Studies">
      <div className={r.filter} role="group" aria-label="Kind of study">
        <button type="button" aria-pressed={kind === null} onClick={() => setKind(null)}>
          All <small>{all.length}</small>
        </button>
        {kinds.map((k) => (
          <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
            {k.name} <small>{all.filter((x) => x.design === k.id).length}</small>
          </button>
        ))}
      </div>
      <ul className={r.cards}>
        {shown.map((x) => (
          <StudyCard key={x.id} study={x} uses={x.uses} />
        ))}
      </ul>
    </section>
  );
}

/** Every study behind the app: by the question it answers, or one by one. */
export function ResearchPage() {
  const methods = useMethods();
  const all = useMemo(() => (methods.data ? allStudies(methods.data) : []), [methods.data]);
  const [view, setView] = useState<"numbers" | "studies">("numbers");
  const [grade, setGrade] = useState<Evidence["grade"] | null>(null);
  const [on, setOn] = useState("garcia-2023");
  if (methods.isError) return <Failed error={methods.error} retry={() => void methods.refetch()} />;
  if (!methods.data) return <Loading />;
  const list = Object.values(methods.data);
  const counted = all.filter((x) => x.people !== null);
  const study = counted.find((x) => x.id === on) ?? counted[0];
  return (
    <Page
      title="Research"
      lead="Every number here names the studies behind it, what they found, and how well they support the way it is used."
    >
      <section className={`${r.hero} card`} data-hero aria-labelledby="r-studies">
        <div className={r.count}>
          <h2 id="r-studies">
            <b className="num">{all.length}</b> sources
          </h2>
          <SheetButton
            label="What each kind of study can show"
            icon={<HelpCircle size={18} strokeWidth={2} aria-hidden />}
          >
            <KindsNote />
          </SheetButton>
        </div>
        <div className={r.picture}>
          <p className={r.key}>
            <span>
              <i data-w="3" /> Sums of studies, guidelines
            </span>
            <span>
              <i data-w="2" /> Trials
            </span>
            <span>
              <i data-w="1" /> Other
            </span>
          </p>
          <p className={r.note}>The {counted.length} studies that counted their people, by year.</p>
          <Sky all={counted} on={study?.id ?? ""} pick={setOn} />
        </div>
        {study && (
          <ul className={r.read}>
            <StudyCard key={study.id} study={study} uses={study.uses} />
          </ul>
        )}
      </section>

      <section className={r.grades} aria-labelledby="r-grades">
        <div className={r.gradesHead}>
          <h2 id="r-grades">How good is the evidence?</h2>
          <p>Some of it is strong and some is early. Each number says which, and why.</p>
        </div>
        <ul>
          {GRADES.map((g) => (
            <li key={g}>
              <button
                type="button"
                className="card"
                aria-pressed={grade === g}
                onClick={() => {
                  setGrade(grade === g ? null : g);
                  setView("numbers");
                }}
              >
                <Gauge grade={g} />
                <b className="num">{list.filter((m) => m.evidence.grade === g).length}</b>{" "}
                <span>{GRADE[g].name}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <div className={r.view} role="group" aria-label="Show">
        <button type="button" aria-pressed={view === "numbers"} onClick={() => setView("numbers")}>
          By number
        </button>
        <button type="button" aria-pressed={view === "studies"} onClick={() => setView("studies")}>
          By study
        </button>
      </div>
      {view === "numbers" ? <Numbers methods={methods.data} grade={grade} /> : <Studies all={all} />}
    </Page>
  );
}
