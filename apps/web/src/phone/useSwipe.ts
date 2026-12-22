import { type TouchEvent, useRef } from "react";

/** How far a finger goes before it is a swipe, and how close to the screen's edge it may start. */
const FAR = 64;
const EDGE = 28;
/** The page follows the finger by this share of its way. */
const FOLLOW = 0.5;

/** Past the last day the page gives way less and less, as a band that is pulled. */
export const rubber = (dx: number, room: number): number =>
  Math.sign(dx) * (1 - 1 / ((Math.abs(dx) * 0.55) / room + 1)) * room;

/**
 * A swipe to the side turns the day, as the pages of a diary: to the right for the day before.
 * The page follows the finger; where there is no day to turn to, it pulls back like a band. What
 * moves sideways itself (the day strip, the line of the day, a wide table) keeps its finger, and
 * so does the browser's own swipe from the edge of the screen.
 */
export function useSwipe(turn: (days: -1 | 1) => void, can: (days: -1 | 1) => boolean) {
  const from = useRef<{ x: number; y: number; sideways: boolean | null } | null>(null);
  const place = (el: HTMLElement, dx: number | null) => {
    el.style.transition = dx === null ? "translate 420ms var(--spring)" : "none";
    el.style.translate = dx === null ? "" : `${dx.toFixed(1)}px`;
  };
  return {
    style: { touchAction: "pan-y" } as const,
    onTouchStart: (e: TouchEvent<HTMLElement>) => {
      const t = e.touches[0];
      // A second finger ends the swipe: the page goes back to its place.
      if (from.current) place(e.currentTarget, null);
      // What is touched in a sheet reaches the page too, though it is not in it.
      const own =
        !e.currentTarget.contains(e.target as Node) ||
        (e.target as Element).closest?.('[role="slider"], nav, table, input, select, svg[tabindex]');
      const edge = !t || t.clientX < EDGE || t.clientX > window.innerWidth - EDGE;
      from.current =
        e.touches.length === 1 && t && !own && !edge ? { x: t.clientX, y: t.clientY, sideways: null } : null;
    },
    onTouchMove: (e: TouchEvent<HTMLElement>) => {
      const a = from.current;
      const t = e.touches[0];
      if (!a || !t) return;
      const dx = t.clientX - a.x;
      const dy = t.clientY - a.y;
      // The first few pixels say whether the finger turns the day or scrolls the page.
      if (a.sideways === null && Math.hypot(dx, dy) > 10) a.sideways = Math.abs(dx) > 1.5 * Math.abs(dy);
      if (!a.sideways) return;
      place(e.currentTarget, can(dx > 0 ? -1 : 1) ? dx * FOLLOW : rubber(dx, 90));
    },
    onTouchEnd: (e: TouchEvent<HTMLElement>) => {
      const a = from.current;
      const b = e.changedTouches[0];
      from.current = null;
      if (!a) return;
      place(e.currentTarget, null);
      if (!b) return;
      const dx = b.clientX - a.x;
      const days = dx > 0 ? -1 : 1;
      if (Math.abs(dx) > FAR && Math.abs(dx) > 2 * Math.abs(b.clientY - a.y) && can(days)) turn(days);
    },
    onTouchCancel: (e: TouchEvent<HTMLElement>) => {
      from.current = null;
      place(e.currentTarget, null);
    },
  };
}
