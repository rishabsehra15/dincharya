import type { Chart, Series } from "@dincharya/engine";
import { scaleLinear } from "d3-scale";
import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { dayMonth, fixed, hm, shortDate } from "../format.ts";
import { Method } from "./Method.tsx";
import { CardHead } from "./Page.tsx";
import { TableButton } from "./SheetButton.tsx";
import s from "./TrendChart.module.css";
import { type TextFont, useRuler, useWidth } from "./useWidth.ts";

const DAY = 86_400_000;
const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);
const isoOf = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

const TONE: Record<Series["tone"], string> = {
  ink: "var(--ink)",
  s1: "var(--s1)",
  s2: "var(--s2)",
  s3: "var(--s3)",
  mute: "var(--s-mute)",
  band: "var(--band)",
  ring: "var(--ink-3)",
  p1: "var(--p1)",
  p2: "var(--p2)",
  p3: "var(--p3)",
  p4: "var(--p4)",
};

/** The fonts of the chart's own text, as TrendChart.module.css sets them: what is measured must match. */
export const TICK_FONT: TextFont = { px: 11.5, weight: 400 };
const END_FONT: TextFont = { px: 12, weight: 700 };

/** Between a tick label and the plot, and between an end label and the edge of the drawing. */
const TICK_GAP = 8;
const EDGE = 2;
/** Between the dot at the end of a person's line and the person's label. */
const PERSON_GAP = 9;

/** The one line a sighted person sees while a chart has keyboard focus. */
export function keysHint(what: string): string {
  return `Arrow keys read ${what}`;
}

/** Whether an element took the focus from the keyboard; a browser that cannot say counts as yes. */
export function focusFromKeys(el: Element): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** A unit as it follows its number on an axis: a percent sign stands against it, a word after a space. */
export function unitAfter(unit: string): string {
  return unit === "%" ? unit : ` ${unit}`;
}

/** Keeps end labels at least `gap` px apart, in place, by pushing the lower ones down. */
export function spread(ys: number[], gap = 13): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < order.length; k++) {
    const prev = order[k - 1] as { y: number };
    const cur = order[k] as { y: number };
    if (cur.y - prev.y < gap) cur.y = prev.y + gap;
  }
  const out: number[] = [];
  for (const o of order) out[o.i] = o.y;
  return out;
}

function fmt(c: Chart, v: number, digits = c.digits): string {
  if (c.fmt === "clock") {
    const m = Math.round(((((v + 12) % 24) + 24) % 24) * 60) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  }
  return fixed(v, digits);
}

/**
 * A value as text beside the plot, in the readout and in the table. A length of time in hours is
 * written as hours and minutes ("6 h 42"), as everywhere else.
 */
function valueText(c: Chart, v: number): string {
  return c.fmt !== "clock" && c.unit === "h" ? hm(v * 60) : fmt(c, v);
}

/**
 * A key for each point of a series: its day, and a count where the series has several values on
 * one day (two body scans on one date).
 */
function withKeys<T extends readonly [number, ...unknown[]]>(
  pts: readonly T[],
): Array<{ p: T; key: string }> {
  const seen = new Map<number, number>();
  return pts.map((p) => {
    const n = seen.get(p[0]) ?? 0;
    seen.set(p[0], n + 1);
    return { p, key: n ? `${p[0]}#${n}` : `${p[0]}` };
  });
}

