import type { SessionRow, TrainingView, WeekRow } from "@dincharya/engine";
import { type ReactNode, useState } from "react";
import { useView } from "../api.ts";
import { Method } from "../components/Method.tsx";
import { Facts, Failed, Grid, Loading, Page, Panel, Range } from "../components/Page.tsx";
import { TableButton } from "../components/SheetButton.tsx";
import { TrendChart } from "../components/TrendChart.tsx";
import { useWidth } from "../components/useWidth.ts";
import { dayMonth, fixed, hm, shortDate } from "../format.ts";
import { useWide } from "../useWide.ts";
import d from "./detail.module.css";
import { Fold, Versus } from "./detail.tsx";
import s from "./section.module.css";
import { CLASS, WeekStrip } from "./WeekStrip.tsx";

/** `none` is what to say when no minute reached zone 1: a session was all below it, a week simply had no cardio. */
function ZoneBar({ zones, none }: { zones: number[] | null; none: string }) {
  // No array: no heart-rate samples. All zeroes: measured, and none of it in a zone.
  if (!zones) return <span className={s.quiet}>HR unavailable</span>;
  const total = zones.reduce((a, b) => a + b, 0);
  if (!total) return <span className={s.quiet}>{none}</span>;
  return (
    <span
      className={s.zoneBar}
      role="img"
      aria-label={zones.map((z, i) => `zone ${i + 1}: ${Math.round(z)} min`).join(", ")}
    >
      {zones.map((z, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: five fixed zones
        z > 0 ? <i key={i} style={{ flexGrow: z, background: `var(--z${i + 1})` }} /> : null,
      )}
    </span>
  );
}

/** How many sessions the list shows before "Show all": on the phone, and on the website. */
const PHONE_SESSIONS = 5;
const WEBSITE_SESSIONS = 10;

/** Under this many pixels between two week labels, fewer weeks are labelled. */
const LABEL_GAP_PX = 58;

/** Weeks as columns of capsules, the newest at the right, against a line. The table holds the same numbers. */
function Columns({
  weeks,
  height,
  parts,
  line,
  rings,
  legend,
  label,
}: {
  weeks: string[];
  height: number;
  /** For each week its parts from the bottom up, with their colours. */
  parts: Array<Array<{ v: number; color: string }>>;
  line: { at: number; text: string } | null;
  /** The tracker's own number for a week. */
  rings?: Array<number | null>;
  legend: ReactNode;
  label: string;
}) {
  const [ref, W] = useWidth<HTMLDivElement>(326, 240);
  const m = { l: 34, r: 6, t: 14, b: 24 };
  const n = weeks.length;
  const sums = parts.map((p) => p.reduce((a, x) => a + x.v, 0));
  const top = Math.max(1, line?.at ?? 0, ...sums, ...(rings ?? []).map((r) => r ?? 0)) * 1.04;
  const pw = W - m.l - m.r;
  const ph = height - m.t - m.b;
  const band = pw / Math.max(1, n);
  const bar = Math.min(28, band * 0.62);
  const y = (v: number) => m.t + ph - (v / top) * ph;
  const cx = (i: number) => m.l + (i + 0.5) * band;
  const step = top > 100 ? Math.ceil(top / 4 / 50) * 50 : top > 6 ? 2 : 1;
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  const every = Math.max(1, Math.ceil(LABEL_GAP_PX / band));
  return (
    <figure className={d.weeks}>
      {legend}
      <div ref={ref} className={d.weeksPlot}>
        <svg width={W} height={height} role="img" aria-label={label}>
          <rect
            x={cx(n - 1) - band / 2}
            y={m.t - 6}
            width={band}
            height={ph + 10}
            rx={12}
            fill="var(--column)"
          />
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.l} x2={m.l + pw} y1={y(t)} y2={y(t)} stroke="var(--rule-soft)" />
              <text x={m.l - 8} y={y(t) + 4} textAnchor="end" className={d.tick}>
                {t}
              </text>
            </g>
          ))}
          {weeks.map((w, i) => {
            const id = `week-${w}-${parts[i]?.length}-${height}`;
            let from = 0;
            return (
              <g key={w}>
                {(sums[i] ?? 0) > 0 && (
                  <>
                    <clipPath id={id}>
                      <rect
                        x={cx(i) - bar / 2}
                        y={y(sums[i] ?? 0)}
                        width={bar}
                        height={y(0) - y(sums[i] ?? 0)}
                        rx={Math.min(bar / 2, (y(0) - y(sums[i] ?? 0)) / 2)}
                      />
                    </clipPath>
                    <g clipPath={`url(#${id})`}>
                      {parts[i]?.map((p) => {
                        const y1 = y(from + p.v);
                        const h = y(from) - y1;
                        from += p.v;
                        return (
                          <rect
                            key={p.color}
                            x={cx(i) - bar / 2}
                            y={y1}
                            width={bar}
                            height={h}
                            fill={p.color}
                          />
                        );
                      })}
                    </g>
                  </>
                )}
                {typeof rings?.[i] === "number" && (
                  <circle cx={cx(i)} cy={y(rings[i] as number)} r={5} className={d.ring} />
                )}
                {(n - 1 - i) % every === 0 && (
                  <text
                    x={i === n - 1 ? m.l + pw : cx(i)}
                    y={height - 5}
                    textAnchor={i === n - 1 ? "end" : "middle"}
                    className={d.tick}
                  >
                    {dayMonth(w)}
                  </text>
                )}
              </g>
            );
          })}
          {line && (
            <line
              x1={m.l}
              x2={m.l + pw}
              y1={y(line.at)}
              y2={y(line.at)}
              stroke="var(--ink-2)"
              strokeDasharray="5 4"
              strokeWidth={1.5}
            />
          )}
        </svg>
      </div>
    </figure>
  );
}

