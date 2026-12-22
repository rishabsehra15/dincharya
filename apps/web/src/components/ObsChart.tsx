import type { ObsPoint, ObsRow } from "@dincharya/engine";
import { Fragment, type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { dayOfMonth, fixed, isWeekend, shortDate, signed, weekdayLetter } from "../format.ts";
import { useWide } from "../useWide.ts";
import { MethodBody } from "./Method.tsx";
import s from "./ObsChart.module.css";
import { CardHead } from "./Page.tsx";
import { InfoButton, TableButton } from "./SheetButton.tsx";
import { focusFromKeys, keysHint } from "./TrendChart.tsx";
import { useWidth } from "./useWidth.ts";

interface Props {
  dates: string[];
  rows: ObsRow[];
  /** The date the page is showing; its column is marked. */
  selected: string;
  onSelect?: (date: string) => void;
  caption: string;
  /** The name of the card the chart fills. */
  title: string;
  titleId?: string | undefined;
  /** Only the rows: no legend and no notes under the chart. For a screen that links to the full chart. */
  compact?: boolean;
}

/** Below this column width a night gets a small dot, the device's number becomes a line, and dates thin out. */
const DENSE_BELOW_PX = 22;
/** A chart narrower than this puts each row's name and value above its plot, not beside it. */
const STACK_BELOW_PX = 560;
/** The device's number and the portal's count as agreeing when they are closer than this (in the row's unit). */
const AGREE_WITHIN = 1;
const ROW_H = 84;
const PAD = 12;
const monthOf = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
const isMonday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() === 1;
const has = (v: number | null | undefined): v is number => v !== null && v !== undefined;

/** Date labels for narrow columns: month starts first, then Mondays, none closer than `gap` columns. */
export function sparseLabels(dates: string[], gap: number): string[] {
  const out = dates.map(() => "");
  const kept: number[] = [];
  const place = (i: number, text: string) => {
    if (kept.some((k) => Math.abs(k - i) < gap)) return;
    out[i] = text;
    kept.push(i);
  };
  dates.forEach((d, i) => {
    if (dayOfMonth(d) === "1") place(i, monthOf(d));
  });
  dates.forEach((d, i) => {
    if (isMonday(d)) place(i, dayOfMonth(d));
  });
  return out;
}

/** Runs of consecutive points as polyline strings; a missing value ends a run. */
function runs(
  points: ObsPoint[],
  pick: (p: ObsPoint) => number | null | undefined,
  xy: (i: number, v: number) => string,
) {
  const out: string[][] = [];
  let cur: string[] = [];
  points.forEach((p, i) => {
    const v = pick(p);
    if (!has(v)) {
      if (cur.length) out.push(cur);
      cur = [];
    } else cur.push(xy(i, v));
  });
  if (cur.length) out.push(cur);
  return out;
}

function domain(row: ObsRow): [number, number] | null {
  const vs: number[] = [];
  for (const p of row.points) {
    if (p.v !== null) vs.push(p.v);
    if (p.line !== null) vs.push(p.line);
    if (has(p.t)) vs.push(p.t);
    if (p.band) vs.push(p.band[0], p.band[1]);
  }
  if (!vs.length) return null;
  let lo = Math.min(...vs);
  let hi = Math.max(...vs);
  const span = hi - lo || Math.max(1, Math.abs(hi) * 0.1);
  lo -= span * 0.12;
  hi += span * 0.12;
  return [lo, hi];
}

function text(row: ObsRow, v: number | null | undefined): string {
  if (!has(v)) return "no data";
  if (row.key === "temp") return `${signed(v, 1)} ${row.unit}`;
  if (row.key === "sleep") {
    const m = Math.round(v * 60);
    return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
  }
  return `${fixed(v, row.digits)} ${row.unit}`;
}

/** A part of a table cell that stays on one line, so that a cell wraps between its parts only. */
const whole = (part: string) => part.replaceAll(" ", "\u00a0");

/** What the chart shows of the portal's own value for one night of one row, as a sentence for the table. */
function cellText(row: ObsRow, p: ObsPoint | undefined): string {
  if (!p) return "no data";
  const parts = [text(row, p.v)];
  if (has(p.line)) parts.push(`7-night mean ${text(row, p.line)}`);
  if (p.out) parts.push(`${p.out === "high" ? "above" : "below"} your range`);
  return parts.map(whole).join("; ");
}

/**
 * The device's own numbers of a row, for a table column of their own beside the portal's: null
 * for a row without any. One device is named once, in the head; where several devices gave the
 * numbers, each number names its device (`by`).
 */
function deviceColumn(row: ObsRow): {
  head: string;
  cell: (p: ObsPoint | undefined) => { n: string; by: string | null } | null;
} | null {
  const by = (p: ObsPoint) => p.tBy ?? "Tracker";
  const devices = [...new Set(row.points.filter((p) => has(p.t)).map(by))];
  if (!devices.length) return null;
  const one = devices.length === 1;
  return {
    head: `${one ? devices[0] : "Device"}, ${row.trackerWhat ?? "own value"}`,
    cell: (p) => (p && has(p.t) ? { n: fixed(p.t, row.digits), by: one ? null : by(p) } : null),
  };
}

function RowPlot({
  row,
  dates,
  hot,
  selected,
  dense,
}: {
  row: ObsRow;
  dates: string[];
  hot: number | null;
  selected: number;
  dense: boolean;
}) {
  const dom = domain(row);
  const n = dates.length;
  const y = (v: number) =>
    dom ? PAD + (1 - (v - dom[0]) / (dom[1] - dom[0])) * (ROW_H - 2 * PAD) : ROW_H / 2;
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const xy = (i: number, v: number) => `${x(i)},${y(v)}`;
  const segments = runs(row.points, (p) => p.line, xy);
  const tracker = dense ? runs(row.points, (p) => p.t, xy) : [];
  // The band's two edges, each as runs across the nights that have a band.
  const edges = [0, 1].flatMap((k) =>
    runs(
      row.points,
      (p) => p.band?.[k as 0 | 1],
      (i, v) => `${(i / n) * 100},${y(v)} ${((i + 1) / n) * 100},${y(v)}`,
    ),
  );
  return (
    <svg className={s.plot} viewBox={`0 0 100 ${ROW_H}`} preserveAspectRatio="none" aria-hidden="true">
      {dates.map((d, i) => (
        <rect
          key={d}
          x={(i / n) * 100}
          y={0}
          width={100 / n}
          height={ROW_H}
          className={
            i === hot
              ? s.colHot
              : i === selected
                ? s.colSel
                : isWeekend(d)
                  ? s.colWeekend
                  : dense && !isMonday(d)
                    ? s.colPlain
                    : s.col
          }
        />
      ))}
      {row.points.map((p, i) =>
        p.band ? (
          <rect
            key={`b${p.date}`}
            x={(i / n) * 100}
            width={100 / n + 0.02}
            y={y(p.band[1])}
            height={Math.max(0.5, y(p.band[0]) - y(p.band[1]))}
            className={s.band}
          />
        ) : null,
      )}
      {edges.map((seg) => (
        <polyline
          key={`e${seg[0]}`}
          points={seg.join(" ")}
          className={s.bandEdge}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {tracker.map((seg) => (
        <polyline
          key={`t${seg[0]}`}
          points={seg.join(" ")}
          className={s.trackerLine}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {segments.map((seg) => (
        <polyline key={seg[0]} points={seg.join(" ")} className={s.line} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

/** Dots and rings are drawn in HTML over the SVG so they stay round when the plot stretches. */
function RowMarks({ row, n, dense }: { row: ObsRow; n: number; dense: boolean }) {
  const dom = domain(row);
  if (!dom) return null;
  const top = (v: number) =>
    `${((PAD + (1 - (v - dom[0]) / (dom[1] - dom[0])) * (ROW_H - 2 * PAD)) / ROW_H) * 100}%`;
  // A night that is not judged on its own is context; where there is a 7-night mean the warning sits on it.
  const context = row.nights === "context";
  const pct = (v: number) =>
    ((PAD + (1 - (v - dom[0]) / (dom[1] - dom[0])) * (ROW_H - 2 * PAD)) / ROW_H) * 100;
  return (
    <div className={s.marks} data-dense={dense || undefined} aria-hidden="true">
      {row.points.map((p, i) => {
        const left = `${((i + 0.5) / n) * 100}%`;
        // The device's number: a ring round the dot when the two agree, else its own ring on a stem
        // whose length is the difference.
        const agrees = has(p.t) && p.v !== null && Math.abs(p.t - p.v) < AGREE_WITHIN;
        return (
          <span key={p.date}>
            {!dense && has(p.t) && p.v !== null && !agrees && (
              <i
                className={s.stem}
                style={{
                  left,
                  top: `${Math.min(pct(p.t), pct(p.v))}%`,
                  height: `${Math.abs(pct(p.t) - pct(p.v))}%`,
                }}
              />
            )}
            {!dense && has(p.t) && (
              <i
                className={agrees ? s.ringAround : s.ring}
                style={{ left, top: top(agrees ? (p.v as number) : p.t) }}
              />
            )}
            {p.v !== null && (
              <i
                className={context ? s.dotContext : p.out ? s.dotOut : s.dot}
                style={{ left, top: top(p.v) }}
              />
            )}
            {context && p.out && has(p.line) && <i className={s.dotOut} style={{ left, top: top(p.line) }} />}
          </span>
        );
      })}
    </div>
  );
}

export function ObsChart({ dates, rows, selected, onSelect, caption, title, titleId, compact }: Props) {
  const [hot, setHot] = useState<number | null>(null);
  /** True while the chart has the focus of the keyboard: the hint is shown. */
  const [keys, setKeys] = useState(false);
  const id = useId();
  const sel = dates.indexOf(selected);
  const n = dates.length;
  const [colsRef, colsW] = useWidth<HTMLDivElement>(0);
  const wide = useWide();
  const body = useRef<HTMLDivElement>(null);
  // Until the chart is measured, a phone is taken to be narrow and a wide screen wide.
  const stacked = colsW ? colsW < STACK_BELOW_PX : !wide;

  // A finger leaves the screen after every tap, so a night read by touch stays until a tap elsewhere.
  useEffect(() => {
    if (hot === null) return;
    const away = (e: PointerEvent) => {
      if (!body.current?.contains(e.target as Node)) setHot(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [hot]);
  // Until the header is measured, assume a desktop-wide chart.
  const colW = (colsW || 900) / n;
  const dense = colW < DENSE_BELOW_PX;
  const labels = useMemo(
    () => (dense ? sparseLabels(dates, Math.ceil(36 / colW)) : []),
    [dense, dates, colW],
  );
  const readout = hot === null ? null : dates[hot];
  const all = rows.flatMap((r) => r.points);
  const shown = {
    band: all.some((p) => p.band),
    out: all.some((p) => p.out),
    line: all.some((p) => p.line !== null),
    context: rows.some((r) => r.nights === "context" && r.points.some((p) => p.v !== null)),
  };
  const ringOf = rows.find((r) => r.points.some((p) => has(p.t)));
  const methods = [...new Map(rows.map((r) => [r.method, r.label])).entries()];

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // A key shows that the keyboard is in use, also after a click gave the focus.
    setKeys(true);
    const i = hot ?? sel;
    if (e.key === "ArrowLeft") setHot(Math.max(0, i - 1));
    else if (e.key === "ArrowRight") setHot(Math.min(n - 1, i + 1));
    else if (e.key === "Home") setHot(0);
    else if (e.key === "End") setHot(n - 1);
    else if ((e.key === "Enter" || e.key === " ") && hot !== null && onSelect) onSelect(dates[hot] as string);
    else if (e.key === "Escape") setHot(null);
    else return;
    e.preventDefault();
  };

  const colFromEvent = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return Math.min(n - 1, Math.max(0, Math.floor(((clientX - r.left) / r.width) * n)));
  };

  const table = useMemo(() => {
    // The portal's value of each row, and beside it the device's own number where the row has one.
    const cols = rows.map((r) => ({ r, device: deviceColumn(r) }));
    return (
      <table className={s.table}>
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Night</th>
            {cols.map(({ r, device }) => (
              <Fragment key={r.key}>
                <th scope="col">{r.label}</th>
                {device && (
                  <th scope="col" data-device>
                    {device.head}
                  </th>
                )}
              </Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Your range now</th>
            {cols.map(({ r, device }) => (
              <Fragment key={r.key}>
                <td>{r.band ?? "none"}</td>
                {device && <td data-device />}
              </Fragment>
            ))}
          </tr>
          {[...dates].reverse().map((d) => (
            <tr key={d}>
              <th scope="row">{whole(shortDate(d))}</th>
              {cols.map(({ r, device }) => {
                const p = r.points.find((q) => q.date === d);
                const own = device?.cell(p);
                return (
                  <Fragment key={r.key}>
                    <td>{cellText(r, p)}</td>
                    {device && (
                      <td data-device>
                        {own?.n}
                        {own?.by && <span className={s.by}> {own.by}</span>}
                      </td>
                    )}
                  </Fragment>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }, [dates, rows, caption]);

  return (
    <figure
      className={s.chart}
      aria-labelledby={`${id}-cap`}
      data-stacked={stacked || undefined}
      data-compact={compact || undefined}
    >
      <figcaption id={`${id}-cap`} className="visually-hidden">
        {caption}
      </figcaption>
      <div className={s.top}>
        <CardHead title={title} id={titleId}>
          <InfoButton label="How each range is made">
            <div className={s.methods}>
              {methods.map(([m, label]) => (
                <details key={m}>
                  <summary>{label}</summary>
                  <MethodBody id={m} />
                </details>
              ))}
            </div>
          </InfoButton>
          <TableButton title={caption}>
            <div className={s.tableScroll}>{table}</div>
          </TableButton>
        </CardHead>
      </div>
      <p id={`${id}-keys`} className="visually-hidden">
        Left and right arrow keys read one night at a time. Home and End jump to the first and last night.
        {onSelect ? " Enter opens that day." : ""} Escape closes the readout. The same values are in a table
        behind the "Show as a table" button.
      </p>
      <div className={s.head} aria-hidden="true">
        <div className={s.headLabel}>
          <span>Night ending{stacked ? ` ${shortDate(dates[hot ?? sel] ?? selected)}` : ""}</span>
          {keys && <span className={s.keys}>{keysHint("a night")}</span>}
        </div>
        <div
          ref={colsRef}
          className={s.headCols}
          style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
        >
          {dates.map((d, i) => {
            const cls =
              i === hot ? s.headHot : i === sel ? s.headSel : isWeekend(d) ? s.headWeekend : s.headCol;
            if (!dense)
              return (
                <div key={d} className={cls}>
                  <span className={s.wd}>{weekdayLetter(d)}</span>
                  <span className={s.dm}>{dayOfMonth(d)}</span>
                </div>
              );
            return (
              <div key={d} className={cls} data-dense>
                <span className={s.dm}>{labels[i]}</span>
              </div>
            );
          })}
        </div>
      </div>
      <div
        ref={body}
        className={s.body}
        tabIndex={0}
        role="application"
        aria-roledescription="observation chart"
        aria-label={caption}
        aria-describedby={`${id}-keys`}
        onKeyDown={onKey}
        onFocus={(e) => setKeys(focusFromKeys(e.currentTarget))}
        onBlur={() => {
          setHot(null);
          setKeys(false);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setHot(null);
        }}
      >
        {rows.map((row) => {
          // A narrow chart has no floating readout: the row itself shows the night being read.
          const p = stacked && hot !== null ? row.points[hot] : null;
          return (
            <div key={row.key} className={s.row}>
              {p ? (
                <div className={s.label}>
                  <span className={s.name}>{row.label}</span>
                  <span className={s.value} data-out={p.out ? true : undefined}>
                    {has(p.line) ? `${text(row, p.line)} (7-night)` : text(row, p.v)}
                  </span>
                  {has(p.t) && (
                    <span className={s.trackerText}>
                      {p.tBy ?? "Tracker"} {fixed(p.t, row.digits)}
                    </span>
                  )}
                  <span className={s.bandText}>
                    {p.out ? `${p.out === "high" ? "Above" : "Below"} your range` : (row.band ?? "")}
                  </span>
                </div>
              ) : (
                <div className={s.label}>
                  <span className={s.name}>{row.label}</span>
                  <span className={s.value}>{row.value ?? "no data"}</span>
                  {row.tracker && <span className={s.trackerText}>{row.tracker}</span>}
                  <span className={s.bandText}>{row.band ?? ""}</span>
                </div>
              )}
              {/* biome-ignore lint/a11y/noStaticElementInteractions: pointer layer mirrors the keyboard control on the parent */}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: the parent handles the same action from the keyboard */}
              <div
                className={s.cell}
                data-clickable={onSelect ? true : undefined}
                onPointerDown={(e) => {
                  // Where a tap opens the day, the tap is the reading; else a tap reads the night.
                  if (e.pointerType !== "mouse" && !onSelect)
                    setHot(colFromEvent(e.clientX, e.currentTarget));
                }}
                onPointerMove={(e) => setHot(colFromEvent(e.clientX, e.currentTarget))}
                onClick={(e) => onSelect?.(dates[colFromEvent(e.clientX, e.currentTarget)] as string)}
              >
                <RowPlot row={row} dates={dates} hot={hot} selected={sel} dense={dense} />
                <RowMarks row={row} n={n} dense={dense} />
              </div>
            </div>
          );
        })}
        {readout && hot !== null && !stacked && (
          <div
            className={s.readout}
            data-side={hot >= n / 2 ? "left" : "right"}
            style={{ left: `calc(var(--label-w) + (100% - var(--label-w)) * ${(hot + 0.5) / n})` }}
            role="status"
          >
            <div className={s.readoutDate}>{shortDate(readout)}</div>
            {rows.map((r) => {
              const p = r.points[hot];
              return (
                <div key={r.key}>
                  <div className={s.readoutRow}>
                    <b className={p?.out && r.nights !== "context" ? s.readoutOut : undefined}>
                      {text(r, p?.v)}
                    </b>
                    <span>{r.label}</span>
                  </div>
                  {has(p?.line) && (
                    <div className={s.readoutRow}>
                      <b className={p?.out ? s.readoutOut : undefined}>{text(r, p?.line)}</b>
                      <span>7-night mean</span>
                    </div>
                  )}
                  {has(p?.t) && (
                    <div className={s.readoutRow} data-device>
                      <b>{text(r, p?.t)}</b>
                      <span>
                        {p?.tBy ?? "Tracker"}, {r.trackerWhat ?? "own value"}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className={s.legend}>
        {shown.band && (
          <span className={s.legendItem}>
            <i className={s.keyBand} /> Your normal range
          </span>
        )}
        <span className={s.legendItem}>
          <i className={s.keyDot} /> Night
        </span>
        {shown.out && (
          <span className={s.legendItem}>
            <i className={s.keyOut} /> Outside your range
          </span>
        )}
        {shown.line && (
          <span className={s.legendItem}>
            <i className={s.keyLine} /> 7-night mean: this is judged
          </span>
        )}
        {shown.context && (
          <span className={s.legendItem}>
            <i className={s.keyContext} /> Single night, for context
          </span>
        )}
        {ringOf && (
          <span className={s.legendItem}>
            <i className={dense ? s.keyTrackerLine : s.keyRing} /> Your tracker's own{" "}
            {ringOf.trackerWhat ?? "number"}
            {dense ? "" : ", a ring round the dot when the two agree"}
          </span>
        )}
      </div>
    </figure>
  );
}
