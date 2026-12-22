import type { MoveView } from "@dincharya/engine";
import { scaleLinear } from "d3-scale";
import { type KeyboardEvent, useEffect, useId, useState } from "react";
import { useView } from "../api.ts";
import { Arc } from "../components/Arc.tsx";
import { Method } from "../components/Method.tsx";
import { Facts, Failed, Grid, Loading, Page, Panel, Range, toneAttr } from "../components/Page.tsx";
// The day chart is drawn with the trend charts' own text, readout and table.
import tc from "../components/TrendChart.module.css";
import {
  ChartTable,
  focusFromKeys,
  keysHint,
  TICK_FONT,
  TrendChart,
  unitAfter,
} from "../components/TrendChart.tsx";
import { useRuler, useWidth } from "../components/useWidth.ts";
import { count, dayOfMonth, hm, int, weekdayLetter } from "../format.ts";
import g from "./Move.module.css";
import s from "./section.module.css";

/** What the day chart counts, said once on its y axis and in its readout. */
const UNIT = "steps";

/** A plot at least this wide labels five times of day; a narrower one labels three. */
const ROOM_FOR_FIVE_PX = 200;

/** The hour by which a count stands, on the clock: 9 is "09:00", 24 is "24:00". */
const byHour = (h: number) => `${String(h).padStart(2, "0")}:00`;

/**
 * Cumulative steps through the day against a usual comparable day. The chart is drawn at the
 * width of its box, so its text has the size of the other charts' text at every width. An hour
 * is read with the pointer or the arrow keys, and the table under the chart holds the same numbers.
 */