/** Gym sessions and runs done in each week, against the plan's number for a week. */
function WeekBars({ weeks, planned, height }: { weeks: WeekRow[]; planned: number; height: number }) {
  const now = weeks.at(-1);
  return (
    <Columns
      weeks={weeks.map((w) => w.week)}
      height={height}
      parts={weeks.map((w) => [
        { v: w.gymDone, color: "var(--s1)" },
        { v: w.runDone, color: "var(--s2)" },
      ])}
      line={planned > 0 ? { at: planned, text: "Your plan" } : null}
      label={`Gym sessions and runs done in each of the last ${weeks.length} weeks${
        planned > 0
          ? `, against a plan of ${planned} a week. This week: ${(now?.gymDone ?? 0) + (now?.runDone ?? 0)} of ${planned}`
          : ""
      }. The table holds the same numbers.`}
      legend={
        <ul className={s.key}>
          <li>
            <i style={{ background: "var(--s1)" }} /> Gym
          </li>
          <li>
            <i style={{ background: "var(--s2)" }} /> Run
          </li>
          {planned > 0 && (
            <li>
              <i data-kind="ref" /> Your plan, {planned} a week
            </li>
          )}
        </ul>
      }
    />
  );
}

/** Activity minutes of each week against the guideline, with the tracker's own count as a ring. */
function MinuteBars({ v, height }: { v: TrainingView; height: number }) {
  // The tracker's count stands beside Dincharya's only for a week that both counted in full.
  const rings = v.weeks.map((w) =>
    v.comparableDays >= v.compareMin.days && w.shared && w.shared.days === 7 ? w.shared.tracker : null,
  );
  return (
    <Columns
      weeks={v.weeks.map((w) => w.week)}
      height={height}
      parts={v.weeks.map((w) => [{ v: Math.round(w.activityMin), color: "var(--s3)" }])}
      line={{ at: 150, text: "Guideline" }}
      rings={rings}
      label={`Activity minutes in each of the last ${v.weeks.length} weeks, against the guideline of 150. This week: ${Math.round(v.weeks.at(-1)?.activityMin ?? 0)}. The table holds the same numbers.`}
      legend={
        <ul className={s.key}>
          <li>
            <i style={{ background: "var(--s3)" }} /> Dincharya
          </li>
          {rings.some((r) => r !== null) && (
            <li>
              <i data-kind="ring" /> {v.trackerName}
            </li>
          )}
          <li>
            <i data-kind="ref" /> Guideline, 150 or more
          </li>
        </ul>
      }
    />
  );
}

