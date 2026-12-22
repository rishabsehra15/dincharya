import { Link, Outlet, useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Ellipsis,
  Moon,
  PersonStanding,
  Sun,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type PersonEntry, usePeople, usePrefetchSection, useStatus } from "../api.ts";
import { Lens } from "../components/Lens.tsx";
import { SampleNote } from "../components/SampleNote.tsx";
import { SyncBanner } from "../components/SyncBanner.tsx";
import { addDays, googleNotice, shortDate } from "../format.ts";
import { MAIN_ID, SkipLink } from "../route.tsx";
import { usePick } from "../usePick.ts";
import s from "./PhoneShell.module.css";
import { Sheet } from "./Sheet.tsx";
import { activeTab, backTarget, isTabRoot, type TabId, TITLES, tabsFor } from "./tabs.ts";

const ICON: Record<TabId, typeof Sun> = {
  home: Sun,
  together: Users,
  sleep: Moon,
  training: Dumbbell,
  body: PersonStanding,
  more: Ellipsis,
};

/** True once the page has moved under the bar: the bar then takes its glass and the small title. */
function useScrolled(after = 12): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => setOn(window.scrollY > after);
    read();
    window.addEventListener("scroll", read, { passive: true });
    return () => window.removeEventListener("scroll", read);
  }, [after]);
  return on;
}

/** True while the reader goes down the page: the tab bar then draws itself in, out of the way. */
function useGoingDown(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const read = () => {
      const y = window.scrollY;
      // A small move back and forth changes nothing; near the top the bar is always whole.
      if (Math.abs(y - last) < 8) return;
      setOn(y > last && y > 80);
      last = y;
    };
    window.addEventListener("scroll", read, { passive: true });
    return () => window.removeEventListener("scroll", read);
  }, []);
  return on;
}

/** The day on Home and on Together: one day back, one day on, and back to today. */
function DayControl({ to }: { to: "/" | "/together" }) {
  const search = useSearch({ strict: false }) as { date?: string };
  const navigate = useNavigate();
  const today = useStatus().data?.profile.today;
  if (!today) return null;
  const date = search.date ?? today;
  const go = (d: string) => void navigate({ to, search: d >= today ? {} : { date: d } });
  return (
    <div className={`${s.day} glass`} role="group" aria-label="Day">
      <button
        type="button"
        className={s.iconBtn}
        onClick={() => go(addDays(date, -1))}
        aria-label={`Previous day, ${shortDate(addDays(date, -1))}`}
      >
        <ChevronLeft size={22} strokeWidth={2.25} aria-hidden />
      </button>
      <time className={s.date} dateTime={date}>
        {date === today && <b>Today</b>}
        <span>{shortDate(date)}</span>
      </time>
      <button
        type="button"
        className={s.iconBtn}
        onClick={() => go(addDays(date, 1))}
        disabled={date >= today}
        aria-label={`Next day, ${shortDate(addDays(date, 1))}`}
      >
        <ChevronRight size={22} strokeWidth={2.25} aria-hidden />
      </button>
      {date !== today && (
        <button type="button" className={s.pill} onClick={() => go(today)}>
          <span>Today</span>
        </button>
      )}
    </div>
  );
}

