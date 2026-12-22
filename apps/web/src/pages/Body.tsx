import type { BodyView } from "@dincharya/engine";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useView } from "../api.ts";
import { Method } from "../components/Method.tsx";
import { Facts, Failed, Loading, Page, Panel, Range, toneAttr } from "../components/Page.tsx";
import { ChartTable, TrendChart } from "../components/TrendChart.tsx";
import { dayMonth, fixed, int, signed } from "../format.ts";
import { useWide } from "../useWide.ts";
import b from "./Body.module.css";
import s from "./section.module.css";

const longDay = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const SITE: Record<string, string> = { stomach: "at the navel", waist: "at the narrowest point" };

/** What changed since the scan before, and whether the scanner can tell it from noise. */
function Delta({ x, unit }: { x: { delta: number; real: boolean } | null; unit: string }) {
  if (!x) return null;
  return (
    // Ink, not orange: a change that is real can be the one the person wanted.
    <small data-real={x.real || undefined}>
      {signed(x.delta, 1)} {unit}
      {x.real ? ", a real change" : ""}
    </small>
  );
}

/** The goal dates of the full rate: "About 14 Mar 2027, between 1 Mar 2027 and 2 Apr 2027". */
function goalDates(pr: BodyView["weight"]["projection"]): string | undefined {
  // A rate that is no loss gives no date. The fast end of a loss always has one.
  if (!pr?.central || !pr.fast) return undefined;
  const about = `About ${longDay(pr.central)}`;
  // A slow end of the interval that is no loss gives no date: only the earliest one is known.
  return pr.slow
    ? `${about}, between ${longDay(pr.fast)} and ${longDay(pr.slow)}`
    : `${about}, ${longDay(pr.fast)} at the earliest`;
}

/** The weight today, and how far it has come from the first weigh-in shown to the goal. */
function Weight({ v, days }: { v: BodyView; days: number }) {
  const wide = useWide();
  const w = v.weight;
  const chart = v.charts.find((c) => c.id === "weight");
  const trend = chart?.series.find((x) => x.kind === "line")?.data ?? [];
  const first = trend[0];
  const goal = w.goal;
  // The way is drawn for a goal below the start: the liquid runs from the start to today.
  const far = first && goal && w.trend !== null ? first[1] - goal.high : 0;
  const come =
    first && w.trend !== null && far > 0 ? Math.min(1, Math.max(0, (first[1] - w.trend) / far)) : null;
  const early = w.provisional;
  return (
    <Panel hero title="Weight" note="trend" aside={<Method id="weightTrend" />}>
      <div>
        <p className={s.big}>
          {w.trend === null ? "-" : fixed(w.trend, 1)} {w.trend !== null && <small>kg</small>}
        </p>
        <p className={s.quiet}>
          {w.latest !== null && w.latestDate
            ? `Last weigh-in ${fixed(w.latest, 1)} kg, ${dayMonth(w.latestDate)}`
            : "No weigh-ins yet"}
        </p>
      </div>
      {come !== null && first && goal && (
        <div className={b.way}>
          <div
            className={b.tube}
            role="img"
            aria-label={`${Math.round(come * 100)}% of the way from ${fixed(first[1], 1)} kg to ${goal.text}`}
          >
            <i style={{ width: `${Math.max(7, come * 100)}%` }} />
          </div>
          <p>
            <span>
              {fixed(first[1], 1)} kg <small>{dayMonth(first[0])}</small>
            </span>
            <span>
              {goal.text} <small>goal</small>
            </span>
          </p>
        </div>
      )}
      <dl className={s.chips}>
        {(w.full || early) && (
          <div>
            <dt>
              Rate <Method small id="lossRate" label="How the target rate is chosen" />
            </dt>
            <dd data-tone={w.full && w.verdict ? toneAttr(w.verdict.tone) : undefined}>
              {w.full ? w.full.value : early?.value}
            </dd>
            <small>{w.full ? w.verdict?.text : "Provisional"}</small>
          </div>
        )}
        {goal?.way && (
          <div>
            <dt>Goal</dt>
            <dd data-tone={toneAttr(goal.way.tone)}>{goal.way.text}</dd>
            <small>{goalDates(w.projection)}</small>
          </div>
        )}
      </dl>
      {w.paceNote && <p className={s.quiet}>{w.paceNote}</p>}
      {chart && (
        // An axis fitted to the weigh-ins and the goal's near edge, and a trend line that breaks
        // where the trend itself starts again.
        <TrendChart
          chart={chart}
          title="Weigh-ins and trend"
          days={days}
          end={v.date}
          fit={w.chart.minSpanKg}
          gapDays={w.chart.gapDays}
          height={wide ? 340 : 220}
          bare
        />
      )}
    </Panel>
  );
}

