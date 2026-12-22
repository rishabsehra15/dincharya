import type { DayTrace as Trace, TraceState } from "@dincharya/engine";
import { type KeyboardEvent, type PointerEvent, useId, useMemo, useState } from "react";
import { hm, int, whole } from "../format.ts";
import { DayHours } from "./DayHours.tsx";
import s from "./DayTrace.module.css";
import { Method } from "./Method.tsx";
import { CardHead } from "./Page.tsx";
import { useWidth } from "./useWidth.ts";

/** One person's day on the chart. A name and a colour are given when it shows more than one. */
export interface TraceOf {
  trace: Trace;
  name?: string;
  tone?: string;
}

const WORD: Record<TraceState, string> = {
  asleep: "Asleep",
  training: "Training",
  brisk: "Brisk walking",
  light: "Light movement",
  still: "Still",
  unknown: "Not worn",
};

const LANE = 8;
const LANE_GAP = 3;
const TOP = 10;
/** Room at the left for the numbers of the axis, so that the line starts beside them. */
const GUTTER = 28;

export const clockOf = (min: number) =>
  `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(Math.round(min) % 60).padStart(2, "0")}`;

/** Runs of neighbouring points that have a value, so that a line is never drawn over a gap. */
export function runs<T>(xs: readonly T[], has: (x: T, i: number) => boolean): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let from = -1;
  xs.forEach((x, i) => {
    if (has(x, i)) {
      if (from < 0) from = i;
    } else if (from >= 0) {
      out.push([from, i - 1]);
      from = -1;
    }
  });
  if (from >= 0) out.push([from, xs.length - 1]);
  return out;
}

/** True where the engine called the heart rate above usual. */
export const unusual = (t: Trace, i: number): boolean => t.above.some(([a, b]) => i >= a && i <= b);

/** What the reader is pointing at, in words: the same for the eye and for a screen reader. */
export function reading(t: Trace, i: number): { value: string; rest: string } {
  const v = t.hr[i];
  const u = t.usual[i];
  const session = t.sessions.find((x) => i * t.bucket >= x.start && i * t.bucket < x.end);
  const state =
    i * t.bucket >= t.upTo ? "Still to come" : (session?.label ?? WORD[t.states[i] as TraceState]);
  const parts = [state];
  if (v != null && u) parts.push(`usual ${u[0]} to ${u[1]}`);
  if ((t.steps[i] ?? 0) > 0) parts.push(`${int(t.steps[i] as number)} steps`);
  return { value: v == null ? "" : `${v} bpm`, rest: parts.join(", ") };
}

/**
 * The day as one line. Move a finger, the pointer or the arrow keys along it and the words above
 * it read that moment; without one they give the day's result. With several people each has a
 * line in their own colour; with one, the green range is what is usual at that time of day.
 */