/** A person's initial on a shade of their colour that the letter can be read on, by day and by night. */
export function Avatar({ person, index, size }: { person: PersonEntry; index: number; size?: "small" }) {
  const tone = person.tone ?? `p${(index % 4) + 1}`;
  return (
    <span
      className={s.avatar}
      data-size={size}
      style={{ ["--person" as string]: `var(--${tone}-ink)` }}
      aria-hidden
    >
      {person.name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function PersonNotice({ person }: { person: PersonEntry }) {
  const text = googleNotice({ connected: person.connected, endsAt: person.loginEndsAt });
  return text ? <small>{text}</small> : null;
}

/** Two people side by side in the bar: one tap shows the other, on the same screen and day. */
function PersonPair({
  people,
  active,
  both,
}: {
  people: PersonEntry[];
  active: string | null;
  /** The page shows both: neither of them is the one on screen, and either is one tap away. */
  both: boolean;
}) {
  const pick = usePick();
  return (
    <div className={`${s.pair} glass`} role="group" aria-label="Who is shown" data-both={both || undefined}>
      {people.map((x, i) => (
        <button
          key={x.id}
          type="button"
          className={s.who}
          aria-pressed={both || x.id === active}
          aria-label={x.name}
          onClick={() => pick(x.id)}
        >
          <Avatar person={x} index={i} />
        </button>
      ))}
    </div>
  );
}

/** Everyone in the portal, to pick who the app shows. */
function PersonSheet({
  people,
  active,
  onClose,
}: {
  people: PersonEntry[];
  active: string | null;
  onClose: () => void;
}) {
  const show = usePick();
  const canAdd = usePeople().data?.canAdd ?? true;
  const pick = (id: string) => {
    onClose();
    show(id);
  };
  return (
    <Sheet title="Show" onClose={onClose}>
      <ul className={s.list}>
        {people.map((x, i) => (
          <li key={x.id}>
            <button type="button" onClick={() => pick(x.id)} aria-pressed={x.id === active}>
              <Avatar person={x} index={i} size="small" />
              <span className={s.listText}>
                {x.name}
                <PersonNotice person={x} />
              </span>
              {x.id === active && <Check size={20} strokeWidth={2.5} aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
      {canAdd && (
        <ul className={s.list}>
          <li>
            <Link to="/settings" hash="people" onClick={onClose}>
              <span className={s.listText}>Add a person</span>
              <ChevronRight size={18} strokeWidth={2.25} aria-hidden />
            </Link>
          </li>
        </ul>
      )}
    </Sheet>
  );
}

/** The phone app's frame: a bar at the top, the screen, and the tab bar at the bottom. */
export function PhoneShell() {
  const loc = useLocation();
  const people = usePeople();
  const status = useStatus();
  const scrolled = useScrolled();
  const small = useGoingDown();
  const bar = useRef<HTMLElement>(null);
  const ahead = usePrefetchSection();
  const [personOpen, setPersonOpen] = useState(false);
  const path = loc.pathname;
  const list = people.data?.people ?? [];
  const tabs = tabsFor(list.length > 1);
  const tab = activeTab(path, tabs);

  // The screen before this one, for the back button.
  const trail = useRef<{ now: string; prev: string | null }>({ now: path, prev: null });
  if (trail.current.now !== path) trail.current = { now: path, prev: trail.current.now };
  const back = backTarget(trail.current.prev, tabs);

  // A new screen starts at its top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the path is the trigger, not an input
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);

  const activeId = status.data?.person ?? null;
  const at = list.findIndex((x) => x.id === activeId);
  const me = list[at];
  // Home and Together are about one day: the day control takes the title's room.
  const day = path === "/" || path === "/together" ? path : null;

  return (
    <div className={s.app}>
      <SkipLink />
      <header className={s.bar} data-scrolled={scrolled || undefined}>
        <div className={s.barLeft}>
          {day ? (
            <DayControl to={day} />
          ) : isTabRoot(path, tabs) ? null : (
            <Link to={back.to} className={`${s.back} glass`}>
              <ChevronLeft size={24} strokeWidth={2.25} aria-hidden />
              {back.label}
            </Link>
          )}
        </div>
        {!day && (
          <div className={s.barTitle} aria-hidden>
            {TITLES[path] ?? ""}
          </div>
        )}
        <div className={s.barRight}>
          {list.length === 2 ? (
            <PersonPair people={list} active={activeId} both={path === "/together"} />
          ) : me ? (
            <button
              type="button"
              className={`${s.who} glass`}
              onClick={() => setPersonOpen(true)}
              aria-haspopup="dialog"
              aria-label={`Showing ${me.name}. Switch person`}
            >
              <Avatar person={me} index={at} />
            </button>
          ) : null}
        </div>
      </header>
      <main id={MAIN_ID} tabIndex={-1} className={s.main}>
        <SampleNote />
        <SyncBanner />
        <Outlet />
      </main>
      {/* The tabs depend on how many people there are: they are shown once that is known. */}
      <nav
        ref={bar}
        className={`${s.tabs} glass`}
        aria-label="Sections"
        data-waiting={people.isPending || undefined}
        data-small={small || undefined}
        style={{ ["--n" as string]: tabs.length, ["--at" as string]: tabs.findIndex((t) => t.id === tab) }}
      >
        <Lens of={bar} />
        {/* The lozenge under the current tab: it slides, so the eye sees where it went. */}
        <i className={s.lozenge} aria-hidden="true" />
        {tabs.map((t) => {
          const Icon = ICON[t.id];
          return (
            <Link
              key={t.id}
              to={t.to}
              className={s.tab}
              onTouchStart={() => ahead(t.to)}
              onPointerEnter={() => ahead(t.to)}
              aria-current={t.id === tab ? "page" : undefined}
              activeOptions={{ exact: true, includeSearch: false }}
            >
              <Icon size={22} strokeWidth={t.id === tab ? 2.4 : 2} aria-hidden />
              <span>{t.label}</span>
            </Link>
          );
        })}
      </nav>
      {personOpen && <PersonSheet people={list} active={activeId} onClose={() => setPersonOpen(false)} />}
    </div>
  );
}