function DayShape({ v }: { v: MoveView }) {
  const [ref, W] = useWidth<HTMLDivElement>(560, 240);
  const ruler = useRuler(ref, W);
  const [hot, setHot] = useState<number | null>(null);
  /** True while the chart has the focus of the keyboard: the hint is shown. */
  const [keys, setKeys] = useState(false);
  const id = useId();

  // A finger leaves the screen after every tap, so an hour read by touch stays until a tap elsewhere.
  useEffect(() => {
    if (hot === null) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setHot(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [hot, ref]);

  const H = Math.round(Math.min(290, Math.max(200, W * 0.52)));
  const usual = v.shape.usual;
  const today = v.shape.today;
  // The hours that have a count on either line: what the table lists and the keyboard reads.
  const rows = v.shape.hours
    .map((h, i) => ({ h, today: today[i] ?? null, usual: usual?.[i] ?? null }))
    .filter((r) => r.today !== null || r.usual !== null);
  const top = Math.max(1000, ...(usual ?? []), ...today.map((x) => x ?? 0), v.steps.goal) * 1.06;
  const mt = 22;
  const mb = 22;
  const y = scaleLinear()
    .domain([0, top])
    .range([H - mb, mt]);
  const py = (n: number) => y(n) as number;
  // The y axis says its unit once, on its top tick; the left margin is as wide as its widest label.
  const ticks = y.ticks(4);
  const topTick = ticks.length - 1;
  const unitW = ruler(unitAfter(UNIT), TICK_FONT);
  const ml = 10 + Math.max(...ticks.map((t, i) => ruler(int(t), TICK_FONT) + (i === topTick ? unitW : 0)));
  const mr = 12;
  const pw = Math.max(0, W - ml - mr);
  const x = (h: number) => ml + (h / 24) * pw;
  const path = (vals: Array<number | null>) =>
    vals
      .map((val, i) =>
        val === null ? null : `${i === 0 || vals[i - 1] === null ? "M" : "L"}${x(i + 1)},${py(val)}`,
      )
      .filter(Boolean)
      .join("");
  const lastIdx = today.reduce((acc: number, val, i) => (val === null ? acc : i), -1);

  /** The wash under the day's own line, from its first hour to its last. */
  const firstIdx = today.findIndex((val) => val !== null);
  const area =
    lastIdx > firstIdx && firstIdx >= 0
      ? `${path(today)}L${x(lastIdx + 1)},${H - mb}L${x(firstIdx + 1)},${H - mb}Z`
      : null;

  const show = (i: number) => setHot(Math.max(0, Math.min(rows.length - 1, i)));
  /** Where the keyboard starts: the newest hour of the day itself, or the last hour of a usual day. */
  const newest = rows.reduce((acc, r, i) => (r.today === null ? acc : i), rows.length - 1);
  const onKey = (e: KeyboardEvent) => {
    // A key shows that the keyboard is in use, also after a click gave the focus.
    setKeys(true);
    if (!rows.length) return;
    if (e.key === "ArrowLeft") show(hot === null ? newest : hot - 1);
    else if (e.key === "ArrowRight") show(hot === null ? newest : hot + 1);
    else if (e.key === "Home") show(0);
    else if (e.key === "End") show(rows.length - 1);
    else if (e.key === "Escape") setHot(null);
    else return;
    e.preventDefault();
  };
  const onMove = (clientX: number, el: Element) => {
    if (!rows.length) return;
    const at = ((clientX - el.getBoundingClientRect().left - ml) / pw) * 24;
    let best = 0;
    rows.forEach((r, i) => {
      if (Math.abs(r.h - at) < Math.abs((rows[best] as { h: number }).h - at)) best = i;
    });
    setHot(best);
  };
  // The hour being read; none when a refresh left fewer hours than the one that was read.
  const read = hot === null ? undefined : rows[hot];
  // The readout sits beside the hour it reads, on the side with more room, and never over it.
  const tipW = Math.min(188, Math.floor(W / 2) - 14);
  const tipLeft = (at: number) => (at > W / 2 ? Math.max(0, at - 12 - tipW) : Math.min(at + 12, W - tipW));
  const lines: Array<{ name: string; n: number | null; mark: "today" | "usual" }> = read
    ? [
        { name: "This day", n: read.today, mark: "today" },
        { name: "Usual day", n: read.usual, mark: "usual" },
      ]
    : [];

  return (
    <Panel
      title={v.live ? "Today against a usual day" : "This day against a usual day"}
      aside={
        rows.length > 0 && (
          <ChartTable
            title="Steps by hour"
            head={usual ? ["By", "This day", "Usual day"] : ["By", "This day"]}
            rows={rows.map((r) => ({
              key: String(r.h),
              cells: [
                byHour(r.h),
                r.today === null ? "" : int(r.today),
                r.usual === null ? "" : int(r.usual),
              ],
            }))}
          />
        )
      }
    >
      <div ref={ref} className={tc.plotWrap}>
        <svg
          width={W}
          height={H}
          className={tc.svg}
          role="img"
          aria-label={`Steps through the day: ${int(today[lastIdx] ?? 0)} so far${usual ? `, against ${int(usual[lastIdx] ?? 0)} on a usual day by the same hour` : ""}.`}
          aria-describedby={`${id}-d`}
          tabIndex={0}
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
          <defs>
            <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--s1)" stopOpacity="0.3" />
              <stop offset="1" stopColor="var(--s1)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t, i) => (
            <g key={t}>
              <line x1={ml} x2={ml + pw} y1={py(t)} y2={py(t)} stroke="var(--rule-soft)" />
              <text
                x={ml - 8 - (i === topTick ? unitW : 0)}
                y={py(t) + 4}
                textAnchor="end"
                className={tc.tick}
              >
                {int(t)}
              </text>
              {i === topTick && (
                <text x={ml - 8} y={py(t) + 4} textAnchor="end" className={tc.axisUnit}>
                  {UNIT}
                </text>
              )}
            </g>
          ))}
          {(pw >= ROOM_FOR_FIVE_PX ? [0, 6, 12, 18, 24] : [0, 12, 24]).map((h) => (
            <text
              key={h}
              x={x(h)}
              y={H - 6}
              textAnchor={h === 0 ? "start" : h === 24 ? "end" : "middle"}
              className={tc.tick}
            >
              {byHour(h % 24)}
            </text>
          ))}
          {keys && (
            <text x={ml + pw} y={mt - 8} textAnchor="end" className={tc.keys}>
              {keysHint("an hour")}
            </text>
          )}
          <line x1={ml} x2={ml + pw} y1={py(v.steps.goal)} y2={py(v.steps.goal)} stroke="var(--ink-3)" />
          {/* At the left, where the day has not come so far yet: at the right the line crosses it. */}
          <text x={ml + 4} y={py(v.steps.goal) - 5} className={tc.tick}>
            Goal {int(v.steps.goal)}
          </text>
          {usual && (
            <path d={path(usual)} fill="none" stroke="var(--s-mute)" strokeWidth={2} strokeDasharray="6 4" />
          )}
          {area && <path d={area} fill={`url(#${id}-fill)`} />}
          <path
            d={path(today)}
            fill="none"
            stroke="var(--s1)"
            strokeWidth={3.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {lastIdx >= 0 && (
            <circle
              cx={x(lastIdx + 1)}
              cy={py(today[lastIdx] ?? 0)}
              r={6}
              fill="var(--s1)"
              stroke="var(--panel)"
              strokeWidth={2}
            />
          )}
          {read && (
            <line x1={x(read.h)} x2={x(read.h)} y1={mt} y2={H - mb} stroke="var(--ink-2)" strokeWidth={1} />
          )}
        </svg>
        {read && (
          <div
            className={tc.tip}
            role="status"
            style={{ left: tipLeft(x(read.h)), ["--tip-w" as string]: `${tipW}px` }}
          >
            <div className={tc.tipDate}>By {byHour(read.h)}</div>
            {lines.map(
              (l) =>
                l.n !== null && (
                  <div key={l.name} className={tc.tipRow}>
                    <i className={g.mark} data-mark={l.mark} />
                    <b>
                      {int(l.n)} {UNIT}
                    </b>
                    <span>{l.name}</span>
                  </div>
                ),
            )}
          </div>
        )}
      </div>
      <p id={`${id}-d`} className="visually-hidden">
        Use the left and right arrow keys to read the steps by hour. The Steps by hour button of this card
        shows the same numbers as a table.
      </p>
      <ul className={s.key}>
        <li>
          <i className={g.mark} data-mark="today" /> This day
        </li>
        <li>
          <i className={g.mark} data-mark="usual" />{" "}
          {usual
            ? "Usual day of the same kind (median, 28 days)"
            : "A usual day appears after 4 comparable days"}
        </li>
      </ul>
    </Panel>
  );
}

