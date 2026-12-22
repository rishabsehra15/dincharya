/**
 * The clock a person lives by. A tracker notes with each reading how far its clock is from UTC,
 * so a day on a trip runs from midnight to midnight where the person was, not where they live.
 * Where no reading says it, the clock is that of the person's own time zone.
 */

import { type Epoch, zoneOffset } from "./time.ts";
import type { HrMinutes } from "./types.ts";

/** After the last reading the tracker's clock is taken to hold for this long, in seconds. */
const HOLD_S = 7 * 86_400;

/** The offset from UTC, in seconds, of the person's clock at a moment. */
export type Clock = (t: Epoch) => number;

/** A stretch of readings on one clock: its first and last moment, and the offset. */
interface Stretch {
  from: number;
  to: number;
  off: number;
}

/** The clock of a time zone, kept by the hour: an offset changes on the hour. */
function zoneClock(timeZone: string): Clock {
  const kept = new Map<number, number>();
  return (t) => {
    const h = Math.floor(t / 3600);
    let v = kept.get(h);
    if (v === undefined) {
      v = zoneOffset(h * 3600, timeZone);
      kept.set(h, v);
    }
    return v;
  };
}

/** The clock the tracker was on, from the offsets of its heart-rate minutes. */
export function trackerClock(hr: Pick<HrMinutes, "t" | "off">, timeZone: string): Clock {
  const home = zoneClock(timeZone);
  const seen: Stretch[] = [];
  for (let i = 0; i < hr.t.length; i++) {
    const t = hr.t[i] as number;
    const off = hr.off[i] as number;
    const last = seen.at(-1);
    if (last && last.off === off) last.to = t;
    else seen.push({ from: t, to: t, off });
  }
  // A source that gives no offset is stored with 0. When every reading says 0 and the person's
  // own zone never does, nothing was said.
  const only = seen.length === 1 ? seen[0] : undefined;
  if (only && only.off === 0 && home(only.from) !== 0 && home(only.to) !== 0) return home;
  return (t) => {
    // The last stretch that begins at or before this moment.
    let lo = 0;
    let hi = seen.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((seen[mid] as Stretch).from <= t) lo = mid + 1;
      else hi = mid;
    }
    const at = seen[lo - 1];
    const next = seen[lo];
    if (!at) return next && next.from - t <= HOLD_S && next.off !== home(next.from) ? next.off : home(t);
    if (t <= at.to) return at.off;
    // Between two clocks, on the way from one to the other: the nearer one.
    if (next) return t - at.to <= next.from - t ? at.off : next.off;
    // After the last reading: at home the zone's own clock, which may change to summer time.
    return at.off === home(at.to) || t - at.to > HOLD_S ? home(t) : at.off;
  };
}
