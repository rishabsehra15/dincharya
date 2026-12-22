import type { Picture } from "@dincharya/engine";
import { dayOfMonth, weekdayLetter } from "../format.ts";
import s from "./TilePicture.module.css";

type WeekDays = Extract<Picture, { kind: "week" }>["days"];

/** The week as seven marks, one for each day's status in the plan. */
function WeekMarks({ days }: { days: WeekDays }) {
  return (
    <ol className={s.week}>
      {days.map((d) => (
        <li key={d.date} data-status={d.status}>
          <i />
          <span aria-hidden="true">{weekdayLetter(d.date).charAt(0)}</span>
          <span className="visually-hidden">
            {weekdayLetter(d.date)} {dayOfMonth(d.date)}: {d.word}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** The last days as a small picture: real days, the person's own range, orange for outside it. */
export function TilePicture({ p }: { p: Picture }) {
  if (p.kind === "week") return <WeekMarks days={p.days} />;
  if (p.kind === "bars") {
    const top = Math.max(p.target ?? 0, ...p.days.map((d) => d.v ?? 0), 1);
    return (
      <div className={s.bars} aria-hidden="true">
        {p.target !== null && <u style={{ bottom: `${(p.target / top) * 100}%` }} />}
        {p.days.map((d) => (
          <i
            key={d.date}
            data-met={(p.target !== null && d.v !== null && d.v >= p.target) || undefined}
            style={{ height: d.v ? `${Math.max(8, (d.v / top) * 100)}%` : "3px" }}
          />
        ))}
      </div>
    );
  }
  if (p.kind === "line") {
    const vs = p.days.map((d) => d.v);
    const lo = Math.min(...vs);
    const span = Math.max(...vs) - lo || 1;
    const t0 = Date.parse(p.days[0]?.date ?? "");
    const t1 = Date.parse(p.days.at(-1)?.date ?? "");
    const x = (d: string) => (t1 === t0 ? 97 : ((Date.parse(d) - t0) / (t1 - t0)) * 97);
    const y = (v: number) => 14 + (1 - (v - lo) / span) * 66;
    const line = p.days.map((d) => `${x(d.date)},${y(d.v)}`).join(" L");
    const last = p.days.at(-1);
    return (
      <div className={s.pic} aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={s.line} aria-hidden="true">
          <defs>
            <linearGradient id="tile-fade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--s1)" stopOpacity="0.32" />
              <stop offset="1" stopColor="var(--s1)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`M${line} L97,100 L0,100 Z`} fill="url(#tile-fade)" stroke="none" />
          <path d={`M${line}`} vectorEffect="non-scaling-stroke" />
        </svg>
        {last && (
          <i
            className={s.dot}
            data-last
            data-line
            style={{ left: `${x(last.date)}%`, top: `${y(last.v)}%` }}
          />
        )}
      </div>
    );
  }
  const vs = p.marks.flatMap((m) => [...(m.v === null ? [] : [m.v]), ...(m.band ?? [])]);
  if (!vs.length) return <div className={s.pic} />;
  const lo = Math.min(...vs);
  const span = Math.max(...vs) - lo || 1;
  const n = p.marks.length;
  const y = (v: number) => 10 + (1 - (v - lo) / span) * 80;
  const x = (i: number) => ((i + 0.5) / n) * 100;
  // The range as one soft ribbon: its upper edge from left to right, its lower edge back.
  const ribbons: Array<Array<[number, [number, number]]>> = [];
  p.marks.forEach((m, i) => {
    if (!m.band) return;
    const last = ribbons.at(-1);
    if (last && (last.at(-1) as [number, unknown])[0] === i - 1) last.push([i, m.band]);
    else ribbons.push([[i, m.band]]);
  });
  const left = (i: number) => (i === 0 ? 0 : x(i));
  const right = (i: number) => (i === n - 1 ? 100 : x(i));
  return (
    <div className={s.pic} aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className={s.band} aria-hidden="true">
        {ribbons.map((r) => {
          const pt = ([i]: [number, unknown], at: number) => {
            const only = r.length === 1;
            return only
              ? [x(i) - 50 / n, x(i) + 50 / n]
              : [at === 0 ? left(i) : at === r.length - 1 ? right(i) : x(i)];
          };
          const top = r.flatMap((q, k) => pt(q, k).map((px) => `${px},${y(q[1][1])}`));
          const low = r.flatMap((q, k) => pt(q, k).map((px) => `${px},${y(q[1][0])}`)).reverse();
          return <path key={r[0]?.[0]} d={`M${top.join(" L")} L${low.join(" L")} Z`} />;
        })}
      </svg>
      {p.marks.map((m, i) =>
        m.v === null ? null : (
          <i
            key={m.date}
            className={s.dot}
            data-out={m.out || undefined}
            data-quiet={m.quiet || undefined}
            data-last={i === n - 1 || undefined}
            style={{ left: `${x(i)}%`, top: `${y(m.v)}%` }}
          />
        ),
      )}
    </div>
  );
}
