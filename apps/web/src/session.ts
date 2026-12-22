import { useSyncExternalStore } from "react";

/**
 * What the app knows about the website's sign-in while a page is open: whether something was typed
 * that a reload would lose, and whether the sign-in ended while that was so.
 */

/** The forms (or lone fields) that were typed in. One stops counting when it leaves the page or is reset. */
const dirty = new Set<Element>();
/** The page on screen holds changes that no field was typed in for: a stepper, a dial, a choice. */
let unsaved = false;
let ended = false;
const listeners = new Set<() => void>();
const tell = () => {
  for (const l of listeners) l();
};

if (typeof document !== "undefined") {
  document.addEventListener(
    "input",
    (e) => {
      const field = e.target as (HTMLInputElement & Element) | null;
      // Picking a file is not typing: nothing of it is lost by a reload that the user cannot redo.
      if (!field || field.type === "file") return;
      dirty.add(field.form ?? field);
    },
    { capture: true },
  );
  document.addEventListener("reset", (e) => void dirty.delete(e.target as Element), { capture: true });
}

export const session = {
  /**
   * True while the page holds unsaved changes, or a form that was typed in is still on it. A saved form leaves the page (it is
   * drawn again from the saved values) or is reset; a write somewhere else does not clear it.
   */
  hasEdits(): boolean {
    if (unsaved) return true;
    for (const el of dirty) {
      if (el.isConnected) return true;
      dirty.delete(el);
    }
    return false;
  },
  /** The page on screen says whether it holds changes that are not saved. */
  setUnsaved(on: boolean): void {
    unsaved = on;
  },
  unsaved: () => unsaved,
  /** Forgets every edit; for a page that is left on purpose. */
  forgetEdits(): void {
    unsaved = false;
    dirty.clear();
  },
  signedOut: () => ended,
  setSignedOut(on: boolean): void {
    if (ended === on) return;
    ended = on;
    tell();
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

/** True while the sign-in has ended and the page was kept open to save what was typed. */
export function useSignedOut(): boolean {
  return useSyncExternalStore(session.subscribe, session.signedOut, () => false);
}
