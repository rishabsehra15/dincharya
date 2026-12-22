import type { Method as MethodNote } from "@dincharya/engine";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useMethods } from "../api.ts";
import s from "./Method.module.css";
import { InfoButton, SheetButton } from "./SheetButton.tsx";
import { EvidenceNote, Gauge, GRADE, StudyCard, studies } from "./Study.tsx";

/**
 * A method's text: what the number is, how good the evidence for it is, the studies behind it, how
 * it is made, and its limits. `children` come before the studies: today's own numbers.
 */
export function MethodBody({ id, children }: { id: string; children?: ReactNode }) {
  const methods = useMethods();
  const m = methods.data?.[id];
  if (!m)
    return (
      <p className={s.wait} role={methods.isError ? "alert" : "status"}>
        {methods.isError ? "The research could not be loaded. Close this and try again." : "Loading"}
      </p>
    );
  return (
    <div className={s.body}>
      <p className={s.what}>{m.what}</p>
      <EvidenceNote evidence={m.evidence} />
      {children}
      <section>
        <h3>
          {m.sources.length === 1 ? "The study behind it" : `The ${m.sources.length} studies behind it`}
        </h3>
        <ul className={s.studies}>
          {m.sources.map((x) => (
            <StudyCard key={x.id} study={x} />
          ))}
        </ul>
      </section>
      <section>
        <h3>How it is made</h3>
        <ol className={s.how}>
          {m.how.map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ol>
      </section>
      {m.limits.length > 0 && (
        <section className={s.limits}>
          <h3>Limits</h3>
          <ul>
            {m.limits.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>
      )}
      <Link to="/research" className={s.all}>
        All the research
        <ChevronRight size={17} strokeWidth={2.25} aria-hidden />
      </Link>
    </div>
  );
}

const say = (label: string, m: MethodNote) =>
  `${label}: ${studies(m.sources.length)}, ${GRADE[m.evidence.grade].name.toLowerCase()}`;

/**
 * "How this is made": the method and its studies in a sheet. On a card's head it is a pill that
 * shows how much research the number rests on; beside a small number it is a plain "i".
 */
export function Method({
  id,
  label = "How this is made",
  small,
  children,
}: {
  id: string;
  label?: string;
  small?: boolean;
  children?: ReactNode;
}) {
  const m = useMethods().data?.[id];
  if (!m) return null;
  const body = <MethodBody id={id}>{children}</MethodBody>;
  if (small) return <InfoButton label={label}>{body}</InfoButton>;
  return (
    <SheetButton
      label={say(label, m)}
      title={label}
      kind="proof"
      icon={<Gauge grade={m.evidence.grade} />}
      shown={studies(m.sources.length)}
    >
      {body}
    </SheetButton>
  );
}