export function DayTrace({
  title,
  titleId,
  people,
  height = 168,
}: {
  title: string;
  titleId?: string | undefined;
  people: TraceOf[];
  height?: number;
}) {
  const [ref, W] = useWidth<HTMLDivElement>(640, 240);
  const [at, setAt] = useState<number | null>(null);
  const id = useId();
  const first = people[0]?.trace;
  const many = people.length > 1;

  const scale = useMemo(() => {
    const vs = people.flatMap(({ trace: t }) => [
      ...t.hr.filter((v): v is number => v !== null),
      ...(people.length > 1 ? [] : t.usual.flatMap((u) => u ?? [])),
    ]);
    if (!vs.length) return null;
    const lo = Math.floor((Math.min(...vs) - 4) / 10) * 10;
    const hi = Math.max(lo + 40, Math.ceil((Math.max(...vs) + 4) / 10) * 10);
    return { lo, hi };
  }, [people]);

  if (!first) return null;
  const n = first.hr.length;
  const lanes = people.length * (LANE + LANE_GAP);
  const plot = height - TOP - lanes - 6;
  const span = Math.max(1, W - GUTTER);
  const x = (i: number) => GUTTER + ((i + 0.5) / n) * span;
  const y = (v: number) => (scale ? TOP + (1 - (v - scale.lo) / (scale.hi - scale.lo)) * plot : 0);
  const line = (t: Trace, [a, b]: [number, number]) =>
    a === b
      ? `M${x(a) - 1} ${y(t.hr[a] as number)}h2`
      : Array.from(
          { length: b - a + 1 },
          (_, k) => `${k ? "L" : "M"}${x(a + k).toFixed(1)} ${y(t.hr[a + k] as number).toFixed(1)}`,
        ).join("");
  const band = (t: Trace, [a, b]: [number, number], edge: 0 | 1) =>
    Array.from(
      { length: b - a + 1 },
      (_, k) => `${x(a + k).toFixed(1)} ${y((t.usual[a + k] as [number, number])[edge]).toFixed(1)}`,
    );

  // Where the reading stands when it is moved for the first time: the newest point.
  const newest = Math.max(
    0,
    Math.min(n - 1, Math.ceil(Math.max(...people.map((p) => p.trace.upTo)) / first.bucket) - 1),
  );
  const move = (i: number) => setAt(Math.max(0, Math.min(n - 1, i)));
  const onPointer = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    move(Math.floor(((e.clientX - r.left - GUTTER) / Math.max(1, r.width - GUTTER)) * n));
  };
  const onKey = (e: KeyboardEvent) => {
    const from = at ?? newest;
    const step = e.shiftKey ? 12 : 1;
    const to: Record<string, number> = {
      ArrowLeft: from - step,
      ArrowDown: from - step,
      ArrowRight: from + step,
      ArrowUp: from + step,
      PageDown: from - 12,
      PageUp: from + 12,
      Home: 0,
      End: newest,
    };
    if (e.key === "Escape") return setAt(null);
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    // The arrow keys also turn the day on the page around it: here they read the line.
    e.stopPropagation();
    move(next);
  };
  const said = (i: number) =>
    `${clockOf(i * first.bucket)}. ${people
      .map((p) => {
        const r = reading(p.trace, i);
        return `${p.name ? `${p.name}: ` : ""}${[r.value, r.rest].filter(Boolean).join(", ")}`;
      })
      .join(". ")}`;

  return (
    <div className={s.trace}>
      <CardHead title={title} id={titleId}>
        <Method id="dayTrace" />
        <DayHours title={title} people={people} />
      </CardHead>
      <div className={s.read} data-many={many || undefined}>
        {at === null ? (
          many ? (
            people.map((p) => (
              <p key={p.name} className={s.lead}>
                <i style={{ background: `var(--${p.tone})` }} aria-hidden />
                <b>{p.name}</b> {whole(p.trace.lead)}
              </p>
            ))
          ) : (
            <p className={s.lead}>{whole(first.lead)}</p>
          )
        ) : (
          <>
            <time className={s.time}>{clockOf(at * first.bucket)}</time>
            {people.map((p) => {
              const r = reading(p.trace, at);
              return (
                <p key={p.name ?? "one"} className={s.now}>
                  {many && <i style={{ background: `var(--${p.tone})` }} aria-hidden />}
                  {r.value && <b data-out={(!many && unusual(p.trace, at)) || undefined}>{r.value}</b>}
                  <span>{r.rest}</span>
                </p>
              );
            })}
          </>
        )}
      </div>
      <div
        ref={ref}
        className={s.plot}
        style={{ height }}
        role="slider"
        tabIndex={0}
        aria-label="Heart rate through the day. Arrow keys read it, Shift with an arrow moves an hour."
        aria-valuemin={0}
        aria-valuemax={1440 - first.bucket}
        aria-valuenow={(at ?? newest) * first.bucket}
        aria-valuetext={said(at ?? newest)}
        aria-describedby={`${id}-key`}
        onKeyDown={onKey}
        onBlur={() => setAt(null)}
        onPointerDown={onPointer}
        onPointerMove={onPointer}
        onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)}
      >
        <svg width={W} height={height} aria-hidden="true">
          {scale &&
            [scale.lo, (scale.lo + scale.hi) / 2, scale.hi].map((v) => (
              <g key={v}>
                <line x1={GUTTER} x2={W} y1={y(v)} y2={y(v)} className={s.grid} />
                <text x={0} y={y(v) + 4} className={s.tick}>
                  {Math.round(v)}
                </text>
              </g>
            ))}
          {[6, 12, 18].map((h) => (
            <line
              key={h}
              x1={GUTTER + (h / 24) * span}
              x2={GUTTER + (h / 24) * span}
              y1={TOP}
              y2={TOP + plot}
              className={s.grid}
            />
          ))}
          <g className={s.drawn}>
            {!many &&
              runs(first.usual, (u) => u !== null).map((r) => (
                <g key={r[0]}>
                  <path
                    className={s.band}
                    d={`M${band(first, r, 1).join("L")}L${band(first, r, 0).reverse().join("L")}Z`}
                  />
                  <path className={s.bandEdge} d={`M${band(first, r, 1).join("L")}`} />
                  <path className={s.bandEdge} d={`M${band(first, r, 0).join("L")}`} />
                </g>
              ))}
            {people.map(({ trace: t, tone, name }) => (
              <g key={name ?? "one"} style={many ? { stroke: `var(--${tone})` } : undefined}>
                {runs(t.hr, (v) => v !== null).map((r) => (
                  <path key={r[0]} className={s.line} d={line(t, r)} />
                ))}
                {!many && t.above.map((r) => <path key={`u${r[0]}`} className={s.over} d={line(t, r)} />)}
              </g>
            ))}
          </g>
          {people.map(({ trace: t, name }, k) =>
            runs(t.states, () => true).length
              ? segments(t).map(([a, b, state]) => (
                  <rect
                    key={`${name}${a}`}
                    x={GUTTER + (a / n) * span}
                    width={Math.max(1, ((b - a + 1) / n) * span - 0.75)}
                    y={height - lanes + k * (LANE + LANE_GAP)}
                    height={LANE}
                    rx={2}
                    data-state={state}
                    className={s.state}
                  />
                ))
              : null,
          )}
          {many &&
            people.map(({ tone, name }, k) => (
              <circle
                key={name}
                cx={GUTTER - 9}
                cy={height - lanes + k * (LANE + LANE_GAP) + LANE / 2}
                r={3.5}
                style={{ fill: `var(--${tone})` }}
              />
            ))}
          {at !== null && (
            <g>
              <line x1={x(at)} x2={x(at)} y1={0} y2={height} className={s.cursor} />
              {people.map(({ trace: t, tone, name }) =>
                t.hr[at] == null ? null : (
                  <circle
                    key={name ?? "one"}
                    cx={x(at)}
                    cy={y(t.hr[at] as number)}
                    r={5}
                    className={s.dot}
                    style={many ? { fill: `var(--${tone})` } : undefined}
                    data-out={(!many && unusual(t, at)) || undefined}
                  />
                ),
              )}
            </g>
          )}
        </svg>
      </div>
      <div className={s.hours} style={{ paddingLeft: GUTTER }} aria-hidden>
        <span>00</span>
        <span>06</span>
        <span>12</span>
        <span>18</span>
        <span>24</span>
      </div>
      <ul id={`${id}-key`} className={s.key}>
        {!many && (
          <>
            <li>
              <i className={s.keyBand} /> {first.wait ? `Usual range: ${first.wait}` : "Usual at this time"}
            </li>
            {first.above.length > 0 && (
              <li>
                <i data-over /> Above usual, without exercise
              </li>
            )}
          </>
        )}
        {(["asleep", "still", "light", "brisk", "training"] as const)
          .filter((k) => people.some((p) => p.trace.states.includes(k)))
          .map((k) => (
            <li key={k}>
              <i data-state={k} /> {k === "asleep" && !many ? "Asleep since midnight" : WORD[k]}
              {!many && first.totals && <b>{hm(first.totals[k === "training" ? "workout" : k])}</b>}
            </li>
          ))}
        {!many && (first.totals?.unknown ?? 0) > 0 && (
          <li>
            <i data-state="unknown" /> {WORD.unknown} <b>{hm(first.totals?.unknown ?? 0)}</b>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Stretches of one state, up to the last reading; time that is not known is left empty. */
function segments(t: Trace): Array<[number, number, TraceState]> {
  const out: Array<[number, number, TraceState]> = [];
  t.states.forEach((state, i) => {
    if (state === "unknown" || i * t.bucket >= t.upTo) return;
    const last = out.at(-1);
    if (last && last[2] === state && last[1] === i - 1) last[1] = i;
    else out.push([i, i, state]);
  });
  return out;
}
