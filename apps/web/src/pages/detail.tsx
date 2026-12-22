import type { Interval } from "@dincharya/engine";
import type { ReactNode } from "react";
import d from "./detail.module.css";

/** The longest and the shortest stem, in pixels. */
const STEM_MAX = 36;
const STEM_MIN = 5;

/**
 * Dincharya's number and a tracker's own number for the same thing, drawn, each beside its own
 * mark. Dincharya's is the dot; the tracker's is the grey ring, joined to the dot by a stem as long
 * as the gap: to the right when the tracker says more, to the left when it says less. `span` is
 * the largest gap and is the same for every picture of one number, so gaps can be compared from
 * row to row. A ring round the dot means the two are the same.
 */
export function Versus({
  portal,
  gap,
  span,
  unit,
  by,
}: {
  /** Dincharya's number, as the page shows it. */
  portal: number;
  /** The tracker's number minus Dincharya's. */
  gap: number;
  span: number;
  unit: string;
  /** The tracker, for the picture's name. */
  by: string;
}) {
  const device = portal + gap;
  const share = Math.min(1, Math.abs(gap) / span);
  const own = <span className={d.vsDevice}>{device}</span>;
  const ours = <b className={d.vsPortal}>{portal}</b>;
  const marks = [
    <i key="dot" className={d.vsDot} data-around={gap === 0 || undefined} />,
    gap !== 0 && (
      <i key="stem" className={d.vsStem} style={{ width: Math.max(STEM_MIN, share * STEM_MAX) }} />
    ),
    gap !== 0 && <i key="ring" className={d.vsRing} />,
  ];
  return (
    <span className={d.versus} role="img" aria-label={`Dincharya ${portal} ${unit}, ${by} ${device} ${unit}`}>
      {gap < 0 ? own : ours}
      <span className={d.vsMarks}>{gap < 0 ? marks.reverse() : marks}</span>
      {gap < 0 ? ours : own}
    </span>
  );
}

/** What the two marks of a `Versus` picture are, for a legend. */
export function VersusKey({ device }: { device: string }) {
  return (
    <ul className={d.vsKey}>
      <li>
        <i className={d.keyDot} /> Dincharya
      </li>
      <li>
        <i className={d.keyRing} /> {device}
      </li>
    </ul>
  );
}

/** How far from the middle of its track the scale of a whisker reaches, in percent; the rest is room for the dot. */
const WHISKER_REACH = 46;

/**
 * A difference with its 95% interval, drawn: the interval is a line, the difference a dot on it,
 * and zero is the mark in the middle of the track. An interval that crosses the mark includes
 * zero. `interval.span` is the scale to each side of zero and is the same for every picture of
 * one unit, so the rows of a unit can be compared. A result that held up is drawn in ink, any
 * other in grey. The numbers stand beside the picture, so the picture itself is not read out.
 */
export function Whisker({ interval, held }: { interval: Interval; held: boolean }) {
  const { diff, lo, hi, span } = interval;
  const at = (v: number) => 50 + (v / span) * WHISKER_REACH;
  return (
    <span className={d.whisker} data-held={held || undefined} aria-hidden="true">
      <i data-part="zero" style={{ left: "50%" }} />
      <i data-part="line" style={{ left: `${at(lo)}%`, width: `${((hi - lo) / span) * WHISKER_REACH}%` }} />
      <i data-part="dot" style={{ left: `${at(diff)}%` }} />
    </span>
  );
}

/** The control under a folded list: it shows the rest, or folds it again. */
export function Fold({
  open,
  onClick,
  children,
}: {
  /** Set for a control that also folds the list again. */
  open?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className={d.fold} onClick={onClick} aria-expanded={open}>
      {children}
    </button>
  );
}
