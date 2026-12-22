import { Link } from "@tanstack/react-router";
import {
  BookOpenText,
  CalendarDays,
  ChartScatter,
  ClipboardList,
  Footprints,
  HeartPulse,
  type LucideIcon,
  PersonStanding,
  RefreshCw,
  Settings,
} from "lucide-react";
import { usePeople, usePrefetchSection, useStatus, useSync } from "../api.ts";
import { Page } from "../components/Page.tsx";
import { SyncIcon } from "../components/SyncIcon.tsx";
import { failedTypes, GOOGLE_NOT_CONNECTED, relativeTime } from "../format.ts";
import s from "./PhoneShell.module.css";
import { MORE } from "./tabs.ts";

const ICON: Record<string, LucideIcon> = {
  "/week": CalendarDays,
  "/heart": HeartPulse,
  "/move": Footprints,
  "/patterns": ChartScatter,
  "/body": PersonStanding,
  "/research": BookOpenText,
  "/record": ClipboardList,
  "/settings": Settings,
};

/** What is behind each tile, in three words or so. */
const ABOUT: Record<string, string> = {
  "/week": "Plan and review",
  "/heart": "Night signals and zones",
  "/move": "Steps and still time",
  "/patterns": "What goes together",
  "/body": "Weight and scans",
  "/research": "The studies behind it",
  "/record": "Blood tests and tape",
  "/settings": "Targets, Google, people",
};

/** Every screen that is not a tab, and the sync. */
export function MorePage() {
  const people = usePeople();
  const status = useStatus();
  const sync = useSync();
  const ahead = usePrefetchSection();
  const st = status.data;
  const running = Boolean(st?.sync.running) || sync.isPending;
  const failed = failedTypes(st?.lastSync?.errors);
  const finished = st?.lastSync?.finishedAt ?? null;
  const many = (people.data?.people.length ?? 0) > 1;
  const note = !st
    ? ""
    : !st.login.connected
      ? GOOGLE_NOT_CONNECTED
      : running
        ? "Syncing"
        : `${finished ? `Synced ${relativeTime(finished, st.profile.offset)}` : "Not synced yet"}${failed ? `, ${failed} failed` : ""}`;
  const items = MORE.flat()
    // Body has its own tab while there is one person.
    .filter((x) => many || x.to !== "/body");
  return (
    <Page title="More">
      <ul className={s.tiles}>
        {items.map((x) => {
          const Icon = ICON[x.to] ?? Settings;
          return (
            <li key={x.to}>
              <Link to={x.to} className="card" onTouchStart={() => ahead(x.to)}>
                <span aria-hidden="true">
                  <Icon size={22} strokeWidth={1.9} />
                </span>
                <b>{x.label}</b>
                <small>{ABOUT[x.to]}</small>
              </Link>
            </li>
          );
        })}
      </ul>
      {st &&
        (st.login.connected ? (
          <button type="button" className={`${s.sync} card`} onClick={() => sync.mutate()} disabled={running}>
            <span aria-hidden="true">
              <SyncIcon running={running} size={20} />
            </span>
            <b>Sync now</b>
            <small aria-live="polite">{note}</small>
          </button>
        ) : (
          <Link to="/settings" className={`${s.sync} card`}>
            <span aria-hidden="true">
              <RefreshCw size={20} strokeWidth={2} />
            </span>
            <b>Connect Google</b>
            <small>{note}</small>
          </Link>
        ))}
    </Page>
  );
}