/** The weeks as a table. With the comparison against the tracker it has two more columns. */
function WeekTable({ v, compare }: { v: TrainingView; compare: boolean }) {
  return (
    <div className={s.scrollX}>
      <table className={s.table}>
        <thead>
          <tr>
            <th scope="col">Week of</th>
            <th scope="col">Gym</th>
            <th scope="col">Runs</th>
            <th scope="col">Cardio load</th>
            <th scope="col">Activity min</th>
            {compare && (
              <>
                <th scope="col">Days counted by both</th>
                <th scope="col">Dincharya and {v.trackerName} on those days</th>
              </>
            )}
            <th scope="col">Zones 1 to 5</th>
          </tr>
        </thead>
        <tbody>
          {[...v.weeks].reverse().map((w) => (
            <tr key={w.week}>
              <th scope="row">{dayMonth(w.week)}</th>
              {/* The count is the plan's, as in the chart: sessions of 10 minutes or more. */}
              <td>{w.strengthMin ? `${w.gymDone} (${hm(w.strengthMin)})` : w.gymDone}</td>
              <td>{w.runKm ? `${w.runDone} (${fixed(w.runKm, 1)} km)` : w.runDone}</td>
              <td>{Math.round(w.cardioLoad)}</td>
              <td>{Math.round(w.activityMin)}</td>
              {compare && (
                <>
                  <td>{w.shared ? w.shared.days : ""}</td>
                  {/* The two sums of those days, drawn: Dincharya's dot and the tracker's ring. */}
                  <td>
                    {w.shared && (
                      <Versus
                        portal={Math.round(w.shared.portal)}
                        gap={Math.round(w.shared.tracker) - Math.round(w.shared.portal)}
                        span={v.sharedSpan}
                        unit="min"
                        by={v.trackerName}
                      />
                    )}
                  </td>
                </>
              )}
              <td className={s.zoneCell}>
                <ZoneBar zones={w.zones} none={w.cardioLoad > 0 ? "below zone 1" : "no cardio"} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** On the website each number has its own column, the same from session to session. */
const SLOTS = ["Time", "Distance", "Mean heart rate", "Vigorous", "Load"];

/** One session: what it was, its numbers, and its minutes in each zone. */
function SessionItem({ x, v }: { x: SessionRow; v: TrainingView }) {
  const { name, icon: Icon } = CLASS[x.cls];
  const versus = (own: number, gap: number, span: number, unit: string) => (
    <Versus portal={Math.round(own)} gap={gap} span={span} unit={unit} by={x.source} />
  );
  const stats: Array<[string, ReactNode]> = [["Time", hm(x.minutes)]];
  if (x.distanceKm !== null) stats.push(["Distance", `${fixed(x.distanceKm, 1)} km`]);
  if (x.meanHr !== null)
    stats.push([
      "Mean heart rate",
      x.hrGap === null ? (
        <>
          {Math.round(x.meanHr)} <small>bpm</small>
        </>
      ) : (
        versus(x.meanHr, x.hrGap, v.compare.hr.span, "bpm")
      ),
    ]);
  if (x.vigorousMin !== null && (x.vigorousMin >= 1 || x.vigorousGap !== null))
    stats.push([
      "Vigorous",
      x.vigorousGap === null
        ? `${Math.round(x.vigorousMin)} min`
        : versus(x.vigorousMin, x.vigorousGap, v.compare.vigorous.span, "min"),
    ]);
  if (x.load !== null) stats.push(["Load", Math.round(x.load)]);
  return (
    <li className={s.session} data-cls={x.cls}>
      <span className={s.icon} aria-hidden="true">
        <Icon size={20} strokeWidth={2} />
      </span>
      <div className={s.what}>
        <b>{name}</b>
        <small>
          {shortDate(x.date)}, {x.source}
        </small>
      </div>
      <dl>
        {stats.map(([label, value]) => (
          <div key={label} style={{ ["--at" as string]: SLOTS.indexOf(label) + 1 }}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <ZoneBar zones={x.zones} none="below zone 1" />
    </li>
  );
}

/** How the cardio minutes of 28 days split into easy, moderate and hard. */
function Intensity({ d }: { d: TrainingView["distribution"] }) {
  const parts = d
    ? ([
        ["Easy", d.easy, "var(--z2)"],
        ["Moderate", d.moderate, "var(--z3)"],
        ["Hard", d.hard, "var(--z5)"],
      ] as const)
    : [];
  return (
    <Panel title="How hard you train" note="28 days" aside={<Method id="intensity" />}>
      {d ? (
        <>
          <p className={s.lede}>
            <b className={s.big}>
              {Math.round(d.easy * 100)}
              <small>%</small>
            </b>
            <span className={s.state}>
              of your cardio is easy
              <small>No split is clearly best</small>
            </span>
          </p>
          <div
            className={s.split}
            role="img"
            aria-label={parts.map(([k, x]) => `${k} ${Math.round(x * 100)}%`).join(", ")}
          >
            {parts.map(([k, x, c]) => (
              <i key={k} style={{ flexGrow: x, background: c }} />
            ))}
          </div>
          <ul className={s.key}>
            {parts.map(([k, x, c]) => (
              <li key={k}>
                <i style={{ background: c }} /> {k} {Math.round(x * 100)}%
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className={s.prose}>Needs 30 minutes of cardio in the last 28 days.</p>
      )}
    </Panel>
  );
}

export function TrainingPage() {
  const q = useView<TrainingView>("training");
  const [days, setDays] = useState(90);
  const wide = useWide();
  const [all, setAll] = useState(false);
  const [walks, setWalks] = useState(false);
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  const { plan } = v;
  // Runs, strength sessions and the walks that reached a zone are listed; the walks that stayed
  // below zone 1 wait behind one control. Each surface starts with the newest few.
  const folded = v.sessions.filter((x) => x.belowZones).length;
  const pool = walks ? v.sessions : v.sessions.filter((x) => !x.belowZones);
  const first = wide ? WEBSITE_SESSIONS : PHONE_SESSIONS;
  const capped = !all && pool.length > first;
  const sessions = capped ? pool.slice(0, first) : pool;
  // The tracker's number is drawn only where it really differs.
  const gaps = sessions.some((x) => x.hrGap !== null || x.vigorousGap !== null);
  const fullWeeks = v.weeks.some((w) => w.shared?.days === 7);
  const showWeeks = v.comparableDays >= v.compareMin.days;
  const planned = plan.planned.gym + plan.planned.run;
  const done = plan.done.gym + plan.done.run;
  return (
    <Page title="Training" lead={v.lead} controls={<Range value={days} onChange={setDays} />}>
      <Panel
        hero
        title={`Week of ${dayMonth(plan.week)}`}
        note={planned > 0 ? `${done} of ${planned} done` : undefined}
      >
        <WeekStrip plan={plan} today={v.date} />
      </Panel>
      <Intensity d={v.distribution} />
      <Facts
        items={[
          {
            // Neither load number has a target: the line under each says how to read it.
            label: "Fitness, 42-day load",
            value: v.load ? fixed(v.load.fitness, 0) : null,
            pending: "Needs a cardio session",
            sub: v.load?.fitnessText,
          },
          {
            label: "Fatigue, 7-day load",
            value: v.load ? fixed(v.load.fatigue, 0) : null,
            pending: "Needs a cardio session",
            sub: v.load?.fatigueText,
          },
          {
            label: "Easy running stays under",
            value: v.zones ? `${v.zones.floors[2]} bpm` : null,
            pending: "Needs a resting heart rate",
            sub: v.zones ? `Zone 2 starts at ${v.zones.floors[1]} bpm` : undefined,
          },
        ]}
      />
      <Panel
        title="Sessions"
        note="60 days"
        aside={<Method id="hrZones" label="How the tracker is compared" />}
      >
        {v.sessions.length === 0 ? (
          <p className={s.prose}>No workouts in the last 60 days.</p>
        ) : (
          <>
            {sessions.length === 0 ? (
              <p className={s.prose}>No run or strength session in the last 60 days.</p>
            ) : (
              <ol className={s.sessions}>
                {sessions.map((x) => (
                  <SessionItem key={x.id} x={x} v={v} />
                ))}
              </ol>
            )}
            <ul className={s.key}>
              <li>
                <span className={s.zoneKey} aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((z) => (
                    <i key={z} style={{ background: `var(--z${z})` }} />
                  ))}
                </span>
                Minutes in zones 1 to 5
              </li>
              {gaps && (
                <li>
                  <i data-kind="ring" /> The tracker's own number, where the two differ
                </li>
              )}
            </ul>
            {v.compare.line && <p className={s.quiet}>{v.compare.line}</p>}
            {capped ? (
              <Fold onClick={() => setAll(true)}>Show all {pool.length} sessions</Fold>
            ) : (
              folded > 0 && (
                <Fold open={walks} onClick={() => setWalks(!walks)}>
                  {walks ? "Hide" : "Show"} {folded} {folded === 1 ? "walk" : "walks"} below zone 1
                </Fold>
              )
            )}
          </>
        )}
      </Panel>
      <Grid>
        <Panel
          title="Sessions a week"
          aside={
            <>
              {v.planMet && (
                <Method id="trainingLoad" label="How a week is counted">
                  <p>{v.planMet.note}</p>
                </Method>
              )}
              <TableButton title="Week by week">
                <WeekTable v={v} compare={showWeeks} />
              </TableButton>
            </>
          }
        >
          <WeekBars weeks={v.weeks} planned={planned} height={190} />
          {v.planMet && <p className={s.quiet}>{v.planMet.line}</p>}
        </Panel>
        <Panel
          title="Activity minutes a week"
          aside={<Method id="mvpa" label="How activity minutes are counted" />}
        >
          <MinuteBars v={v} height={190} />
          <p className={s.quiet}>
            {showWeeks
              ? `${fullWeeks ? `The ring is ${v.trackerName}'s own count, for weeks in which both counted every day. ` : ""}Dincharya also counts brisk walking by its step rate, so its count is higher than the tracker's.`
              : `${v.trackerName} has counted zone minutes on ${v.comparableDays} ${v.comparableDays === 1 ? "day" : "days"}. The comparison with Dincharya starts at ${v.compareMin.days}.`}
          </p>
        </Panel>
        {v.charts.map((c) =>
          c.id === "efficiency" ? (
            <TrendChart key={c.id} chart={c} days={180} end={v.date} fixedWindow="6 months" />
          ) : (
            <TrendChart key={c.id} chart={c} days={days} end={v.date} />
          ),
        )}
      </Grid>
    </Page>
  );
}
