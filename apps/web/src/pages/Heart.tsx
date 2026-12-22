import type { HeartView } from "@dincharya/engine";
import { useState } from "react";
import { useView } from "../api.ts";
import { Arc } from "../components/Arc.tsx";
import { Method } from "../components/Method.tsx";
import { ObsChart } from "../components/ObsChart.tsx";
import { Facts, Failed, Grid, Loading, Page, Panel, Range, toneAttr } from "../components/Page.tsx";
import { TrendChart } from "../components/TrendChart.tsx";
import { dayMonth, fixed, shortDate } from "../format.ts";
import { Versus, VersusKey } from "./detail.tsx";
import s from "./section.module.css";

const MAX_SOURCE: Record<string, string> = {
  setting: "set by you",
  observed: "your highest confirmed workout peak",
  formula: "estimated from your age",
};

const ZONE = ["Very easy", "Easy", "Moderate", "Hard", "Maximum"];

/** A heart that beats at the rate of the number beside it. */
function Beat({ bpm }: { bpm: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={26}
      height={26}
      className={s.beat}
      style={{ animationDuration: `${60 / bpm}s` }}
      aria-hidden="true"
    >
      <path d="M12 21C5.5 16.2 2.5 12.7 2.5 8.9A5.2 5.2 0 0 1 12 6a5.2 5.2 0 0 1 9.5 2.9C21.5 12.7 18.5 16.2 12 21Z" />
    </svg>
  );
}

/** The night's sleeping heart rate on a gauge, against the person's own range. */
function LastNight({ v }: { v: HeartView }) {
  const { shr } = v.states;
  const row = v.chart.rows.find((r) => r.key === "shr");
  const band = row?.points.at(-1)?.band ?? null;
  const n = v.resting.tonight;
  const around = [n, band?.[0], band?.[1]].filter((x): x is number => typeof x === "number");
  const lo = Math.floor(Math.min(...around, 60) - 6);
  const hi = Math.ceil(Math.max(...around, 60) + 6);
  return (
    <Panel
      hero
      title="Sleeping heart rate"
      note={v.date && shortDate(v.date)}
      aside={<Method id="sleepingHr" />}
    >
      <Arc
        lo={lo}
        hi={hi}
        value={n}
        band={band}
        tone={toneAttr(shr.tone)}
        marks={band ? band.map((b) => ({ at: b, text: fixed(b, 0) })) : []}
        label={
          shr.value === null
            ? shr.text
            : `Sleeping heart rate ${shr.value}. ${shr.text}.${band ? ` Your range is ${fixed(band[0], 0)} to ${fixed(band[1], 0)} bpm.` : ""}`
        }
      >
        {n !== null && <Beat bpm={n} />}
        <b className={s.big} data-tone={toneAttr(shr.tone)}>
          {n === null ? "-" : fixed(n, 0)} {n !== null && <small>bpm</small>}
        </b>
        <span className={s.state} data-tone={toneAttr(shr.tone)}>
          {shr.text}
        </span>
      </Arc>
      <ul className={s.key}>
        <li>
          <i data-kind="target" /> Your range
          {band ? `, ${fixed(band[0], 0)} to ${fixed(band[1], 0)} bpm` : ""}
        </li>
      </ul>
    </Panel>
  );
}

/** Where the estimate sits against people of the same age and sex; the band is the estimate's own error. */
function Fitness({ v }: { v: HeartView }) {
  const f = v.fitness;
  const chart = v.charts[0];
  if (f.vo2 === null || !f.ref || !f.band)
    return (
      <Panel title="Cardio fitness" aside={<Method id="vo2max" />}>
        <p className={s.prose}>No estimate yet. Run outdoors for 10 minutes with phone GPS.</p>
      </Panel>
    );
  const marks = [
    { at: f.ref.p25, text: "25th" },
    { at: f.ref.median, text: "Median" },
    { at: f.ref.p75, text: "75th" },
    { at: f.ref.p90, text: "90th" },
  ];
  return (
    <Panel title="Cardio fitness" note="VO2 max estimate" aside={<Method id="vo2max" />}>
      <Arc
        lo={Math.min(f.ref.p25 - 8, f.band[0] - 2)}
        hi={Math.max(f.ref.p90 + 6, f.band[1] + 2)}
        value={f.vo2}
        band={f.band}
        marks={marks}
        label={`Estimate ${fixed(f.vo2, 1)}, likely between ${fixed(f.band[0], 0)} and ${fixed(f.band[1], 0)}. Median for ${f.among} ${fixed(f.ref.median, 1)}.`}
      >
        <b className={s.big}>{fixed(f.vo2, 0)}</b>
        {f.bucket && <span className={s.state}>{f.bucket} percentile</span>}
        <span className={s.quiet}>{f.among}</span>
      </Arc>
      <p className={s.quiet}>
        {/* The number above is a median; the chart's last point is the latest reading. */}
        {fixed(f.vo2, 1)} ml/kg/min, the median of the last 28 days.
        {f.latest !== null && f.asOf ? ` Latest reading ${fixed(f.latest, 1)} on ${dayMonth(f.asOf)}.` : ""}{" "}
        Read the band, not the decimal: the estimate can be 10 out either way
        {f.estimated ? ", and the tracker marks it low confidence" : ""}.
      </p>
      {chart && <TrendChart chart={chart} days={180} end={v.date} height={150} fixedWindow="6 months" bare />}
    </Panel>
  );
}

