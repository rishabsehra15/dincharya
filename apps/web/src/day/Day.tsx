import type { Home, HomeTile, TodayView, DayTrace as Trace } from "@dincharya/engine";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { useLogin, usePeople, usePrefetchDay, useStatus, useTogether, useView } from "../api.ts";
import { DayStrip } from "../components/DayStrip.tsx";
import { DayTrace } from "../components/DayTrace.tsx";
import { Method } from "../components/Method.tsx";
import { ObsChart } from "../components/ObsChart.tsx";
import { Failed } from "../components/Page.tsx";
import { TilePicture } from "../components/TilePicture.tsx";
import { Turn } from "../components/Turn.tsx";
import { Vessel } from "../components/Vessel.tsx";
import {
  addDays,
  dataAge,
  failedTypes,
  googleNotice,
  longDate,
  noScore,
  shortDate,
  syncFailed,
  whole,
} from "../format.ts";
import { withTogether } from "../home/withTogether.ts";
import { useSwipe } from "../phone/useSwipe.ts";
import { useWide } from "../useWide.ts";
import s from "./Day.module.css";
import * as grown from "./grown.ts";

/** Turns the day on the website: back, on, and to today, in one glass capsule. */
export function DayTurn({ date, today, to }: { date: string; today: string; to: "/" | "/together" }) {
  const navigate = useNavigate();
  const go = (d: string) => void navigate({ to, search: d >= today ? {} : { date: d } });
  return (
    <Turn
      label="Day"
      before="Day before"
      after="Day after"
      // On Together the page is not named by its day, so the capsule says which day it is.
      now={to === "/together" && date < today ? shortDate(date) : "Today"}
      atNow={date >= today}
      onBefore={() => go(addDays(date, -1))}
      onAfter={() => go(addDays(date, 1))}
      onNow={() => go(today)}
    />
  );
}

/** The day on the website: its name, large, and the way to another. */
function DayHead({ date, today }: { date: string; today: string }) {
  return (
    <div className={s.head}>
      <div>
        <p className={s.title}>{date === today ? "Today" : longDate(date).split(" ")[0]}</p>
        <p className={s.sub}>
          <time dateTime={date}>{longDate(date)}</time>
        </p>
      </div>
      <DayTurn date={date} today={today} to="/" />
    </div>
  );
}

