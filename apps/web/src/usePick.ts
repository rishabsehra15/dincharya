import { useNavigate, useRouterState } from "@tanstack/react-router";
import { setPerson } from "./person.ts";
import { mayLeave } from "./route.tsx";

/** Pages that show the same thing for everyone. Forms are left, so no edit moves to another person. */
const SAME_PAGE = new Set(["/", "/week", "/sleep", "/heart", "/training", "/body", "/move", "/patterns"]);

/** Where a switch of person leads from a page: the same page and day where that exists, else their day. */
export function pageAfterSwitch(path: string, date?: string): { to: string; search: { date?: string } } {
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (!SAME_PAGE.has(p) && p !== "/together") return { to: "/", search: {} };
  return { to: p === "/together" ? "/" : p, search: date ? { date } : {} };
}

/** Shows another person, on the page and day that are on screen. */
export function usePick(): (id: string) => void {
  const navigate = useNavigate();
  const at = useRouterState({ select: (s) => s.location });
  return (id) => {
    // Changes that are not saved go with the person: the question is asked once, here.
    if (!mayLeave()) return;
    setPerson(id);
    const next = pageAfterSwitch(at.pathname, (at.search as { date?: string }).date);
    void navigate({ ...next, ignoreBlocker: true });
  };
}