/** A picture's own numbers as a table, in a sheet. The first cell of each row names the row. */
export function ChartTable({
  title,
  head,
  rows,
}: {
  /** What the picture shows: the sheet's name. */
  title: string;
  head: string[];
  rows: Array<{ key: string; cells: string[] }>;
}) {
  return (
    <TableButton title={title}>
      <div className={s.scroll}>
        <table>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.cells[0]}</th>
                {head.slice(1).map((h, i) => (
                  <td key={h}>{r.cells[i + 1]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </TableButton>
  );
}

interface Props {
  /** The name on the page, where the card around the chart already says a part of it. */
  title?: string;
  chart: Chart;
  /** Without its own frame, for use inside a panel that already has one. */
  bare?: boolean;
  /** Days shown, ending on `end`. */
  days: number;
  end: string;
  height?: number;
  /** Shown beside the title when the chart keeps its own window and does not follow the page's range control. */
  fixedWindow?: string;
  /**
   * Fits the y axis to the values, where it is otherwise rounded outward to round numbers. The
   * axis still shows at least this span, in the chart's unit. A reference line within one span of
   * the values is on the axis; one further off is named at the edge of the plot it lies beyond.
   */
  fit?: number;
  /** A line that joins days without a value still breaks where two values are more than this many days apart. */
  gapDays?: number;
}

export function TrendChart({
  chart: c,
  days,
  end,
  height = 220,
  fixedWindow,
  bare,
  fit,
  gapDays,
  title = c.title,
}: Props) {
  const [ref, W] = useWidth<HTMLDivElement>(640, 280);
  const ruler = useRuler(ref, W);
  const [hot, setHot] = useState<number | null>(null);
  /** True while the chart has the focus of the keyboard: the hint is shown. */
  const [keys, setKeys] = useState(false);
  const id = useId();

  // A finger leaves the screen after every tap, so a day read by touch stays until a tap elsewhere.
  useEffect(() => {
    if (hot === null) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setHot(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [hot, ref]);
  const last = dayNum(end);
  const first = last - days + 1;

  const series = useMemo(
    () =>
      c.series.map((x) => ({
        ...x,
        pts: x.data
          .map((d) => [dayNum(d[0]), d[1], d[2]] as [number, number, number | undefined])
          .filter((d) => d[0] >= first && d[0] <= last),
      })),
    [c.series, first, last],
  );
  const has = series.some((x) => x.pts.length > 0);
  const dataDays = useMemo(
    () => [...new Set(series.flatMap((x) => x.pts.map((p) => p[0])))].sort((a, b) => a - b),
    [series],
  );

  const vals: number[] = [];
  for (const x of series)
    for (const p of x.pts) {
      vals.push(p[1]);
      if (p[2] !== undefined) vals.push(p[2]);
    }
  // A fitted axis is as tall as its values, and widened evenly to the least span it may show.
  const fitted = fit !== undefined && !c.zero && c.fmt !== "clock";
  // A reference joins a fitted axis only when it lies within one span of the values. One further
  // off would flatten them, so it gets no line: it is named at the edge it lies beyond.
  const reach = fitted && vals.length ? Math.max(Math.max(...vals) - Math.min(...vals), fit) : null;
  const refs = (c.refs ?? []).map((r) => ({
    ...r,
    at:
      reach === null
        ? ("on" as const)
        : r.v < Math.min(...vals) - reach
          ? ("below" as const)
          : r.v > Math.max(...vals) + reach
            ? ("above" as const)
            : ("on" as const),
  }));
  for (const r of refs) if (r.at === "on") vals.push(r.v);
  if (c.refBand) vals.push(c.refBand.lo, c.refBand.hi);
  let lo = vals.length ? Math.min(...vals) : 0;
  let hi = vals.length ? Math.max(...vals) : 1;
  if (c.zero) lo = Math.min(0, lo);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.08;
  if (!c.zero) lo -= pad;
  hi += pad;
  if (fitted && hi - lo < fit) {
    const short = (fit - (hi - lo)) / 2;
    lo -= short;
    hi += short;
  }
  const mt = 14;
  const mb = 24;
  const ph = height - mt - mb;
  const y = scaleLinear()
    .domain([lo, hi])
    .range([mt + ph, mt]);
  let ticks: number[];
  if (c.fmt === "clock") {
    // Clock axes tick on whole hours, at a step that gives about four labels.
    const hStep = [1, 2, 3, 4, 6].find((h) => (hi - lo) / h <= 5) ?? 6;
    ticks = [];
    for (let t = Math.ceil(lo / hStep) * hStep; t <= hi; t += hStep) ticks.push(t);
  } else if (c.unit === "h") {
    // Lengths of time tick on whole quarters of an hour, so that a label is a time and no decimal.
    const hStep = [0.25, 0.5, 1, 2, 4].find((h) => (hi - lo) / h <= 4) ?? 6;
    if (!fitted) y.domain([Math.floor(lo / hStep) * hStep, Math.ceil(hi / hStep) * hStep]);
    ticks = [];
    const [from, to] = y.domain() as [number, number];
    for (let t = Math.ceil(from / hStep) * hStep; t <= to + 1e-9; t += hStep) ticks.push(t);
  } else {
    if (c.domain) y.domain(c.domain);
    else if (!fitted) y.nice(4);
    ticks = c.domain ? y.ticks(2) : y.ticks(4);
  }
  const step = ticks.length > 1 ? Math.abs((ticks[1] as number) - (ticks[0] as number)) : 1;
  const tickDigits = c.fmt === "clock" ? 0 : Number.isInteger(step) ? 0 : Number.isInteger(step * 10) ? 1 : 2;
  const py = (v: number) => y(v) as number;
  // The y axis says its unit once, on its top tick: the view's plain word for it where it has one.
  const said = c.fmt === "clock" || c.unit === "h" ? "" : (c.axisUnit ?? c.unit);
  const unitText = said ? unitAfter(said) : "";
  const unitW = unitText ? ruler(unitText, TICK_FONT) : 0;
  const tickText = ticks.map((t) =>
    c.fmt !== "clock" && c.unit === "h"
      ? Number.isInteger(t)
        ? `${t} h`
        : hm(t * 60)
      : fmt(c, t, tickDigits),
  );
  const topTick = ticks.length - 1;
  const widest = Math.max(0, ...tickText.map((t, i) => ruler(t, TICK_FONT) + (i === topTick ? unitW : 0)));
  // A chart of several people labels every line's end with the person's name and value, in ink:
  // the name tells the lines apart, and a dot at the line's end repeats its colour.
  const personEnds = series
    .filter((x) => x.kind === "line" && /^p\d$/.test(x.tone) && x.pts.length)
    .map((x) => {
      const at = x.pts.at(-1) as [number, number, number | undefined];
      return { tone: x.tone, at, text: `${x.name} ${valueText(c, at[1])}` };
    });
  const endLabel = series.find((x) => x.kind === "line" && x.pts.length)?.pts.at(-1) ?? null;
  // A narrow chart keeps less room beside the plot.
  const narrow = W < 420;
  // The room at each side comes from the labels' own widths, so that no label is ever cut. A
  // chart of several people takes nothing off; a chart without them keeps a least room.
  const endRoom = personEnds.length
    ? PERSON_GAP + Math.max(...personEnds.map((e) => ruler(e.text, END_FONT))) + EDGE
    : Math.max(narrow ? 42 : 52, endLabel ? TICK_GAP + ruler(valueText(c, endLabel[1]), END_FONT) + EDGE : 0);
  const m = { l: widest + TICK_GAP + (narrow ? EDGE : 6), r: endRoom, t: mt, b: mb };
  const pw = Math.max(0, W - m.l - m.r);
  const dayW = pw / days;
  const px = (d: number) => m.l + (d - first + 0.5) * dayW;

  const nx = Math.min(6, Math.max(2, Math.floor(pw / 96)));
  const xTicks = Array.from({ length: nx }, (_, i) => Math.round(first + ((days - 1) * i) / (nx - 1)));

  const barW = Math.min(18, Math.max(1.5, dayW - 2));

  const show = (i: number) => setHot(Math.max(0, Math.min(dataDays.length - 1, i)));
  const onKey = (e: KeyboardEvent) => {
    // A key shows that the keyboard is in use, also after a click gave the focus.
    setKeys(true);
    if (!dataDays.length) return;
    if (e.key === "ArrowLeft") show((hot ?? dataDays.length) - 1);
    else if (e.key === "ArrowRight") show((hot ?? dataDays.length - 2) + 1);
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(dataDays.length - 1);
    else if (e.key === "Escape") setHot(null);
    else return;
    e.preventDefault();
  };
  const onMove = (clientX: number, el: Element) => {
    if (!dataDays.length) return;
    const r = el.getBoundingClientRect();
    const d = first + (clientX - r.left - m.l) / dayW - 0.5;
    let best = 0;
    for (let i = 1; i < dataDays.length; i++)
      if (Math.abs((dataDays[i] as number) - d) < Math.abs((dataDays[best] as number) - d)) best = i;
    setHot(best);
  };
  const hotDay = hot === null ? null : (dataDays[hot] as number);
  // The readout sits beside the day it reads, on the side with more room, and never over it.
  const tipW = Math.min(188, Math.floor(W / 2) - 14);
  const tipLeft = (x: number) => (x > W / 2 ? Math.max(0, x - 12 - tipW) : Math.min(x + 12, W - tipW));
  // A label on the plot would sit on the bars, or be crossed by a second line: name it in the legend instead.
  const refsInLegend =
    (c.refs?.length ?? 0) > 0 &&
    (c.series.some((x) => x.kind === "bars") || c.series.filter((x) => x.kind === "line").length > 1);
  // A single line gets a wash under it; bars, dots or a second line would lie in it.
  const alone = series.filter((x) => x.pts.length > 0).length === 1;
  // Hours and minutes carry their own unit.
  const unit = c.fmt === "clock" || !c.unit || c.unit === "h" ? "" : ` ${c.unit}`;
  // Over the plot's top line: which way is better at the left, the keyboard hint at the right.
  // Where the plot is too narrow for both, the hint has the line while it is shown.
  const hint = keysHint("a day");
  const noteFits = !keys || ruler(c.better ?? "", TICK_FONT) + ruler(hint, TICK_FONT) + 2 * TICK_GAP <= pw;

  return (
    <figure className={bare ? s.fig : `${s.fig} card`} data-bare={bare || undefined}>
      <CardHead title={title} id={`${id}-t`} note={fixedWindow}>
        {/* A chart inside another card leaves the research to the head of that card. */}
        {c.method && !bare && <Method id={c.method} />}
        {has && (
          <ChartTable
            title={title}
            head={["Date", ...series.map((x) => x.name)]}
            rows={[...dataDays].reverse().map((d) => ({
              key: String(d),
              cells: [
                shortDate(isoOf(d)),
                ...series.map((x) => {
                  const p = x.pts.find((q) => q[0] === d);
                  if (!p) return "";
                  return x.kind === "band"
                    ? `${valueText(c, p[1])} to ${valueText(c, p[2] as number)}`
                    : valueText(c, p[1]);
                }),
              ],
            }))}
          />
        )}
      </CardHead>
      {(series.length > 1 || refsInLegend) && (
        <ul className={s.legend}>
          {series.length > 1 &&
            series.map((x) => (
              <li key={x.name}>
                <i data-kind={x.kind} data-tone={x.tone} style={{ ["--c" as string]: TONE[x.tone] }} />
                {x.name}
              </li>
            ))}
          {refsInLegend &&
            (c.refs ?? []).map((r) => (
              <li key={r.label}>
                <i data-kind="ref" />
                {r.label}
              </li>
            ))}
        </ul>
      )}
      <div ref={ref} className={s.plotWrap}>
        {has ? (
          <svg
            width={W}
            height={height}
            role="img"
            aria-labelledby={`${id}-t`}
            aria-describedby={`${id}-d`}
            tabIndex={0}
            className={s.svg}
            onKeyDown={onKey}
            onFocus={(e) => setKeys(focusFromKeys(e.currentTarget))}
            onBlur={() => {
              setHot(null);
              setKeys(false);
            }}
            onPointerDown={(e) => {
              if (e.pointerType !== "mouse") onMove(e.clientX, e.currentTarget);
            }}
            onPointerMove={(e) => onMove(e.clientX, e.currentTarget)}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") setHot(null);
            }}
          >
            <title>{title}</title>
            <defs>
              {[...new Set(series.map((x) => x.tone))].map((t) => (
                <linearGradient key={t} id={`${id}-${t}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor={TONE[t]} />
                  <stop offset="1" stopColor={TONE[t]} stopOpacity={0.35} />
                </linearGradient>
              ))}
            </defs>
            {c.refBand && (
              <rect
                x={m.l}
                width={pw}
                y={py(c.refBand.hi)}
                height={Math.max(1, py(c.refBand.lo) - py(c.refBand.hi))}
                fill="var(--band)"
                rx={10}
              />
            )}
            {c.refBand &&
              [c.refBand.lo, c.refBand.hi].map((v) => (
                <line
                  key={v}
                  x1={m.l}
                  x2={m.l + pw}
                  y1={py(v)}
                  y2={py(v)}
                  stroke="var(--band-edge)"
                  opacity={0.35}
                />
              ))}
            {ticks.map((t, i) => (
              <g key={t}>
                <line x1={m.l} x2={m.l + pw} y1={py(t)} y2={py(t)} stroke="var(--rule-soft)" />
                <text
                  x={m.l - TICK_GAP - (i === topTick ? unitW : 0)}
                  y={py(t) + 4}
                  textAnchor="end"
                  className={s.tick}
                >
                  {tickText[i]}
                </text>
                {i === topTick && unitText && (
                  <text x={m.l - TICK_GAP} y={py(t) + 4} textAnchor="end" className={s.axisUnit}>
                    {unitText.trim()}
                  </text>
                )}
              </g>
            ))}
            {c.better && noteFits && (
              <text x={m.l} y={m.t - 4} className={s.axisNote}>
                {c.better}
              </text>
            )}
            {keys && (
              <text x={m.l + pw} y={m.t - 4} textAnchor="end" className={s.keys}>
                {hint}
              </text>
            )}
            {xTicks.map((d, i) => (
              <text
                key={d}
                x={px(d)}
                y={height - 6}
                textAnchor={i === 0 ? "start" : i === nx - 1 ? "end" : "middle"}
                className={s.tick}
              >
                {dayMonth(isoOf(d))}
              </text>
            ))}
            {series
              .filter((x) => x.kind === "band" && x.pts.length > 1)
              .map((x) => (
                <polygon
                  key={x.name}
                  fill={TONE[x.tone]}
                  points={[
                    ...x.pts.map((p) => `${px(p[0])},${py(p[2] as number)}`),
                    ...[...x.pts].reverse().map((p) => `${px(p[0])},${py(p[1])}`),
                  ].join(" ")}
                />
              ))}
            {series
              .filter((x) => x.kind === "bars")
              .map((x) =>
                withKeys(x.pts).map(({ p, key }) => {
                  const y0 = py(Math.max(lo, 0));
                  const y1 = py(p[1]);
                  const h = y0 - y1;
                  if (h <= 0) return null;
                  const r = Math.min(7, h, barW / 2);
                  const l = px(p[0]) - barW / 2;
                  const rt = l + barW;
                  return (
                    <path
                      key={`${x.name}${key}`}
                      fill={`url(#${id}-${x.tone})`}
                      opacity={hotDay === null || hotDay === p[0] ? 1 : 0.55}
                      d={`M${l},${y0}V${y1 + r}Q${l},${y1} ${l + r},${y1}H${rt - r}Q${rt},${y1} ${rt},${y1 + r}V${y0}Z`}
                    />
                  );
                }),
              )}
            {series
              .filter((x) => x.kind === "line")
              .map((x) => {
                let d = "";
                let prev: number | null = null;
                const lone: Array<[number, number]> = [];
                let run = 0;
                const fills: string[] = [];
                let part = "";
                const close = () => {
                  const xs = part.match(/[\d.-]+(?=,)/g);
                  if (xs && xs.length > 1)
                    fills.push(`${part}L${xs.at(-1)},${m.t + ph}L${xs[0]},${m.t + ph}Z`);
                  part = "";
                };
                // A line stops after 3 days without a value. One that joins such days (`connect`)
                // runs on, up to the chart's own gap length when it has one.
                const reach = x.connect ? (gapDays ?? Number.POSITIVE_INFINITY) : 3;
                for (const p of x.pts) {
                  const gap = prev !== null && p[0] - prev > reach;
                  if (prev === null || gap) {
                    if (run === 1 && prev !== null)
                      lone.push([prev, x.pts.find((q) => q[0] === prev)?.[1] as number]);
                    close();
                    part = `M${px(p[0])},${py(p[1])}`;
                    d += `M${px(p[0])},${py(p[1])}`;
                    run = 1;
                  } else {
                    part += `L${px(p[0])},${py(p[1])}`;
                    d += `L${px(p[0])},${py(p[1])}`;
                    run++;
                  }
                  prev = p[0];
                }
                if (run === 1 && prev !== null) lone.push([prev, x.pts.at(-1)?.[1] as number]);
                close();
                return (
                  <g key={x.name}>
                    {/* The one line of a chart stands on a wash of its own colour. */}
                    {alone &&
                      fills.map((f) => <path key={f} d={f} fill={`url(#${id}-${x.tone})`} opacity={0.28} />)}
                    <path
                      d={d}
                      fill="none"
                      stroke={TONE[x.tone]}
                      strokeWidth={2.75}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                    {lone.map(([dx, v]) => (
                      <circle key={dx} cx={px(dx)} cy={py(v)} r={2.5} fill={TONE[x.tone]} />
                    ))}
                  </g>
                );
              })}
            {series
              .filter((x) => x.kind === "dots")
              .map((x) =>
                withKeys(x.pts).map(({ p, key }) => (
                  <circle
                    key={`${x.name}${key}`}
                    cx={px(p[0])}
                    cy={py(p[1])}
                    r={x.tone === "ring" ? 3.5 : 4}
                    fill={x.tone === "ring" ? "var(--panel)" : TONE[x.tone]}
                    stroke={x.tone === "ring" ? TONE.ring : "var(--panel)"}
                    strokeWidth={2}
                  />
                )),
              )}
            {refs.map((r) => {
              if (r.at === "on")
                return (
                  <g key={r.label} data-ref="on">
                    <line
                      x1={m.l}
                      x2={m.l + pw}
                      y1={py(r.v)}
                      y2={py(r.v)}
                      stroke="var(--ink-2)"
                      strokeWidth={1}
                    />
                    {!refsInLegend && (
                      <text x={m.l + 4} y={py(r.v) - 5} className={s.refLabel}>
                        {r.label}
                      </text>
                    )}
                  </g>
                );
              // Off the axis: the label at that edge of the plot, with a mark that points past it.
              const down = r.at === "below";
              const ty = down ? m.t + ph - 7 : m.t + 13;
              const tip = down ? ty + 1 : ty - 9;
              const base = down ? ty - 7 : ty - 1;
              return (
                <g key={r.label} data-ref={r.at}>
                  <path d={`M${m.l + 4},${base}h8l-4,${tip - base}Z`} fill="var(--ink-2)" />
                  <text x={m.l + 17} y={ty} className={s.refLabel}>
                    {r.label}
                  </text>
                </g>
              );
            })}
            {c.refBand && (
              <text x={m.l + 4} y={py(c.refBand.hi) + 13} className={s.refLabel}>
                {c.refBand.label}
              </text>
            )}
            {personEnds.length > 0 &&
              spread(personEnds.map((e) => py(e.at[1]) + 4)).map((y, k) => {
                const e = personEnds[k] as (typeof personEnds)[number];
                return (
                  <g key={e.text}>
                    <circle cx={px(e.at[0])} cy={py(e.at[1])} r={3.5} fill={TONE[e.tone]} />
                    <text x={px(e.at[0]) + PERSON_GAP} y={y} className={s.endLabel}>
                      {e.text}
                    </text>
                  </g>
                );
              })}
            {endLabel && personEnds.length === 0 && (
              <text x={px(endLabel[0]) + TICK_GAP} y={py(endLabel[1]) + 4} className={s.endLabel}>
                {valueText(c, endLabel[1])}
              </text>
            )}
            {hotDay !== null && (
              <line
                x1={px(hotDay)}
                x2={px(hotDay)}
                y1={m.t}
                y2={m.t + ph}
                stroke="var(--ink-2)"
                strokeWidth={1}
              />
            )}
          </svg>
        ) : (
          <p className={s.empty} style={{ height }}>
            {c.series.some((x) => x.data.length) ? "No data in this range." : "No data yet."}
          </p>
        )}
        {hotDay !== null && (
          <div
            className={s.tip}
            role="status"
            style={{ left: tipLeft(px(hotDay)), ["--tip-w" as string]: `${tipW}px` }}
          >
            <div className={s.tipDate}>{shortDate(isoOf(hotDay))}</div>
            {series.map((x) => {
              const p = x.pts.find((q) => q[0] === hotDay);
              if (!p) return null;
              return (
                <div key={x.name} className={s.tipRow}>
                  <i data-kind={x.kind} style={{ ["--c" as string]: TONE[x.tone] }} />
                  <b>
                    {x.kind === "band"
                      ? `${valueText(c, p[1])} to ${valueText(c, p[2] as number)}`
                      : valueText(c, p[1])}
                    {unit}
                  </b>
                  <span>{x.name}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <p id={`${id}-d`} className="visually-hidden">
        Use the left and right arrow keys to read values by day.
        {refs.filter((r) => r.at !== "on").map((r) => ` ${r.label} lies ${r.at} this chart.`)}
      </p>
      {c.note && <p className={s.note}>{c.note}</p>}
    </figure>
  );
}
