import {
  CalendarDays,
  ChevronDown,
  FileDown,
  type LucideIcon,
  Mail,
  Scale,
  Target,
  UserRound,
  UserRoundCog,
  Users,
  Waypoints,
} from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { CardHead } from "../components/Page.tsx";
import { useWide } from "../useWide.ts";
import s from "./Settings.module.css";

export type GroupId =
  | "targets"
  | "week"
  | "goal"
  | "you"
  | "google"
  | "people"
  | "records"
  | "invites"
  | "account";

/** The name and the mark of every group: in the list of the website and in the rows of a phone. */
export const GROUPS: Record<GroupId, { name: string; icon: LucideIcon }> = {
  targets: { name: "Targets", icon: Target },
  week: { name: "Your week", icon: CalendarDays },
  goal: { name: "Weight goal", icon: Scale },
  you: { name: "You", icon: UserRound },
  google: { name: "Google", icon: Waypoints },
  people: { name: "People", icon: Users },
  records: { name: "Your records", icon: FileDown },
  invites: { name: "Invited people", icon: Mail },
  account: { name: "Your account", icon: UserRoundCog },
};

/** Which group is open, and the ways to change it. */
export const Groups = createContext<{
  open: GroupId | null;
  toggle: (id: GroupId) => void;
  show: (id: GroupId) => void;
}>({ open: null, toggle: () => {}, show: () => {} });

/**
 * One group of settings. The website shows one at a time, beside the list of all of them. On a
 * phone it is a row with the group's name and its values in a few words, which opens the group's
 * fields under it. A closed group stays on the page, hidden, so nothing typed in it is lost.
 */
export function Group({
  id,
  title = GROUPS[id].name,
  summary,
  alert,
  children,
}: {
  id: GroupId;
  /** The card's title on the website, when it says more than the name. */
  title?: string;
  /** The group's values in a few words, for the row. */
  summary: string;
  /** The summary names something that needs the person. */
  alert?: boolean;
  children: ReactNode;
}) {
  const wide = useWide();
  const { open, toggle } = useContext(Groups);
  const on = open === id;
  const { name, icon: Icon } = GROUPS[id];
  if (wide)
    return (
      <section className={`${s.panel} card`} hidden={!on}>
        <CardHead title={title} />
        {children}
      </section>
    );
  return (
    <section className={`${s.group} card`}>
      <h2 className={s.groupHead}>
        <button
          type="button"
          className={s.groupRow}
          aria-expanded={on}
          aria-controls={`settings-${id}`}
          onClick={() => toggle(id)}
        >
          <span className={s.groupIcon} data-alert={alert || undefined} aria-hidden="true">
            <Icon size={19} strokeWidth={2} />
          </span>
          <span className={s.groupTitle}>{name}</span>
          <span className={s.groupSummary} data-alert={alert || undefined}>
            {summary}
          </span>
          <ChevronDown className={s.groupChevron} size={20} strokeWidth={2} aria-hidden />
        </button>
      </h2>
      <div id={`settings-${id}`} className={s.groupBody} hidden={!on}>
        {children}
      </div>
    </section>
  );
}

/** A question before something that cannot be undone: what it does, the act, and the way out. */
export function Ask({
  children,
  act,
  busy,
  onAct,
  onCancel,
}: {
  children: ReactNode;
  act: string;
  busy?: boolean;
  onAct: () => void;
  onCancel: () => void;
}) {
  return (
    <div className={s.ask} role="alert">
      <p>{children}</p>
      <div className={s.actions}>
        <button type="button" className={s.danger} disabled={busy} onClick={onAct}>
          {act}
        </button>
        <button type="button" className={s.quiet} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
