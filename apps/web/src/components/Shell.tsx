import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  BookOpenText,
  CalendarDays,
  ChartScatter,
  Check,
  ChevronDown,
  ClipboardList,
  Dumbbell,
  Footprints,
  HeartPulse,
  type LucideIcon,
  Moon,
  PersonStanding,
  Settings,
  Sun,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type PersonEntry, usePeople, usePrefetchSection, useStatus, useSync } from "../api.ts";
import { withBase } from "../base.ts";
import { failedTypes, googleNotice, relativeTime, syncFailed } from "../format.ts";
import { usePerson } from "../person.ts";
import { MAIN_ID, SITE, SkipLink } from "../route.tsx";
import { SECTIONS } from "../router.tsx";
import { usePick } from "../usePick.ts";
import { Lens } from "./Lens.tsx";
import { SampleNote } from "./SampleNote.tsx";
import s from "./Shell.module.css";
import { SyncBanner } from "./SyncBanner.tsx";
import { SyncIcon } from "./SyncIcon.tsx";
import { useDayKeys } from "./useDayKeys.ts";
import { WhoSwitch } from "./WhoSwitch.tsx";

/**
 * A menu that drops from a button in the bar. It opens with one item in focus: the one that
 * matches `first`, else the first one. Up, Down, Home and End move through the items; Escape
 * closes it and gives the focus back to the button; a click outside, or the focus moving on to
 * another control, closes it.
 */
function useMenu(first: string) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    // The focus going on to a control outside the menu (Tab) closes it. A click that moves no
    // focus names no such control and is left to `away`, so a click on an item still lands.
    const leave = (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      if (to && !box.current?.contains(to)) setOpen(false);
    };
    const el = box.current;
    (
      menu.current?.querySelector<HTMLElement>(first) ?? menu.current?.querySelector<HTMLElement>("button, a")
    )?.focus();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    el?.addEventListener("focusout", leave);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
      el?.removeEventListener("focusout", leave);
    };
  }, [open, first]);

  const move = (e: React.KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("button, a") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === "ArrowDown"
        ? (at + 1) % items.length
        : e.key === "ArrowUp"
          ? (at - 1 + items.length) % items.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : -1;
    if (to < 0) return;
    e.preventDefault();
    items[to]?.focus();
  };

  return { open, setOpen, box, button, menu, move };
}

function SyncState() {
  const status = useStatus();
  const sync = useSync();
  const st = status.data;
  if (!st) return null;
  const running = st.sync.running || sync.isPending;
  const finished = st.lastSync?.finishedAt ?? null;
  // The failures of the last sync are not said while a new one runs.
  const errors = running ? 0 : failedTypes(st.lastSync?.errors);
  const state = running
    ? "Syncing"
    : finished
      ? `Synced ${relativeTime(finished, st.profile.offset)}`
      : "Not synced yet";
  const text = `${state}${errors > 0 ? `, ${errors} failed` : ""}`;
  const notice = googleNotice({ connected: st.login.connected, endsAt: st.login.refreshExpiresAt });
  // Without a Google login the bar says that instead: it is the thing to settle.
  const failed = st.login.connected && errors > 0;
  return (
    <div className={s.sync}>
      <span aria-live="polite">
        {notice ? (
          // Nothing syncs without a login: what is wrong with it is the way to settle it.
          <Link to="/settings" className={s.syncLink}>
            {notice}
          </Link>
        ) : (
          <span>{text}</span>
        )}
      </span>
      <button
        type="button"
        className={s.iconBtn}
        onClick={() => sync.mutate()}
        disabled={running || !st.login.connected}
        // A narrow bar hides the sync text, so a failed sync is on the button itself, at every
        // width: a mark for the eye and the failure in its name. Its title still says the text.
        data-failed={failed || undefined}
        aria-label={failed ? `${syncFailed(errors)}. Sync now` : "Sync now"}
        title={st.login.connected ? `${text}. Sync now` : "Sync now"}
      >
        <SyncIcon running={running} size={16} />
        {failed && <i className={s.syncMark} data-mark aria-hidden="true" />}
      </button>
    </div>
  );
}

function PersonNotice({ person }: { person: PersonEntry }) {
  const text = googleNotice({ connected: person.connected, endsAt: person.loginEndsAt });
  return text ? <small>{text}</small> : null;
}

