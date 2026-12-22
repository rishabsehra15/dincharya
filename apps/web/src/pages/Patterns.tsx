import type { Finding, PatternsView, QuestionResult } from "@dincharya/engine";
import { useState } from "react";
import { useView } from "../api.ts";
import { Method } from "../components/Method.tsx";
import { Failed, Loading, Page, Panel } from "../components/Page.tsx";
import { count } from "../format.ts";
import { Fold, Whisker } from "./detail.tsx";
import g from "./Patterns.module.css";
import s from "./section.module.css";

/** One result that held up: the sentence, and the two means it compares. */
function Held({ f, r }: { f: Finding; r: QuestionResult | undefined }) {
  const top = Math.max(f.effect.meanA, f.effect.meanB, 0.001);
  const rows = f.means
    ? ([
        ["On these days", f.effect.meanA, f.means[0], f.effect.nA],
        ["Other days", f.effect.meanB, f.means[1], f.effect.nB],
      ] as const)
    : [];
  return (
    <li className={`${g.held} card`}>
      <p>{f.short}</p>
      {rows.length > 0 && (
        <dl>
          {rows.map(([k, v, text, n], i) => (
            <div key={k} data-first={i === 0 || undefined}>
              <dt>
                {k} <small>{count(n, "day")}</small>
              </dt>
              <dd>
                <i style={{ width: `${Math.max(4, (v / top) * 100)}%` }} aria-hidden="true" />
                <b className="num">{text}</b>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {r?.interval && (
        <div className={g.effect}>
          <Whisker interval={r.interval} held />
          <span className="num">{r.effect}</span>
        </div>
      )}
    </li>
  );
}

const sentenceCase = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/**
 * The tested questions that did not hold up: each with its difference and the 95% interval of
 * that difference, as a picture and as numbers, and how sure it is. Every word is the view's.
 */
function Tested({ rows }: { rows: QuestionResult[] }) {
  return (
    <ul className={g.rows}>
      {rows.map((r) => (
        <li key={`${r.exposure}${r.outcome}`}>
          <div>
            <b>{sentenceCase(r.outcome)}</b>
            <small>on days with {r.exposure}</small>
          </div>
          <div className={g.effect}>
            {r.interval && <Whisker interval={r.interval} held={false} />}
            <span className="num">{r.effect}</span>
          </div>
          <div className={g.sure}>
            <span>{r.sure}</span>
            <small>
              {r.nYes} days with, {r.nNo} without
            </small>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The questions that wait: how many of the days each needs are there. */
function Waiting({ rows, need }: { rows: QuestionResult[]; need: number }) {
  return (
    <ul className={g.waits}>
      {rows.map((r) => {
        const have = Math.min(r.nYes, r.nNo);
        return (
          <li key={`${r.exposure}${r.outcome}`}>
            <b>{sentenceCase(r.outcome)}</b>
            <small>on days with {r.exposure}</small>
            <i style={{ ["--v" as string]: Math.min(1, have / need) }} aria-hidden="true" />
            <span>
              {have} of {need} days so far
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function PatternsPage() {
  const q = useView<PatternsView>("patterns");
  const [all, setAll] = useState(false);
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  const held = v.results.filter((r) => r.status === "held");
  const none = v.results.filter((r) => r.status === "none");
  const waiting = v.results.filter((r) => r.status === "waiting");
  const more = waiting.length === 1 ? "question needs" : "questions need";
  const lead =
    v.tested === 0
      ? `Which of your habits go with better or worse nights. ${count(waiting.length, "question")} to answer, once there are enough days.`
      : `${v.findings.length} of ${v.tested} tested patterns held up over ${count(v.days, "day")}.${waiting.length ? ` ${waiting.length} more ${more} more days.` : ""}`;
  const method = <Method id="patterns" label="How a pattern earns its place" />;
  return (
    <Page title="Patterns" lead={lead}>
      {v.findings.length > 0 && (
        <>
          <ol className={g.cards} aria-label="What held up">
            {v.findings.map((f) => (
              <Held
                key={`${f.exposure}${f.outcome}`}
                f={f}
                r={held.find((r) => r.effect !== null && r.interval?.diff === f.effect.diff)}
              />
            ))}
          </ol>
          <p className={g.caveat}>
            These go together in your data. That does not show that one causes the other.
          </p>
        </>
      )}
      <Panel title="Questions tested" note={count(v.tested, "question")} aside={method}>
        {none.length === 0 ? (
          <p className={s.prose}>{v.summary}</p>
        ) : (
          <>
            {(held.length === 0 || all) && <Tested rows={none} />}
            {held.length > 0 && (
              <Fold open={all} onClick={() => setAll(!all)}>
                {all ? "Hide" : "Show"} the {none.length} that did not hold up
              </Fold>
            )}
          </>
        )}
      </Panel>
      {waiting.length > 0 && (
        <Panel title="Waiting for more days">
          <Waiting rows={waiting} need={v.minDays} />
        </Panel>
      )}
    </Page>
  );
}
