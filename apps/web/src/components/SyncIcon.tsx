import { Check, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import s from "./SyncIcon.module.css";

/** How long the check stays after a sync, in ms. */
const DONE_MS = 1600;

/** The sync's mark: it turns while a sync runs, and becomes a check for a moment when it is done. */
export function SyncIcon({ running, size }: { running: boolean; size: number }) {
  const was = useRef(running);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (was.current === running) return;
    was.current = running;
    setDone(!running);
    if (running) return;
    const t = window.setTimeout(() => setDone(false), DONE_MS);
    return () => window.clearTimeout(t);
  }, [running]);
  return done ? (
    <Check key="done" size={size} strokeWidth={3} className={s.done} aria-hidden />
  ) : (
    <RefreshCw key="sync" size={size} strokeWidth={2} className={running ? s.turning : s.idle} aria-hidden />
  );
}