/** The hours of the last 14 days: the darker, the more steps. Hours asleep are hollow. */
function HourGrid({ v }: { v: MoveView }) {
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return (
    <>
      <table className={g.hours}>
        <caption className="visually-hidden">Steps in each hour of the last 14 days</caption>
        <thead>
          <tr>
            <td />
            {hours.map((h) => (
              <th key={h} scope="col">
                <span className={h % 6 ? "visually-hidden" : undefined}>{String(h).padStart(2, "0")}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {v.grid.map((row) => (
            <tr key={row.date}>
              <th scope="row">
                {weekdayLetter(row.date)} <b>{dayOfMonth(row.date)}</b>
              </th>
              {hours.map((h) => {
                const n = row.hours[h] ?? 0;
                const asleep = Boolean(row.asleep[h]) && n < 50;
                return (
                  <td
                    key={h}
                    data-asleep={asleep || undefined}
                    style={{ ["--v" as string]: Math.min(1, Math.sqrt(n / v.gridMax)) }}
                    title={`${String(h).padStart(2, "0")}:00, ${asleep ? "asleep" : count(n, "step")}`}
                  >
                    <span className="visually-hidden">{asleep ? "asleep" : count(n, "step")}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className={s.key}>
        <li>
          <i className={g.ramp} /> Fewer to more steps
        </li>
        <li>
          <i className={g.asleep} /> Asleep
        </li>
      </ul>
    </>
  );
}

/** The steps of the day on their way to the goal, with where a usual day would be by now. */
function StepsGauge({ v }: { v: MoveView }) {
  const st = v.steps;
  const n = st.today;
  const usual = st.usualByNow;
  return (
    <Panel hero title={v.live ? "Steps today" : "Steps"} aside={<Method id="steps" />}>
      <Arc
        lo={0}
        hi={Math.max(st.goal, n ?? 0)}
        value={n}
        marks={[
          ...(usual === null ? [] : [{ at: usual, text: "Usual" }]),
          ...(n !== null && n > st.goal ? [{ at: st.goal, text: "Goal" }] : []),
        ]}
        label={
          n === null
            ? "No steps counted"
            : `${int(n)} steps of a goal of ${int(st.goal)}${usual === null ? "" : `. A usual day has ${int(usual)}${v.live ? " by now" : ""}`}`
        }
      >
        <b className={s.big}>{n === null ? "-" : int(n)}</b>
        <span className={s.state} data-tone={toneAttr(st.state.tone)}>
          {st.state.text}
        </span>
        <span className={s.quiet}>of {int(st.goal)}</span>
      </Arc>
    </Panel>
  );
}

export function MovePage() {
  const q = useView<MoveView>("move");
  const [days, setDays] = useState(30);
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  const st = v.steps;
  const gap = st.today !== null && st.usualByNow !== null ? st.today - st.usualByNow : null;
  const lead =
    st.today === null
      ? v.live
        ? "No steps counted yet today."
        : "No steps were counted on this day."
      : `${int(st.today)} steps${v.live ? " so far" : ""}${
          gap === null
            ? ""
            : `, ${int(Math.abs(gap))} ${gap >= 0 ? "more" : "fewer"} than a usual day${v.live ? ` by ${String(st.byHour).padStart(2, "0")}:00` : ""}`
        }. ${st.state.text}.`;
  return (
    <Page title="Move" lead={lead} controls={<Range value={days} onChange={setDays} />}>
      <div className={s.lead}>
        <StepsGauge v={v} />
        <DayShape v={v} />
      </div>
      <Facts
        items={[
          {
            label: "A usual day",
            value: st.median28 === null ? null : int(st.median28),
            pending: st.usualWait,
            sub: "Median of 28 days",
          },
          {
            label: "Still while awake",
            value: v.still.hours === null ? null : hm(v.still.hours * 60),
            pending: v.still.wait ?? undefined,
            info: <Method small id="still" label="How still time is counted" />,
            sub:
              v.still.longest === null
                ? undefined
                : `Longest stretch ${hm(v.still.longest)}. ${count(v.still.bouts30 ?? 0, "stretch", "stretches")} of 30 min or more`,
          },
          {
            label: v.live ? "Brisk minutes today" : "Brisk minutes",
            value: v.cadence.brisk,
            pending: "Needs minute-level steps",
            info: <Method small id="cadence" label="How brisk minutes are counted" />,
            sub:
              v.cadence.peak30 === null
                ? "At 100 steps a minute or more"
                : `Best 30 min: ${Math.round(v.cadence.peak30)} steps a minute`,
          },
          {
            label: "Activity minutes this week",
            value: Math.round(v.week.activityMin),
            info: <Method small id="mvpa" label="How activity minutes are counted" />,
            // The tracker's own count is drawn on the chart of activity minutes, day by day.
            sub:
              v.comparableDays >= v.compareMinDays
                ? "Guideline 150-300"
                : `Guideline 150-300. ${v.trackerName} has counted ${v.comparableDays} ${v.comparableDays === 1 ? "day" : "days"}; the comparison starts at ${v.compareMinDays}`,
            tone: v.week.tone,
          },
        ]}
      />
      <Panel title="When you move" note="14 days, hour by hour">
        <HourGrid v={v} />
      </Panel>
      <Grid cols={v.charts.length % 2 ? 3 : 2}>
        {v.charts.map((c) => (
          <TrendChart key={c.id} chart={c} days={days} end={v.date} height={190} />
        ))}
      </Grid>
    </Page>
  );
}
