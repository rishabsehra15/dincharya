import type { HomeTile, TogetherNight, TogetherPerson, TogetherView } from "@dincharya/engine";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { type PersonEntry, usePeople, useStatus, useTogether } from "../api.ts";
import { DayStrip } from "../components/DayStrip.tsx";
import { DayTrace } from "../components/DayTrace.tsx";
import { Nights } from "../components/Nights.tsx";
import { Failed, Grid, Loading, Page, Panel, Range } from "../components/Page.tsx";
import { TilePicture } from "../components/TilePicture.tsx";
import { ChartTable, TrendChart } from "../components/TrendChart.tsx";
import { Vessel } from "../components/Vessel.tsx";
import { DayTurn } from "../day/Day.tsx";
import { addDays, dataAge, googleNotice, hm, shortDate, whole } from "../format.ts";
import { setPerson } from "../person.ts";
import { useSwipe } from "../phone/useSwipe.ts";
import { useWide } from "../useWide.ts";
import key from "./section.module.css";
import s from "./Together.module.css";

/** Opens a page of one of the people, on the day that is on screen. */
function useOpen(date: string | undefined) {
  const navigate = useNavigate();
  return (id: string, to: string) => {
    setPerson(id);
    // Only the pages of one day take a date.
    void navigate({ to, search: date && to === "/" ? { date } : {} });
  };
}

const tint = (person: { tone: string }) => ({ ["--person" as string]: `var(--${person.tone})` });

/** One person: their vessel, what the day asks of them, and what to settle about their data. */
function PersonHead({
  person,
  entry,
  view,
  open,
}: {
  person: TogetherPerson;
  entry: PersonEntry | undefined;
  view: TogetherView;
  open: (id: string, to: string) => void;
}) {
  const status = useStatus().data;
  const t = person.today;
  const notice = entry && googleNotice({ connected: entry.connected, endsAt: entry.loginEndsAt });
  const age = status && dataAge(entry?.syncedAt, status.profile.today, status.profile.offset);
  return (
    <section className={s.head} style={tint(person)} aria-label={person.name}>
      <button type="button" className={s.headBtn} onClick={() => open(person.id, "/")}>
        <Vessel
          score={t.score}
          verdict={t.verdict}
          provisional={t.provisional}
          isToday={view.isToday}
          size="medium"
        />
        <span className={s.name}>
          <i className={s.dot} aria-hidden />
          {person.name}
        </span>
        <span className={s.action}>{t.action}</span>
        <span className={s.why}>{whole(t.why)}</span>
      </button>
      {notice && (
        <button type="button" className={s.notice} onClick={() => open(person.id, "/settings")}>
          <b>{notice}</b>
          {age && <small>{age}</small>}
        </button>
      )}
    </section>
  );
}

/** One person's number for one signal, against their own range, with the last two weeks. */
function Cell({
  person,
  tile,
  open,
}: {
  person: TogetherPerson;
  tile: HomeTile;
  open: (id: string, to: string) => void;
}) {
  const said =
    tile.value === null ? tile.state : `${[tile.value, tile.unit].filter(Boolean).join(" ")}, ${tile.state}`;
  return (
    <button
      type="button"
      className={s.cell}
      data-tone={tile.tone}
      onClick={() => open(person.id, tile.to)}
      aria-label={`${person.name}, ${tile.label}: ${said}${tile.note ? `. ${tile.note}` : ""}`}
    >
      <span className={s.whose}>
        <i className={s.dot} style={tint(person)} aria-hidden />
        {person.name}
      </span>
      <span className={s.value}>
        {tile.value === null ? (
          <span className={s.none}>{tile.state}</span>
        ) : (
          <>
            <b>{tile.value}</b>
            {tile.unit && <small>{tile.unit}</small>}
          </>
        )}
      </span>
      <span className={s.picture}>{tile.picture && <TilePicture p={tile.picture} />}</span>
      <span className={s.state}>{tile.value !== null && tile.state}</span>
    </button>
  );
}

