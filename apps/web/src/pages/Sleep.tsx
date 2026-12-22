import type { SleepView } from "@dincharya/engine";
import { useState } from "react";
import { useView } from "../api.ts";
import { Method } from "../components/Method.tsx";
import { Nights } from "../components/Nights.tsx";
import { Facts, Failed, Grid, Loading, Page, Panel, Range, toneAttr } from "../components/Page.tsx";
import { clockText, SleepDial } from "../components/SleepDial.tsx";
import { ChartTable, TrendChart } from "../components/TrendChart.tsx";
import { count, hm, shortDate } from "../format.ts";
import { useWide } from "../useWide.ts";
import s from "./section.module.css";

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** The clock of the view starts at 18:00; the dial counts from midnight. */
const ofDay = (after18: number) => (after18 + 18 * 60) % 1440;

/**
 * The night that opens the page, on a 24-hour dial against the target window: time asleep against
 * the need, with the colour and the words of its one state; when it began and ended; the time
 * awake in between.
 */
function LastNight({ v }: { v: SleepView }) {
  const n = v.lastNight;
  // The night of the calendar day now is "last night"; any other night is named by its day.
  const title = v.live && !n?.late ? "Last night" : `Night ending ${shortDate(n ? n.date : v.date)}`;
  const target = { bed: ofDay(v.target.bed), wake: ofDay(v.target.wake) };
  if (!n)
    return (
      <Panel title={title} hero>
        <SleepDial target={target} label={`Your target window, ${v.target.bedText} to ${v.target.wakeText}`}>
          <small>{v.live ? "Last night is not in yet." : "No sleep recorded for this night."}</small>
        </SleepDial>
      </Panel>
    );
  const st = n.state;
  const of = `of ${v.need}`;
  // The need stands under the number once: a state whose words are only that need adds nothing.
  const words = st.text === of ? null : st.text;
  return (
    <Panel title={title} hero>
      <SleepDial
        target={target}
        night={{
          start: ofDay(n.night.start),
          end: ofDay(n.night.end),
          awake: n.night.awake.map(([a, b]) => [ofDay(a), ofDay(b)] as const),
        }}
        label={`Asleep from ${n.bed} to ${n.wake}, awake for ${hm(n.awakeMin)} in between. Your target window is ${v.target.bedText} to ${v.target.wakeText}.`}
      >
        <b data-tone={toneAttr(st.tone)}>{st.value}</b>
        <small>{of}</small>
        {words && <small data-tone={toneAttr(st.tone)}>{words}</small>}
      </SleepDial>
      <dl className={s.chips}>
        <div>
          <dt>Fell asleep</dt>
          <dd>{n.bed}</dd>
        </div>
        <div>
          <dt>Woke</dt>
          <dd>{n.wake}</dd>
        </div>
        <div>
          <dt>Awake</dt>
          <dd>{hm(n.awakeMin)}</dd>
        </div>
        {n.napMin > 0 && (
          <div>
            <dt>Naps, counted in</dt>
            <dd>{hm(n.napMin)}</dd>
          </div>
        )}
      </dl>
      <ul className={s.key}>
        <li>
          <i data-kind="target" /> Target {v.target.bedText} to {v.target.wakeText}
        </li>
      </ul>
      {n.late && <p className={s.quiet}>Last night is not in yet.</p>}
    </Panel>
  );
}

/** The last 28 nights side by side, and the same nights as a table. */
function Ribbon({ v, wide }: { v: SleepView; wide: boolean }) {
  const napText = (n: SleepView["ribbon"][number]) =>
    n.naps.map(([a, b]) => `${clockText(ofDay(a))} to ${clockText(ofDay(b))}`).join(", ");
  if (v.ribbon.length === 0)
    return (
      <Panel title="Your last 28 nights" aside={<Method id="sri" label="How regularity is measured" />}>
        <p className={s.prose}>
          No night yet. Wear the tracker to bed and it appears here after the next sync.
        </p>
      </Panel>
    );
  return (
    <Panel
      title="Your last 28 nights"
      aside={
        <>
          <Method id="sri" label="How regularity is measured" />
          <ChartTable
            title="Your last 28 nights"
            head={["Night ending", "Bed", "Wake", "Asleep", "Awake 5 min or more", "Naps"]}
            rows={[...v.ribbon].reverse().map((n) => ({
              key: n.date,
              cells: [
                shortDate(n.date),
                clockText(ofDay(n.start)),
                clockText(ofDay(n.end)),
                hm(n.asleepMin),
                n.awake.length ? count(n.awake.length, "time") : "",
                napText(n),
              ],
            }))}
          />
        </>
      }
    >
      <Nights
        nights={v.ribbon.map((n) => ({ date: n.date, free: n.free, bars: [n] }))}
        target={v.target}
        height={wide ? 366 : 260}
        label={`Your last ${v.ribbon.length} nights on the clock against your target window, ${v.target.bedText} to ${v.target.wakeText}. The table holds the same nights.`}
        read={(i) => {
          const n = v.ribbon[i];
          if (!n) return null;
          return (
            <>
              <span>
                {clockText(ofDay(n.start))} to {clockText(ofDay(n.end))}
              </span>
              <span>{hm(n.asleepMin)} asleep</span>
              {n.naps.length > 0 && <span>Nap {napText(n)}</span>}
            </>
          );
        }}
      />
      <ul className={s.key}>
        <li>
          <i data-kind="sleep" /> Asleep
        </li>
        <li>
          <i data-kind="awake" /> Awake 5 min or more
        </li>
        {v.ribbon.some((n) => n.naps.length > 0) && (
          <li>
            <i data-kind="nap" /> Nap
          </li>
        )}
        <li>
          <i data-kind="band" /> Target {v.target.bedText} to {v.target.wakeText}
        </li>
      </ul>
    </Panel>
  );
}

