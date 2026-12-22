import { useNavigate, useRouterState } from "@tanstack/react-router";
import type { PersonEntry } from "../api.ts";
import { mayLeave } from "../route.tsx";
import { usePick } from "../usePick.ts";
import s from "./WhoSwitch.module.css";

const toneOf = (x: PersonEntry, i: number) => `var(--${x.tone ?? `p${(i % 4) + 1}`}-ink)`;

function Face({ person, index }: { person: PersonEntry; index: number }) {
  return (
    <i className={s.face} style={{ background: toneOf(person, index) }}>
      {person.name.trim().charAt(0).toUpperCase() || "?"}
    </i>
  );
}

/**
 * Whose day is on screen: one of two people, or both of them side by side. The part that is chosen
 * opens to its name and the others draw in to a face, so the switch says who is shown and what is
 * one click away.
 */
export function WhoSwitch({ people, active }: { people: [PersonEntry, PersonEntry]; active: string | null }) {
  const show = usePick();
  const navigate = useNavigate();
  const at = useRouterState({ select: (r) => r.location });
  const both = at.pathname.replace(/\/+$/, "") === "/together";
  const { date } = at.search as { date?: string };
  const together = () => {
    if (!both && mayLeave())
      void navigate({ to: "/together", search: date ? { date } : {}, ignoreBlocker: true });
  };
  const one = (x: PersonEntry, i: number) => (
    <button
      key={x.id}
      type="button"
      aria-label={x.name}
      aria-pressed={!both && x.id === active}
      title={x.name}
      onClick={() => show(x.id)}
    >
      <Face person={x} index={i} />
      <span>{x.name}</span>
    </button>
  );
  return (
    <div className={s.who} role="group" aria-label="Who is shown">
      {one(people[0], 0)}
      <button type="button" aria-label="Together" aria-pressed={both} title="Together" onClick={together}>
        <span className={s.duo}>
          <Face person={people[0]} index={0} />
          <Face person={people[1]} index={1} />
        </span>
        <span>Together</span>
      </button>
      {one(people[1], 1)}
    </div>
  );
}