/** The five zones as steps, and where the tracker puts its three limits. */
function Zones({ v }: { v: HeartView }) {
  const l = v.limits;
  const any = v.thresholds.some((t) => t.tracker !== null);
  return (
    <Panel title="Heart-rate zones" aside={<Method id="hrZones" />}>
      {l ? (
        <>
          <ol className={s.zones}>
            {l.zones.map((z, k) => {
              const end = k < 4 ? (l.zones[k + 1] ?? 0) - 1 : Math.round(l.max);
              return (
                <li
                  key={z}
                  style={{ ["--w" as string]: `${46 + k * 13.5}%`, ["--z" as string]: `var(--z${k + 1})` }}
                >
                  <span data-dark={k > 2 || undefined}>
                    <b>{k + 1}</b> {ZONE[k]}
                  </span>
                  <em className="num">
                    {z}-{end} <small>bpm</small>
                  </em>
                </li>
              );
            })}
          </ol>
          <p className={s.quiet}>
            Dincharya uses resting {fixed(l.rest, 0)} bpm (your lowest 2 hours of sleep) and maximum{" "}
            {fixed(l.max, 0)} bpm ({MAX_SOURCE[l.maxSource]}
            {l.observedMax && l.maxSource === "formula" ? `; highest seen ${l.observedMax}` : ""}).
          </p>
        </>
      ) : (
        <p className={s.prose}>Zones need a few nights of sleeping heart rate.</p>
      )}
      {any && (
        <section className={s.versus}>
          <h3>Where each activity level starts</h3>
          <dl>
            {v.thresholds.map((t) => (
              <div key={t.label}>
                <dt>
                  {t.label} <small>{Math.round(t.share * 100)}%</small>
                </dt>
                <dd>
                  {t.portal === null ? (
                    <span className={s.quiet}>needs a resting rate</span>
                  ) : t.gap === null ? (
                    `${t.portal} bpm`
                  ) : (
                    <Versus
                      portal={t.portal}
                      gap={t.gap}
                      span={v.thresholdSpan}
                      unit="bpm"
                      by={v.trackerName}
                    />
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <VersusKey device={v.trackerName} />
        </section>
      )}
    </Panel>
  );
}

export function HeartPage() {
  const q = useView<HeartView>("heart");
  const [days, setDays] = useState(30);
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  const r = v.resting;
  const f = v.fitness;
  const { hrv } = v.states;
  const dates = v.chart.dates.slice(-days);
  const rows = v.chart.rows.map((row) => ({ ...row, points: row.points.slice(-days) }));
  return (
    <Page title="Heart" lead={v.lead} controls={<Range value={days} onChange={setDays} />}>
      <div className={s.lead}>
        <LastNight v={v} />
        <Facts
          items={[
            {
              label: "28-night median",
              value: r.median28 === null ? null : `${fixed(r.median28, 0)} bpm`,
              pending: r.median28Wait,
              // One wait at a time: the 90-night median is named once the 28-night one is there.
              sub:
                r.median28 === null
                  ? undefined
                  : r.median90 === null
                    ? r.median90Wait
                    : `90 nights: ${fixed(r.median90, 0)} bpm`,
            },
            r.tracker === null
              ? null
              : {
                  label: `${r.trackerBy ?? "Your tracker"}'s resting rate`,
                  value: `${fixed(r.tracker, 0)} bpm`,
                  sub: "Dincharya's own is from your lowest 2 hours of sleep",
                },
            {
              label: "Heart-rate variability",
              value: v.hrv.roll7 === null ? null : `${fixed(v.hrv.roll7, 0)} ms`,
              pending: hrv.text,
              tone: hrv.tone,
              sub: v.hrv.band
                ? `${hrv.text}: ${fixed(v.hrv.band[0], 0)}-${fixed(v.hrv.band[1], 0)} ms. 7-night mean`
                : "7-night mean",
            },
            {
              label: "Cardio fitness",
              value: f.vo2 === null ? null : fixed(f.vo2, 0),
              pending: "Needs an outdoor GPS run",
              sub: f.bucket ? `${f.bucket} percentile for ${f.among}` : undefined,
            },
          ]}
        />
      </div>
      <section className={`card ${s.flush}`}>
        <ObsChart
          title="Your nights"
          dates={dates}
          rows={rows}
          selected={v.date}
          caption={`Your last ${days} nights, each signal against your own normal range`}
        />
      </section>
      <Grid>
        <Fitness v={v} />
        <Zones v={v} />
      </Grid>
    </Page>
  );
}
