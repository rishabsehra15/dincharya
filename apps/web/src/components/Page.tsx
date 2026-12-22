import type { StateTone } from "@dincharya/engine";
import type { ReactNode } from "react";
import s from "./Page.module.css";
import { Actions } from "./SheetButton.tsx";

/**
 * The colour of a value, from the state the engine gave it: orange outside the range or target,
 * green for a target met. Ink and grey are the text's own colours and set nothing.
 */
export const toneAttr = (tone: StateTone | undefined): "out" | "good" | undefined =>
  tone === "out" || tone === "good" ? tone : undefined;

/** Page frame: a title, an optional row of controls, and the content. */
export function Page({
  title,
  lead,
  controls,
  children,
}: {
  title: string;
  lead?: ReactNode;
  controls?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={s.page}>
      <header className={s.header}>
        <div>
          {/* The title takes the focus after a route change; it is not a tab stop. */}
          <h1 tabIndex={-1}>{title}</h1>
          {lead && <p className={s.lead}>{lead}</p>}
        </div>
        {controls}
      </header>
      {children}
    </div>
  );
}

/** A row of plain facts: label, value, and a line of context. A null value shows what it is waiting for. */
export function Facts({
  items,
}: {
  items: Array<{
    label: string;
    value: ReactNode | null;
    /** Shown in place of a null value: what is missing ("Needs 7 nights"), or the way to add it. */
    pending?: ReactNode;
    sub?: ReactNode;
    /** The method note of the number. */
    info?: ReactNode;
    /** The state of the value, as the view gives it. */
    tone?: StateTone;
  } | null>;
}) {
  return (
    <dl className={s.facts}>
      {items
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .map((x) => (
          <div key={x.label} className={`${s.fact} card`}>
            <dt>
              {x.label}
              {x.info && <Actions>{x.info}</Actions>}
            </dt>
            {x.value === null ? (
              <dd className={s.pending}>{x.pending ?? "No data yet"}</dd>
            ) : (
              <dd className={`${s.value} num`} data-tone={toneAttr(x.tone)}>
                {x.value}
              </dd>
            )}
            {x.sub && <dd className={s.sub}>{x.sub}</dd>}
          </div>
        ))}
    </dl>
  );
}

/** The head of a card: its name, a word on what it covers, and its round controls at the end. */
export function CardHead({
  title,
  id,
  note,
  children,
}: {
  title: string;
  id?: string | undefined;
  note?: ReactNode;
  /** The controls: a method note, the numbers as a table, a form. */
  children?: ReactNode;
}) {
  return (
    <div className={s.panelHead}>
      <h2 id={id}>
        {title}
        {note && <small>{note}</small>}
      </h2>
      {children && <Actions>{children}</Actions>}
    </div>
  );
}

export function Panel({
  title,
  note,
  aside,
  id,
  hero,
  children,
}: {
  title: string;
  note?: ReactNode;
  aside?: ReactNode;
  id?: string;
  /** The page's first card: the tile on Today that leads here grows into it. */
  hero?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`${s.panel} card`} id={id} data-hero={hero || undefined}>
      <CardHead title={title} note={note}>
        {aside}
      </CardHead>
      {children}
    </section>
  );
}

export function Range({
  value,
  onChange,
  options = [30, 90],
}: {
  value: number;
  onChange: (n: number) => void;
  options?: number[];
}) {
  return (
    <div className={s.range} role="group" aria-label="Date range">
      {options.map((n) => (
        <button key={n} type="button" aria-pressed={n === value} onClick={() => onChange(n)}>
          {n} days
        </button>
      ))}
    </div>
  );
}

export function Grid({ children, cols = 2 }: { children: ReactNode; cols?: 1 | 2 | 3 }) {
  return (
    <div className={s.grid} data-cols={cols}>
      {children}
    </div>
  );
}

export function Loading() {
  return <div className={s.loading} role="status" aria-busy="true" aria-label="Loading" />;
}

/**
 * A page that could not be loaded: what failed in plain words, the one thing to do, and the
 * technical text of the failure behind "Details" for the person who wants to pass it on.
 */
export function Failed({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <div className={s.failed} role="alert">
      <h1 tabIndex={-1}>The page could not be loaded.</h1>
      <button type="button" onClick={retry}>
        Try again
      </button>
      <details>
        <summary>Details</summary>
        <p>{error.message}</p>
      </details>
    </div>
  );
}
