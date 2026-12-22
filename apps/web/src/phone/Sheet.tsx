import { X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import s from "./Sheet.module.css";
import { rubber } from "./useSwipe.ts";

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true;

/**
 * A sheet that rises from the bottom edge of a phone, or opens in the middle of a wide screen. It holds the focus while it is open,
 * closes on Escape, on its Close button and on a tap outside, and gives the focus back.
 */
export function Sheet({
  title,
  onClose,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  /** Room for a table on a wide screen. */
  wide?: boolean | undefined;
  children: ReactNode;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);

  // The sheet slides away before it is removed, unless motion is reduced.
  const close = useCallback(() => {
    if (reduced()) return onClose();
    setClosing(true);
    window.setTimeout(onClose, 180);
  }, [onClose]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    document.documentElement.setAttribute("data-sheet", "");
    return () => {
      document.documentElement.removeAttribute("data-sheet");
      before?.focus?.();
    };
  }, []);

  // A finger on the head pulls the sheet down to close it; pulled up, it gives way like a band.
  const drag = useRef<{ y: number; at: number } | null>(null);
  const place = (dy: number | null) => {
    const el = panel.current;
    if (!el) return;
    el.style.transition = dy === null ? "translate 420ms var(--spring)" : "none";
    el.style.translate = dy === null ? "" : `0 ${dy.toFixed(1)}px`;
  };
  const pulls = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" || (e.target as Element).closest("button")) return;
      drag.current = { y: e.clientY, at: e.timeStamp };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dy = e.clientY - d.y;
      place(dy > 0 ? dy : rubber(dy, 40));
    },
    onPointerUp: (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      const dy = e.clientY - d.y;
      // Far enough, or a quick flick.
      if (dy > 110 || (dy > 30 && dy / Math.max(1, e.timeStamp - d.at) > 0.6)) close();
      else place(null);
    },
    onPointerCancel: () => {
      drag.current = null;
      place(null);
    },
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return e.preventDefault();
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === panel.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && at === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: a tap on the dimmed screen closes the sheet; Escape and the Close button do the same from the keyboard
    // biome-ignore lint/a11y/useKeyWithClickEvents: see above
    <div
      className={s.scrim}
      data-closing={closing || undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={panel}
        className={s.sheet}
        data-wide={wide || undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        onKeyDown={onKey}
      >
        <div className={s.head} {...pulls}>
          <h2 id={id}>{title}</h2>
          <button type="button" className={s.close} onClick={close} aria-label="Close">
            <X size={18} strokeWidth={2.5} aria-hidden />
          </button>
        </div>
        <div className={s.body}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}
