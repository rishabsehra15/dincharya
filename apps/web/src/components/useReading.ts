import { type FocusEvent, type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";

/**
 * Reads a picture of `n` columns one at a time: with a pointer over it, a finger on it, or the
 * arrow keys. `at` is the column that is read. The handlers go on the picture itself, which also
 * needs a tab stop.
 */
export function useReading(n: number, columnAt: (x: number, width: number) => number) {
  const [at, setAt] = useState<number | null>(null);
  const el = useRef<Element | null>(null);
  const clamp = (i: number) => Math.max(0, Math.min(n - 1, i));
  // A finger leaves the screen after every tap, so what it read stays until a tap elsewhere.
  useEffect(() => {
    if (at === null) return;
    const away = (e: globalThis.PointerEvent) => {
      if (!el.current?.contains(e.target as Node)) setAt(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [at]);
  const read = (e: PointerEvent<Element>) => {
    el.current = e.currentTarget;
    const box = e.currentTarget.getBoundingClientRect();
    if (n) setAt(clamp(columnAt(e.clientX - box.left, box.width)));
  };
  return {
    at: at === null || at >= n ? null : at,
    handlers: {
      onPointerMove: read,
      onPointerDown: read,
      onPointerLeave: (e: PointerEvent) => {
        if (e.pointerType === "mouse") setAt(null);
      },
      onBlur: (_: FocusEvent) => setAt(null),
      onKeyDown: (e: KeyboardEvent) => {
        el.current = e.currentTarget;
        const now = at ?? n;
        const next = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: 0, End: n - 1 }[e.key];
        if (e.key === "Escape") setAt(null);
        else if (next === undefined) return;
        else setAt(clamp(next));
        e.preventDefault();
        // The arrow keys also turn the day on the page around it: here they read the picture.
        e.stopPropagation();
      },
    },
  };
}