/** What the body is made of by the latest scan, and what changed since the one before. */
function MakeUp({ v }: { v: BodyView }) {
  const x = v.scans[0];
  if (!x || x.fatKg === null || x.leanKg === null)
    return (
      <Panel title="Composition" aside={<Method id="bodyComp" />}>
        <p className={s.prose}>
          No scan yet.{" "}
          <Link to="/record" hash="scans">
            Import an InBody export
          </Link>{" "}
          to see fat, muscle and the rest.
        </p>
      </Panel>
    );
  const c = v.scanChange;
  const rest = x.muscleKg === null ? null : x.leanKg - x.muscleKg;
  const parts: Array<[string, number, string, ReactNode]> = [
    ["Fat", x.fatKg, "var(--fat)", <Delta key="f" x={c?.fatKg ?? null} unit="kg" />],
    ...(rest === null
      ? ([["Lean", x.leanKg, "var(--s1)", <Delta key="l" x={c?.leanKg ?? null} unit="kg" />]] as never)
      : ([
          ["Muscle", x.muscleKg as number, "var(--s1)", null],
          ["Water, bone and organs", rest, "var(--z1)", null],
        ] as never)),
  ];
  return (
    <Panel
      title="Composition"
      note={`scan, ${dayMonth(x.date)}`}
      aside={
        <>
          <Method id="bodyComp" />
          <ChartTable
            title="Your scans"
            head={["Date", "Weight", "Body fat", "Fat", "Lean", "Muscle"]}
            rows={v.scans.map((r) => ({
              key: r.id,
              cells: [
                longDay(r.date),
                `${fixed(r.weightKg, 1)} kg`,
                r.fatPct === null ? "" : `${fixed(r.fatPct, 1)}%`,
                r.fatKg === null ? "" : `${fixed(r.fatKg, 1)} kg`,
                r.leanKg === null ? "" : `${fixed(r.leanKg, 1)} kg`,
                r.muscleKg === null ? "" : `${fixed(r.muscleKg, 1)} kg`,
              ],
            }))}
          />
        </>
      }
    >
      <div
        className={b.make}
        role="img"
        aria-label={parts.map(([k, kg]) => `${k} ${fixed(kg, 1)} kg`).join(", ")}
      >
        {parts.map(([k, kg, color]) => (
          <i key={k} style={{ flexGrow: kg, background: color }} />
        ))}
      </div>
      <dl className={b.parts}>
        {parts.map(([k, kg, color, delta]) => (
          <div key={k}>
            <dt>
              <i style={{ background: color }} /> {k}
            </dt>
            <dd>
              {fixed(kg, 1)} kg {delta}
            </dd>
          </div>
        ))}
        {x.fatPct !== null && (
          <div>
            <dt>Body fat</dt>
            <dd>
              {fixed(x.fatPct, 1)}% <Delta x={c?.fatPct ?? null} unit="points" />
            </dd>
          </div>
        )}
        {c?.leanKg && rest !== null && (
          <div>
            <dt>Lean mass</dt>
            <dd>
              {fixed(x.leanKg, 1)} kg <Delta x={c.leanKg} unit="kg" />
            </dd>
          </div>
        )}
      </dl>
      {c && (
        <p className={s.quiet}>
          Changes since the scan of {longDay(c.from.date)}.{" "}
          {c.fatPct?.real || c.fatKg?.real || c.leanKg?.real
            ? "What is not marked as real is within the scanner's own noise."
            : "All of them are within the scanner's own noise."}
        </p>
      )}
    </Panel>
  );
}