/** The day of everyone: the vessels side by side, then a card for each signal with everyone in it. */
function SideBySide({ v, open }: { v: TogetherView; open: (id: string, to: string) => void }) {
  const people = usePeople().data?.people ?? [];
  const rows = v.people[0]?.tiles ?? [];
  return (
    <div className={s.board} style={{ ["--n" as string]: v.people.length }}>
      <div className={`${s.heads} card`}>
        {v.people.map((x) => (
          <PersonHead key={x.id} person={x} entry={people.find((e) => e.id === x.id)} view={v} open={open} />
        ))}
      </div>
      <div className={s.rows}>
        {rows.map((row, i) => (
          <section key={row.key} className={`${s.row} card`} aria-label={row.label}>
            <h2>{row.label}</h2>
            <div className={s.cells}>
              {v.people.map((x) => {
                const tile = x.tiles[i];
                return tile && <Cell key={x.id} person={x} tile={tile} open={open} />;
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

const clockAt = (after18: number) => {
  const m = (((Math.round(after18) + 18 * 60) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** Everyone's sleep on one clock: each night holds a capsule a person, in the person's colour. */
function OurNights({ nights, people }: { nights: TogetherNight[]; people: TogetherPerson[] }) {
  const words = (x: TogetherNight["spans"][number]) =>
    x ? `${clockAt(x.start)} to ${clockAt(x.end)}` : "No night";
  if (!nights.some((n) => n.spans.some((x) => x !== null))) return null;
  return (
    <Panel
      title="Your nights on one clock"
      aside={
        <ChartTable
          title="Your nights on one clock"
          head={["Night ending", ...people.map((x) => x.name), "In bed together"]}
          rows={[...nights].reverse().map((n) => ({
            key: n.date,
            cells: [shortDate(n.date), ...n.spans.map(words), n.overlapMin === null ? "" : hm(n.overlapMin)],
          }))}
        />
      }
    >
      <Nights
        nights={nights.map((n) => ({ date: n.date, bars: n.spans }))}
        colors={people.map((x) => `var(--${x.tone})`)}
        height={250}
        label={`The nights of ${people.map((x) => x.name).join(" and ")} on one clock. The table holds the same nights.`}
        read={(i) => {
          const n = nights[i];
          return (
            <>
              {people.map((x, k) => (
                <span key={x.id}>
                  {x.name}: {words(n?.spans[k] ?? null)}
                </span>
              ))}
              {n?.overlapMin !== null && n?.overlapMin !== undefined && (
                <span>In bed together {hm(n.overlapMin)}</span>
              )}
            </>
          );
        }}
      />
      <ul className={key.key}>
        {people.map((x) => (
          <li key={x.id}>
            <i style={{ background: `var(--${x.tone})` }} /> {x.name}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function TogetherPage() {
  const search = useSearch({ strict: false }) as { date?: string };
  const q = useTogether(search.date);
  const wide = useWide();
  const [days, setDays] = useState(30);
  // The strip is about all days up to today, whichever day the page shows. Today is the day that
  // has come for everyone: people can live in two time zones.
  const latest = useTogether().data;
  const today = latest?.date;
  const scores = useMemo(
    () =>
      latest?.charts
        .find((c) => c.id === "score")
        ?.series.map((x) => ({
          name: x.name,
          tone: x.tone,
          scores: new Map(x.data.map((p) => [p[0], p[1]] as const)),
        })),
    [latest],
  );
  const open = useOpen(search.date);
  const navigate = useNavigate();
  const beside = (n: -1 | 1) => (today ? addDays(search.date ?? today, n) : null);
  const swipe = useSwipe(
    (n) => {
      const to = beside(n);
      if (to) void navigate({ to: "/together", search: to === today ? {} : { date: to } });
    },
    (n) => {
      const to = beside(n);
      return to !== null && today !== undefined && to <= today;
    },
  );
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  return (
    <Page
      title="Together"
      lead={whole(v.lead)}
      controls={
        wide && today ? <DayTurn date={search.date ?? today} today={today} to="/together" /> : undefined
      }
    >
      <div className={s.day} {...swipe}>
        {today && <DayStrip date={search.date ?? today} to="/together" people={scores} />}
        <SideBySide v={v} open={open} />
      </div>
      <section className="card" style={{ padding: "var(--group-pad)" }}>
        <DayTrace
          title={v.people.length === 2 ? "Two hearts, one day" : "Your hearts through the day"}
          people={v.people.map((x) => ({ trace: x.trace, name: x.name, tone: x.tone }))}
          height={210}
        />
      </section>
      <OurNights nights={v.nights} people={v.people} />
      <div className={s.trendHead}>
        <h2>Over time</h2>
        <Range value={days} onChange={setDays} />
      </div>
      <Grid>
        {v.charts.map((c) => (
          <TrendChart key={c.id} chart={c} days={days} end={v.date} height={200} />
        ))}
      </Grid>
    </Page>
  );
}