/** Which nights are short: the mean of each weekday over 12 weeks, against the need. */
function ByWeekday({ v }: { v: SleepView }) {
  const top = Math.max(v.needH, ...v.byWeekday.map((d) => d.asleepH ?? 0));
  return (
    <Panel
      title="By weekday"
      note="12 weeks"
      aside={
        <>
          <Method id="sleepStages" label="Why no sleep stages" />
          <ChartTable
            title="By weekday, 12 weeks"
            head={["Night ending", "Asleep", "Bedtime", "Nights"]}
            rows={v.byWeekday.map((d) => ({
              key: String(d.day),
              cells: [
                WEEKDAYS[d.day] ?? "",
                d.asleepH === null ? "" : hm(d.asleepH * 60),
                d.bed ?? "",
                String(d.n),
              ],
            }))}
          />
        </>
      }
    >
      <ol className={s.weekdays}>
        <u style={{ ["--v" as string]: v.needH / top }} aria-hidden="true">
          <span>Need {v.need}</span>
        </u>
        {v.byWeekday.map((d) => (
          <li key={d.day}>
            <span className={s.columnBox}>
              <i style={{ ["--v" as string]: (d.asleepH ?? 0) / top }} aria-hidden="true" />
            </span>
            <b className="num">{d.asleepH === null ? "-" : hm(d.asleepH * 60)}</b>
            <small>{WEEKDAYS[d.day]?.slice(0, 3)}</small>
          </li>
        ))}
      </ol>
      <p className={s.quiet}>The night that ends on each day.</p>
    </Panel>
  );
}

export function SleepPage() {
  const q = useView<SleepView>("sleep");
  const [days, setDays] = useState(30);
  const wide = useWide();
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  const m = v.summary;
  return (
    <Page title="Sleep" lead={v.lead} controls={<Range value={days} onChange={setDays} />}>
      {/* The night, the averages, the nights before. The website sets the nights beside the night. */}
      <div className={s.nights}>
        <LastNight v={v} />
        {/* A number that is not there yet shows its wait, in the words and with the count of the view. */}
        <Facts
          items={[
            {
              label: "Last 7 nights",
              value: m.asleep7 === null ? null : hm(m.asleep7 * 60),
              pending: m.asleep7Wait,
              sub: `Need ${v.need}`,
              tone: m.asleep7Tone,
            },
            {
              label: "Short over 14 days",
              value: m.shortfall14h === null ? null : hm(m.shortfall14h * 60),
              pending: m.shortfallWait,
              sub: "Sum of each night's shortfall",
              tone: m.shortfallTone,
            },
            {
              label: "Regularity index",
              value: m.sri === null ? null : Math.round(m.sri),
              pending: m.sriWait,
              sub: "100 is the same times every day",
            },
            {
              label: "Bedtime",
              value: m.bedMean,
              pending: m.timingWait,
              sub: m.bedSd === null ? undefined : `Varies by ${Math.round(m.bedSd)} min`,
            },
            {
              label: "Wake time",
              value: m.wakeMean,
              pending: m.timingWait,
              sub: m.wakeSd === null ? undefined : `Varies by ${Math.round(m.wakeSd)} min`,
            },
            {
              label: "Later on free days",
              value: m.socialJetlagMin === null ? null : `${Math.round(m.socialJetlagMin)} min`,
              pending: "Needs free and work nights",
              sub: "Middle of your sleep, free days against workdays",
            },
          ]}
        />
        <Ribbon v={v} wide={wide} />
      </div>
      <Grid cols={3}>
        {v.charts.map((c) => (
          <TrendChart key={c.id} chart={c} days={days} end={v.date} />
        ))}
        <ByWeekday v={v} />
      </Grid>
    </Page>
  );
}