/** The score as liquid in a vessel, one action, one reason, and the parts the score is made of. */
function Hero({ h }: { h: Home }) {
  const sc = h.score;
  return (
    <section className={`${s.hero} card`} aria-labelledby="day-action">
      <Vessel score={sc.value} verdict={sc.verdict} provisional={sc.provisional} isToday={h.isToday} />
      <div className={s.say}>
        <h1 id="day-action" tabIndex={-1}>
          {sc.action}
        </h1>
        <p className={s.why}>{whole(sc.why)}</p>
        {sc.meta && <p className={s.meta}>{sc.meta}</p>}
      </div>
      {sc.parts.length > 0 && (
        <dl className={s.parts}>
          {sc.parts.map((p) => (
            <div key={p.key} data-low={p.low || undefined}>
              <dt>{p.label}</dt>
              <dd>
                {p.score === null ? (
                  <small>{p.wait}</small>
                ) : (
                  <>
                    <span className={s.tube} aria-hidden="true">
                      <i style={{ width: `${Math.max(4, p.score)}%` }} />
                    </span>
                    <b className="num">{p.score}</b>
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className={s.info}>
        <Method id="headroom" label="How the score is made">
          <ul className={s.calc}>
            {sc.calc.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Method>
      </div>
    </section>
  );
}

/** One signal: its number, the last two weeks, and where it stands. It opens its own page. */
function Tile({ t }: { t: HomeTile }) {
  return (
    <Link
      to={t.to}
      className={`${s.tile} card`}
      data-tone={t.tone}
      ref={grown.landing(t.key)}
      onClick={(e) => grown.from(t.key, e.currentTarget)}
    >
      <span className={s.label}>{t.label}</span>
      <span className={s.value}>
        {t.value === null ? (
          <span className={s.none}>{t.state}</span>
        ) : (
          <>
            <b>{t.value}</b>
            {t.unit && <small>{t.unit}</small>}
          </>
        )}
      </span>
      <span className={s.pic}>{t.picture && <TilePicture p={t.picture} />}</span>
      {/* Without a number the tile has said what is missing where the number would be. */}
      {t.value !== null && <span className={s.state}>{t.state}</span>}
      {t.note && <span className={s.note}>{t.note}</span>}
    </Link>
  );
}

/**
 * What to settle about the Google login. A login that ran out, or is about to, is renewed from
 * here in one tap; a person who never signed in goes to Settings, which says what to do.
 */
function GoogleRow({ text, age }: { text: string; age: string | null }) {
  const st = useStatus().data;
  const login = useLogin();
  const again = st?.login.connected || st?.login.needsLogin;
  const body = (
    <>
      <span className={s.noticeText}>
        <b>{text}</b> {login.isError ? <small>{login.error.message}</small> : age && <small>{age}</small>}
      </span>{" "}
      <span className={s.act} data-first={!again || undefined}>
        {again ? "Sign in again" : "Connect"}
      </span>
      <ChevronRight size={18} strokeWidth={2.25} aria-hidden />
    </>
  );
  return again ? (
    <button
      type="button"
      className={`${s.notice} card`}
      onClick={() => login.mutate()}
      disabled={login.isPending}
    >
      {body}
    </button>
  ) : (
    <Link to="/settings" className={`${s.notice} card`}>
      {body}
    </Link>
  );
}

/** One day of one person: how they are, what to do, and why. The same page on every screen. */
export function DayPage() {
  const { date } = useSearch({ strict: false }) as { date?: string };
  const wide = useWide();
  const navigate = useNavigate();
  const status = useStatus();
  const st = status.data;
  const today = st?.profile.today;
  const people = usePeople();
  const home = useView<Home>("home", { date });
  const trace = useView<Trace>("trace", { date }).data;
  // The chart of all night signals has room only on a wide screen; a phone gets those without a tile.
  const full = useView<TodayView>(wide ? "today" : "home", { date }).data;
  const together = useTogether(date, (people.data?.people.length ?? 0) > 1);
  const h = useMemo(
    () => (home.data ? withTogether(home.data, together.data) : null),
    [home.data, together.data],
  );
  usePrefetchDay(date ?? today, today, wide ? ["home", "trace", "today"] : ["home", "trace"]);
  const go = (d: string) => void navigate({ to: "/", search: d === today ? {} : { date: d } });
  const beside = (n: -1 | 1) => (today ? addDays(date ?? today, n) : null);
  const swipe = useSwipe(
    (n) => {
      const to = beside(n);
      if (to) go(to);
    },
    (n) => {
      const to = beside(n);
      return to !== null && today !== undefined && to <= today;
    },
  );

  const head = wide && today && <DayHead date={date ?? today} today={today} />;
  if (home.isError && !h)
    return (
      <>
        {head}
        <Failed error={home.error} retry={() => void home.refetch()} />
      </>
    );
  if (!h)
    return (
      <>
        {head}
        <div className={s.loading} role="status" aria-busy="true" aria-label="Loading" />
      </>
    );

  const connected = st?.login.connected ?? true;
  const age = st ? dataAge(st.lastSync?.finishedAt, st.profile.today, st.profile.offset) : null;
  const failed = connected ? failedTypes(st?.lastSync?.errors) : 0;
  const notice = st ? googleNotice({ connected, endsAt: st.login.refreshExpiresAt }) : null;
  const others = (h.together ?? []).filter((p) => p.id !== st?.person);
  const chart =
    wide && full && "chart" in full ? { dates: full.chart.dates, rows: full.chart.rows } : { ...h.nights };
  return (
    <div className={s.page} data-stale={home.isPlaceholderData || undefined} {...swipe}>
      {head}
      <DayStrip date={h.date} />
      <div className={s.grid}>
        <div className={s.lead}>
          <Hero h={h} />
          {/* A fault of the system comes after the person's own day, as a quiet row. */}
          {notice && <GoogleRow text={notice} age={age} />}
          {others.map((p) => (
            <Link key={p.id} to="/together" search={date ? { date } : {}} className={`${s.other} card`}>
              <i style={{ background: `var(--${p.tone})` }} aria-hidden="true" />
              <b>{p.name}</b>{" "}
              <span className={s.otherScore} data-provisional={p.provisional ? "" : undefined}>
                {p.score ?? noScore(h.isToday)}
              </span>{" "}
              <span className={s.otherAction}>
                {/* In another time zone a person's day can be the one before. */}
                {p.date !== h.date && <small>{shortDate(p.date)}</small>} {p.action}{" "}
                {p.provisional && <small>Provisional score</small>}
              </span>
              <ChevronRight size={18} strokeWidth={2.25} aria-hidden />
            </Link>
          ))}
        </div>
        {trace && (
          <section className={`${s.trace} card`} aria-labelledby="day-line">
            <DayTrace
              title={h.isToday ? (h.day?.to ? `Day to ${h.day.to}` : "Day so far") : "The day"}
              titleId="day-line"
              people={[{ trace }]}
              height={wide ? 260 : 190}
            />
          </section>
        )}
        <div className={s.tiles}>
          {h.tiles.map((t) => (
            <Tile key={t.key} t={t} />
          ))}
        </div>
        {chart.rows.length > 0 && (
          <section className={`${s.nights} card`} aria-labelledby="day-nights">
            <ObsChart
              title={wide ? "Your last 14 nights" : "Other night signals"}
              titleId="day-nights"
              dates={chart.dates}
              rows={chart.rows}
              selected={h.date}
              caption="Your last 14 nights, each signal against your own normal range"
              compact={!wide}
              onSelect={go}
            />
          </section>
        )}
      </div>
      {/* The notice row already says the age. */}
      {age && !notice && (
        <p className={s.fresh}>
          {age}
          {failed > 0 && <span>{syncFailed(failed)}</span>}
        </p>
      )}
    </div>
  );
}
