import type { Check, WeekView } from "@dincharya/engine";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { CircleHelp, Dumbbell, Footprints, HeartPulse, type LucideProps, Moon, Scale } from "lucide-react";
import type { ComponentType } from "react";
import { useStatus, useView } from "../api.ts";
import { Facts, Failed, Loading, Page, Panel } from "../components/Page.tsx";
import { Runner } from "../components/Runner.tsx";
import { Turn } from "../components/Turn.tsx";
import { addDays, dayMonth, fixed, hm, int, signed } from "../format.ts";
import w from "./Week.module.css";
import { WeekStrip } from "./WeekStrip.tsx";

type Pair = WeekView["weight"]["avg"];

/** Previous week, next week, and back to this week. A finished week is opened on its Sunday. */
function WeekTurn({ week, isCurrent }: { week: string; isCurrent: boolean }) {
  const navigate = useNavigate();
  const today = useStatus().data?.profile.today;
  if (!today) return null;
  const go = (monday: string) => {
    const sunday = addDays(monday, 6);
    void navigate({ to: "/week", search: sunday >= today ? {} : { date: sunday } });
  };
  return (
    <Turn
      label="Week"
      before="Week before"
      after="Week after"
      now="This week"
      atNow={isCurrent}
      onBefore={() => go(addDays(week, -7))}
      onAfter={() => go(addDays(week, 7))}
      onNow={() => void navigate({ to: "/week", search: {} })}
    />
  );
}

const ICON: Record<string, ComponentType<LucideProps>> = {
  gym: Dumbbell,
  run: Runner,
  sleep: Moon,
  steps: Footprints,
  shr: HeartPulse,
  weight: Scale,
};

/** One question of the review: what to do about it first, then what was found. */
function CheckCard({ c }: { c: Check }) {
  const Icon = ICON[c.key] ?? CircleHelp;
  return (
    <li className={`${w.check} card`} data-tone={c.tone}>
      <header>
        <span className={w.icon} aria-hidden="true">
          <Icon size={19} strokeWidth={2} />
        </span>
        <h2>{c.label}</h2>
        {/* One tone for the card, from the view. */}
        <em>{c.tag}</em>
      </header>
      {c.action && <p className={w.action}>{c.action}</p>}
      <p className={w.finding}>{c.finding}</p>
    </li>
  );
}

export function WeekPage() {
  const search = useSearch({ strict: false }) as { date?: string };
  const q = useView<WeekView>("week", { date: search.date });
  // A refresh that fails keeps what is on the page; only a first load with nothing to show fails.
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => void q.refetch()} />;
  const v = q.data;
  if (!v) return <Loading />;
  const acts = v.checks.filter((c) => c.state === "act").length;
  // An orange row with no action is outside its range too: the lead counts it, so that the
  // number of orange dots and the lead agree.
  const outside = v.checks.filter((c) => c.state !== "act" && c.tone === "out").length;
  const more =
    outside === 0
      ? ""
      : `, ${outside} more ${outside === 1 ? "is" : "are"} outside ${outside === 1 ? "its" : "their"} range`;
  const change =
    acts === 0
      ? outside === 0
        ? "Nothing needs a change."
        : `Nothing needs a change${more}.`
      : `${acts} ${acts === 1 ? "thing needs" : "things need"} a change${more}.`;
  const lead = `${dayMonth(v.week)} to ${dayMonth(v.end)}${v.complete ? "" : ", in progress"}. ${change}`;
  // A week still running is set against the same weekdays of the week before, never the whole of it.
  const versus = v.complete ? "on the week before" : "on the same days the week before";
  /** The change on the week before; `shown` words a change, or gives null for one too small to show. */
  const against = (pair: Pair, shown: (d: number) => string | null): string => {
    if (pair.now === null || pair.before === null) return "Nothing to compare with";
    const change = shown(pair.now - pair.before);
    return change === null ? `Level ${versus.replace("on ", "with ")}` : `${change} ${versus}`;
  };
  const by = (digits: number, unit: string) => (d: number) =>
    Math.abs(d) < 10 ** -digits / 2 ? null : `${signed(d, digits)} ${unit}`;
  // Sleep is a length of time on every page: hours and minutes, never decimal hours.
  const byMinutes = (h: number) => {
    const min = Math.round(h * 60);
    return min === 0 ? null : `${min > 0 ? "+" : "-"}${hm(Math.abs(min))}`;
  };
  return (
    <Page
      title={v.isCurrent ? "This week" : `Week of ${dayMonth(v.week)}`}
      lead={lead}
      controls={<WeekTurn week={v.week} isCurrent={v.isCurrent} />}
    >
      <Panel title="Planned and done">
        <WeekStrip plan={v.plan} today={v.date} />
      </Panel>
      {/* What needs a change comes first: the view gives the order. */}
      <ul className={w.checks} aria-label="Review">
        {v.checks.map((c) => (
          <CheckCard key={c.key} c={c} />
        ))}
      </ul>
      {/* A value that waits says what there is against what it needs; the view holds both numbers. */}
      <Facts
        items={[
          {
            label: "Average weight",
            value: v.weight.avg.now === null ? null : `${fixed(v.weight.avg.now, 1)} kg`,
            pending: "No weigh-ins this week",
            sub:
              v.weight.avg.now === null
                ? undefined
                : `${v.weight.count}. ${against(v.weight.avg, by(1, "kg"))}`,
          },
          {
            label: "Sleep a night",
            value: v.sleep.avgH.now === null ? null : hm(v.sleep.avgH.now * 60),
            pending: v.sleep.wait,
            sub:
              v.sleep.avgH.now === null ? undefined : `${v.sleep.count}. ${against(v.sleep.avgH, byMinutes)}`,
          },
          {
            label: "Steps a day",
            value: v.steps.avg.now === null ? null : int(v.steps.avg.now),
            pending: v.steps.wait,
            sub:
              v.steps.avg.now === null
                ? undefined
                : `${v.steps.count}. ${against(v.steps.avg, by(0, "steps"))}`,
          },
          {
            label: "Sleeping heart rate",
            value: v.shr.now === null ? null : `${fixed(v.shr.now, 0)} bpm`,
            pending: v.shr.wait,
            sub: v.shr.now === null ? undefined : against(v.shr, by(1, "bpm")),
          },
        ]}
      />
    </Page>
  );
}
