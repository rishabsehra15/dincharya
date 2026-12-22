/** The form that asks a new person for their four facts, and what they are told beside it. */

import type { LucideIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { SaveButton } from "../components/Field.tsx";
import { type Facts, PersonFacts, readFacts } from "./PersonFacts.tsx";
import s from "./SignUp.module.css";

/** The facts, with the time zone of the browser they were typed in. */
export type NewFacts = Facts & { timeZone: string };

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function FactsForm({
  act,
  busyText,
  busy,
  error,
  onFacts,
}: {
  /** The words on the button. */
  act: string;
  busyText: string;
  busy: boolean;
  /** Why the facts were not taken, when they were not. */
  error: string | null | undefined;
  onFacts: (facts: NewFacts) => void;
}) {
  const [wrong, setWrong] = useState<string | null>(null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { facts, bad } = readFacts(new FormData(e.currentTarget));
    setWrong(bad);
    if (!bad) onFacts({ ...facts, timeZone: browserZone() });
  };
  return (
    <form className={s.form} onSubmit={submit}>
      <PersonFacts />
      {(wrong || error) && (
        <p className={s.bad} role="alert">
          {wrong ?? error}
        </p>
      )}
      <SaveButton busy={busy} busyText={busyText} done={0}>
        {act}
      </SaveButton>
    </form>
  );
}

/** A few points, each with a mark, a short name and one sentence. */
export function Told({ title, points }: { title: string; points: Array<[LucideIcon, string, string]> }) {
  return (
    <section className={s.told}>
      <h2>{title}</h2>
      <ul>
        {points.map(([Icon, name, text]) => (
          <li key={name}>
            <span aria-hidden="true">
              <Icon size={19} strokeWidth={2} />
            </span>
            <p>
              <b>{name}</b> {text}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
