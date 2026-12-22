import type { DayStatus, SessionKind, WeekPlan, WorkoutClass } from "@dincharya/engine";
import { Bike, Check, Dumbbell, Footprints, type LucideProps, Moon, X } from "lucide-react";
import type { ComponentType } from "react";
import { Runner } from "../components/Runner.tsx";
import { dayOfMonth, weekdayLetter } from "../format.ts";
import s from "./WeekStrip.module.css";

type Icon = ComponentType<LucideProps>;

export const PLAN: Record<SessionKind, { name: string; icon: Icon }> = {
  gym: { name: "Gym", icon: Dumbbell },
  run: { name: "Run", icon: Runner },
  "optional-run": { name: "Easy run", icon: Runner },
  rest: { name: "Rest", icon: Moon },
};
export const CLASS: Record<WorkoutClass, { name: string; icon: Icon }> = {
  strength: { name: "Strength", icon: Dumbbell },
  run: { name: "Run", icon: Runner },
  walk: { name: "Walk", icon: Footprints },
  cardio: { name: "Cardio", icon: Bike },
};

/** The mark on a day's badge: what the plan says of it, for those who do not see its colour. */
const MARK: Partial<Record<DayStatus, Icon>> = { done: Check, missed: X };

/**
 * The week's plan, a badge a day: filled green when the planned session is done, ringed orange
 * when it was missed, ringed in ink when it is due. The other sessions of a day (a walk, a run on
 * a rest day) stand small under it: they never count as the planned one.
 */
export function WeekStrip({ plan, today }: { plan: WeekPlan; today: string }) {
  return (
    <ol className={s.week}>
      {plan.days.map((x) => {
        const { name, icon: Badge } = PLAN[x.planned];
        const Mark = MARK[x.status];
        return (
          <li
            key={x.date}
            data-status={x.status}
            data-optional={x.planned === "optional-run" || undefined}
            data-today={x.date === today || undefined}
            data-future={x.date > today || undefined}
          >
            <b>
              {weekdayLetter(x.date)} <span>{dayOfMonth(x.date)}</span>
            </b>
            <span className={s.badge}>
              <Badge size={20} strokeWidth={2.1} aria-hidden />
              {Mark && (
                <i>
                  <Mark size={11} strokeWidth={4} aria-hidden />
                </i>
              )}
            </span>
            <span className={s.name}>{name}</span>
            {/* The plan's word for the day, shown where it says something: Done, Missed, Due. */}
            {x.word !== name && (
              <span className={x.status in WORDS ? s.word : "visually-hidden"}>{x.word}</span>
            )}
            {x.extra.length > 0 && (
              <span className={s.extra}>
                {x.extra.map(({ cls, n }) => {
                  const E = CLASS[cls].icon;
                  return (
                    <span key={cls} title={`${CLASS[cls].name}${n > 1 ? ` (${n})` : ""}`}>
                      <E size={12} strokeWidth={2.2} aria-hidden />
                      <span className="visually-hidden">{CLASS[cls].name}</span>
                      {n > 1 && <small>{n}</small>}
                    </span>
                  );
                })}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The statuses whose word is shown under the badge. */
const WORDS: Partial<Record<DayStatus, true>> = { done: true, missed: true, due: true };