/** The person whose data is on screen, and the way to another person. */
function PersonSwitcher() {
  const people = usePeople();
  const status = useStatus();
  const chosen = usePerson();
  const show = usePick();
  // The menu opens with the person on screen in focus.
  const { open, setOpen, box, button, menu, move } = useMenu('[aria-checked="true"]');
  const list = people.data?.people ?? [];
  // On the page that shows everyone nobody is the one on screen.
  const both = useRouterState({ select: (r) => r.location.pathname.replace(/\/+$/, "") === "/together" });
  const active = status.data?.person ?? chosen ?? people.data?.defaultId ?? null;
  const name = list.find((x) => x.id === active)?.name ?? status.data?.profile.name ?? SITE;

  const pick = (id: string) => {
    setOpen(false);
    show(id);
  };

  // Two people need no menu: each of them and both together stand in the bar, one click apart.
  if (list.length === 2) return <WhoSwitch people={list as [PersonEntry, PersonEntry]} active={active} />;

  if (list.length === 1 && people.data?.canAdd === false) return <span className={s.name}>{name}</span>;

  return (
    <div className={s.person} ref={box}>
      <button
        ref={button}
        type="button"
        className={s.owner}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Showing ${both ? "everyone together" : name}. Switch person`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={s.name}>{both ? "Together" : name}</span>
        <ChevronDown size={15} strokeWidth={2.5} aria-hidden />
      </button>
      {open && (
        <div className={s.menu} role="menu" ref={menu} onKeyDown={move}>
          {list.length > 1 && (
            <Link to="/together" role="menuitem" onClick={() => setOpen(false)}>
              Together
            </Link>
          )}
          {list.map((x, i) => (
            <button
              key={x.id}
              type="button"
              role="menuitemradio"
              aria-checked={!both && x.id === active}
              onClick={() => pick(x.id)}
            >
              <span>
                {/* A server started before colours were sent gives none: the list order is the same rule. */}
                <i className={s.personDot} style={{ background: `var(--${x.tone ?? `p${(i % 4) + 1}`})` }} />
                {x.name}
              </span>
              <PersonNotice person={x} />
              {!both && x.id === active && <Check size={15} strokeWidth={2.5} aria-hidden />}
            </button>
          ))}
          {(people.data?.canAdd ?? true) && (
            <Link
              to="/settings"
              hash="people"
              role="menuitem"
              className={s.menuFoot}
              onClick={() => setOpen(false)}
            >
              Add a person
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

const ICON: Record<string, LucideIcon> = {
  "/": Sun,
  "/week": CalendarDays,
  "/sleep": Moon,
  "/heart": HeartPulse,
  "/training": Dumbbell,
  "/body": PersonStanding,
  "/move": Footprints,
  "/patterns": ChartScatter,
  "/record": ClipboardList,
  "/research": BookOpenText,
};

/** The website's frame: a glass sidebar that floats at the left, and the page beside it. */
export function Shell() {
  const side = useRef<HTMLElement>(null);
  const ahead = usePrefetchSection();
  useDayKeys();
  return (
    <div className={s.app}>
      <SkipLink />
      <header className={`${s.side} glass`} ref={side}>
        <Lens of={side} />
        <div className={s.brand}>
          <img src={withBase("/favicon.svg")} alt="" width={26} height={26} />
          {SITE}
        </div>
        <PersonSwitcher />
        <nav className={s.nav} aria-label="Sections">
          {SECTIONS.map((x) => {
            const Icon = ICON[x.to] ?? Sun;
            return (
              <Link
                key={x.to}
                to={x.to}
                className={s.navLink}
                onPointerEnter={() => ahead(x.to)}
                onFocus={() => ahead(x.to)}
                activeOptions={{ exact: x.to === "/", includeSearch: false }}
                activeProps={{ "aria-current": "page" }}
              >
                <Icon size={18} strokeWidth={2} aria-hidden />
                {x.label}
              </Link>
            );
          })}
        </nav>
        <div className={s.foot}>
          <Link to="/settings" className={s.navLink} activeProps={{ "aria-current": "page" }}>
            <Settings size={18} strokeWidth={2} aria-hidden />
            Settings
          </Link>
          <SyncState />
        </div>
      </header>
      <main id={MAIN_ID} tabIndex={-1} className={s.main}>
        <SampleNote />
        <SyncBanner />
        <Outlet />
      </main>
    </div>
  );
}
