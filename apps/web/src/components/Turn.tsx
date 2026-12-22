import { ChevronLeft, ChevronRight } from "lucide-react";
import s from "./Turn.module.css";

/** Turns a day or a week: back, on, and to now, in one glass capsule. */
export function Turn({
  label,
  before,
  after,
  now,
  atNow,
  onBefore,
  onAfter,
  onNow,
}: {
  label: string;
  before: string;
  after: string;
  now: string;
  /** Nothing comes after what is shown. */
  atNow: boolean;
  onBefore: () => void;
  onAfter: () => void;
  onNow: () => void;
}) {
  return (
    <div className={`${s.turn} glass`} role="group" aria-label={label}>
      <button type="button" onClick={onBefore} aria-label={before} title={before}>
        <ChevronLeft size={19} strokeWidth={2.25} aria-hidden />
      </button>
      <button type="button" onClick={onNow} disabled={atNow} className={s.now}>
        {now}
      </button>
      <button type="button" onClick={onAfter} disabled={atNow} aria-label={after} title={after}>
        <ChevronRight size={19} strokeWidth={2.25} aria-hidden />
      </button>
    </div>
  );
}
