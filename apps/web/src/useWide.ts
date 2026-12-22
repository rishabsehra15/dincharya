import { useSyncExternalStore } from "react";

/** From this width up the app is the detailed website view; below it, the phone app. */
export const WIDE_QUERY = "(min-width: 900px)";

function subscribe(onChange: () => void): () => void {
  const m = window.matchMedia?.(WIDE_QUERY);
  if (!m) return () => {};
  m.addEventListener("change", onChange);
  return () => m.removeEventListener("change", onChange);
}

/** Where the width cannot be asked (a test without a screen), the website view is assumed. */
const read = () => window.matchMedia?.(WIDE_QUERY).matches ?? true;

/** True on a screen wide enough for the website view. */
export function useWide(): boolean {
  return useSyncExternalStore(subscribe, read, () => true);
}
