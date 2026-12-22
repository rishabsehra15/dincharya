import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { TITLES } from "./phone/tabs.ts";
import { session } from "./session.ts";

/**
 * What every route shares for a keyboard and a screen reader: a link past the bar, a document
 * title for the page on screen, the focus on the new page after a route change, and the question
 * that is asked before changes that are not saved are dropped.
 */

/** The site's name: the last part of every document title. */
export const SITE = "Dincharya";

/** The id of the main content of both frames: where the skip link goes. */
export const MAIN_ID = "main";

/**
 * The document title for a page: "Sleep - Health". `page` is the id of its route, which is its
 * path. A title holds the
 * page's name only: never a person's name, a date or a number.
 */
export function pageTitle(page: string | undefined, wide: boolean): string {
  const name = page === "/" && wide ? "Today" : TITLES[page ?? ""];
  return name ? `${name} - ${SITE}` : SITE;
}

/**
 * The id of the route whose page is drawn now. It changes in the same moment as the page does,
 * and stays the same when only the day or another part of the address changes.
 */
function usePage(): string | undefined {
  return useRouterState({ select: (s) => s.matches[s.matches.length - 1]?.routeId });
}

/** Keeps the document title on the page on screen. */
export function useRouteTitle(wide: boolean): void {
  const page = usePage();
  useEffect(() => {
    document.title = pageTitle(page, wide);
  }, [page, wide]);
}

/**
 * Moves the focus to the title of the page in `main`, now or once the page has one: a page that
 * waits for its data draws its title with the data. A person who has moved on to another control
 * in the meantime keeps the focus there. Returns the way to stop waiting.
 */
function landOnTitle(main: Element): () => void {
  const from = document.activeElement;
  const land = (): boolean => {
    const title = main.querySelector<HTMLElement>("h1");
    if (!title) return false;
    const at = document.activeElement;
    if (at && at !== document.body && at !== from && at.isConnected) return true;
    // A title of a page that sets no tabindex of its own gets one, or it could not take the focus.
    if (!title.hasAttribute("tabindex")) title.setAttribute("tabindex", "-1");
    // The page does not move: a new screen is at its top already, and the website keeps its place.
    title.focus({ preventScroll: true });
    return true;
  };
  if (land()) return () => {};
  const seen = new MutationObserver(() => {
    if (land()) seen.disconnect();
  });
  seen.observe(main, { childList: true, subtree: true });
  return () => seen.disconnect();
}

/**
 * After a route change the focus goes to the new page's title, so that a keyboard or a screen
 * reader is on the new content and not on the link that was used. Not on the first load, where
 * the browser's own start of the page is right.
 */
export function useRouteFocus(): void {
  const page = usePage();
  const last = useRef(page);
  useEffect(() => {
    const before = last.current;
    last.current = page;
    // The first page, and the moment before the router has one, are a load and not a change.
    if (before === undefined || before === page) return;
    const main = document.getElementById(MAIN_ID);
    return main ? landOnTitle(main) : undefined;
  }, [page]);
}

/** The first control of both frames: it moves the focus past the bar, to the content. */
export function SkipLink() {
  return (
    <a
      className="skip-link"
      href={`#${MAIN_ID}`}
      onClick={(e) => {
        // The focus is moved by hand, so that the address, which the router reads, stays as it is.
        e.preventDefault();
        document.getElementById(MAIN_ID)?.focus();
      }}
    >
      Skip to content
    </a>
  );
}

/** What the browser asks before changes that are not saved are dropped. */
export const LEAVE_QUESTION = "You have changes that are not saved. Leave without saving?";

/**
 * True when the page on screen may be left: it holds nothing that is not saved, or the person
 * said to leave without saving. Asked before a route change and before another person is shown.
 */
export function mayLeave(): boolean {
  return !session.unsaved() || window.confirm(LEAVE_QUESTION);
}
