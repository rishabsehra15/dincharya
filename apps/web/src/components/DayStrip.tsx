import type { StripDay } from "@dincharya/engine";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useView } from "../api.ts";
import { dayMonth, dayOfMonth, noScore, shortDate, weekdayLetter } from "../format.ts";
import s from "./DayStrip.module.css";

/** How full a day's vessel is. A day without a score keeps an empty one, so that it can still be opened. */
const full = (score: number | null) => (score === null ? "0%" : `${Math.max(12, score)}%`);

interface Props {
  date: string;
  to?: "/" | "/together";
  /** Everyone's scores by day, for a page of several people: a column each, in their colours. */
  people?: Array<{ name: string; tone: string; scores: Map<string, number> }> | undefined;
}

/** The first of a month is named, so that the eye finds its way in eight weeks of numbers. */
const label = (d: string, first: boolean) =>
  dayOfMonth(d) === "1" || (first && Number(dayOfMonth(d)) < 25) ? dayMonth(d).split(" ")[1] : dayOfMonth(d);

/**
 * Eight weeks of days, each a small vessel filled to its score. It is the way to a day further back than
 * yesterday, and it shows where the good and the bad stretches were before one is opened.
 */
export function DayStrip({ date, to = "/", people }: Props) {
  const days = useView<{ days: StripDay[] }>("days").data?.days;
  const box = useRef<HTMLDivElement>(null);
  const today = days?.at(-1)?.date;

  // The day on screen stands in view, whichever way it was opened. Only the strip moves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the day and the arrival of the strip are the triggers
  useEffect(() => {
    const el = box.current;
    const on = el?.querySelector<HTMLElement>("[data-on]");
    if (!el || !on) return;
    const left = on.offsetLeft - el.clientWidth / 2 + on.offsetWidth / 2;
    if (Math.abs(left - el.scrollLeft) > el.clientWidth / 3) el.scrollTo?.({ left, behavior: "auto" });
  }, [date, days === undefined]);

  const said = (d: StripDay) =>
    people
      ? people.map((p) => `${p.name} ${p.scores.get(d.date) ?? "no score"}`).join(", ")
      : d.score === null
        ? noScore(d.date === today).toLowerCase()
        : `Headroom ${d.score}`;

  if (!days) return <div className={s.strip} aria-hidden />;
  return (
    <nav className={s.wrap} aria-label="Days">
      <div className={s.strip} ref={box}>
        {days.map((d, i) => (
          <Link
            key={d.date}
            to={to}
            search={d.date === today ? {} : { date: d.date }}
            className={s.day}
            data-verdict={(!people && d.verdict) || undefined}
            data-provisional={(!people && d.provisional) || undefined}
            data-week={weekdayLetter(d.date) === "Mo" || undefined}
            data-on={d.date === date || undefined}
            // The link marks itself as the page on screen; only the chosen day is.
            activeOptions={{ exact: true, includeSearch: true }}
            aria-label={`${shortDate(d.date)}, ${said(d)}`}
          >
            <span className={s.col} aria-hidden>
              {people ? (
                people.map((p) => (
                  <i
                    key={p.name}
                    style={{
                      ["--full" as string]: full(p.scores.get(d.date) ?? null),
                      ["--from" as string]: `var(--${p.tone})`,
                      ["--to" as string]: `var(--${p.tone})`,
                    }}
                  />
                ))
              ) : (
                <i style={{ ["--full" as string]: full(d.score) }} />
              )}
            </span>
            <span aria-hidden>{label(d.date, i === 0)}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