/** The person's plan as one line of time, with today on it. */
function Plan({ v }: { v: BodyView }) {
  const first = v.phases[0];
  const last = v.phases.at(-1);
  if (!first || !last) return null;
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
  const all = day(last.end) - day(first.start) + 1;
  const now = (day(v.date) - day(first.start)) / all;
  return (
    <Panel title="Your plan" note={`${dayMonth(first.start)} to ${longDay(last.end)}`}>
      <div className={b.plan} aria-hidden="true">
        {v.phases.map((p) => (
          <i key={p.start} data-state={p.state} style={{ flexGrow: day(p.end) - day(p.start) + 1 }} />
        ))}
        {now >= 0 && now <= 1 && <u style={{ left: `${now * 100}%` }} />}
      </div>
      <ol className={b.phases}>
        {v.phases.map((p) => (
          <li key={p.start} data-state={p.state}>
            <b>{p.label}</b>
            <span>
              {dayMonth(p.start)} to {dayMonth(p.end)}
              {p.state === "now" ? ". Now" : p.state === "done" ? ". Done" : ""}
              {p.kind === "maintenance" ? ". A break from the deficit" : ""}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

export function BodyPage() {
  const q = useView<BodyView>("body");
  const [days, setDays] = useState(90);
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  const w = v.weight;
  const others = v.waistOther;
  const ratios = others.map((o) => o.ratio).sort((x, y) => x - y);
  return (
    <Page
      title="Body"
      // The answer, from the view: the rate against the target or, while a rate is still to come,
      // the action. The count of weigh-ins stands here and nowhere else on the page.
      lead={w.lead}
      controls={<Range value={days} onChange={setDays} options={[30, 90, 180]} />}
    >
      <div className={s.lead}>
        <Weight v={v} days={days} />
        <div className={s.stack}>
          <MakeUp v={v} />
          <Facts
            items={[
              v.bmi
                ? {
                    label: "BMI",
                    value: fixed(v.bmi.value, 1),
                    info: <Method small id="bmi" />,
                    sub:
                      v.bmi.band === "healthy"
                        ? "Healthy"
                        : `${v.bmi.band.charAt(0).toUpperCase()}${v.bmi.band.slice(1)}; healthy is ${v.bmi.healthy[0]} to under ${v.bmi.healthy[1]}`,
                  }
                : null,
              {
                label: "Waist to height",
                value: v.waist
                  ? fixed(v.waist.ratio, 2)
                  : ratios.length
                    ? ratios.length > 1
                      ? `${fixed(ratios[0] ?? 0, 2)}-${fixed(ratios.at(-1) ?? 0, 2)}`
                      : fixed(ratios[0] ?? 0, 2)
                    : null,
                // Nothing measures the waist by itself: a body scan has no tape. The way to add one.
                pending: (
                  <Link to="/record" hash="measure" className={b.tapLink}>
                    Add a tape measurement
                  </Link>
                ),
                info: <Method small id="waist" />,
                sub: v.waist
                  ? `${fixed(v.waist.cm, 1)} cm midway between rib and hip, ${dayMonth(v.waist.date)}. Healthy is under 0.50`
                  : others.length
                    ? `${others.map((o) => `${fixed(o.cm, 1)} cm ${SITE[o.site]}`).join(", ")}. The 0.50 line needs a tape midway between rib and hip`
                    : "Waist in cm, midway between rib and hip",
                ...(v.waist ? { tone: v.waist.tone } : {}),
              },
              v.ffmi
                ? {
                    label: "Fat-free mass index",
                    value: fixed(v.ffmi.value, 1),
                    info: <Method small id="ffmi" />,
                    sub: `Median for ${v.ffmi.group} aged 18-34 is ${fixed(v.ffmi.median, 1)}`,
                  }
                : null,
              w.maintenance
                ? {
                    label: "Energy to hold weight",
                    value: int(w.maintenance.kcal),
                    info: <Method small id="energy" label="How the energy is estimated" />,
                    sub: `kcal a day, likely ${int(w.maintenance.lo)} to ${int(w.maintenance.hi)}`,
                  }
                : null,
            ]}
          />
          {v.charts
            .filter((c) => c.id !== "weight")
            .map((c) => (
              <TrendChart key={c.id} chart={c} days={365} end={v.date} fixedWindow="12 months" height={190} />
            ))}
        </div>
      </div>
      <Plan v={v} />
    </Page>
  );
}
