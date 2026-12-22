import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useStatus } from "../api.ts";
import { addDays } from "../format.ts";

/** True while the reader types, or holds a control that uses the arrow keys itself. */
const busy = (el: Element | null) =>
  Boolean(el?.closest('input, textarea, select, [role="slider"], [role="menu"], [role="dialog"]'));

/** The pages of one day, where the arrow keys turn the day. */
const DAY_PAGES = new Set(["/", "/together"]);

/** On the website the left and right arrow keys turn the day, on a page that is about one. */
export function useDayKeys(): void {
  const navigate = useNavigate();
  const at = useRouterState({ select: (r) => r.location });
  const today = useStatus().data?.profile.today;
  const date = (at.search as { date?: string }).date;
  useEffect(() => {
    if (!today || !DAY_PAGES.has(at.pathname)) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || busy(document.activeElement)) return;
      const to = addDays(date ?? today, e.key === "ArrowLeft" ? -1 : 1);
      if (to > today) return;
      e.preventDefault();
      void navigate({ to: at.pathname, search: to === today ? {} : { date: to } });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [today, date, at.pathname, navigate]);
}
