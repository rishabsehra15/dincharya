/** Dates are local calendar dates as "YYYY-MM-DD"; instants are epoch seconds (UTC). */

export type Epoch = number;
export type IsoDate = string;

export const MIN = 60;
export const HOUR = 3600;
export const DAY = 86_400;

/** Local calendar date of `t` for a person whose UTC offset at that moment is `off` seconds. */
export function localDate(t: Epoch, off: number): IsoDate {
  return new Date((t + off) * 1000).toISOString().slice(0, 10);
}

/** Minutes after local midnight, 0-1439.x */
export function localMinute(t: Epoch, off: number): number {
  return ((((t + off) % DAY) + DAY) % DAY) / MIN;
}

export function dateEpoch(d: IsoDate): Epoch {
  return Date.parse(`${d}T00:00:00Z`) / 1000;
}

export function addDays(d: IsoDate, n: number): IsoDate {
  return new Date((dateEpoch(d) + n * DAY) * 1000).toISOString().slice(0, 10);
}

export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((dateEpoch(b) - dateEpoch(a)) / DAY);
}

/** The earlier and the later of two ISO dates (they sort as text). */
export function earlier(a: IsoDate, b: IsoDate): IsoDate {
  return a.localeCompare(b) <= 0 ? a : b;
}

export function later(a: IsoDate, b: IsoDate): IsoDate {
  return a.localeCompare(b) >= 0 ? a : b;
}

/** 0 = Monday ... 6 = Sunday. */
export function weekday(d: IsoDate): number {
  return (new Date(dateEpoch(d) * 1000).getUTCDay() + 6) % 7;
}

/** Monday of the week containing `d`. */
export function weekStart(d: IsoDate): IsoDate {
  return addDays(d, -weekday(d));
}

/** Dates from `start` to `end`, both included. */
export function dateRange(start: IsoDate, end: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** "07:30" for 450 minutes after midnight; wraps past 24 h. */
export function clock(minutes: number): string {
  const m = Math.round(((minutes % 1440) + 1440) % 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** "7 h 26 min" */
export function duration(minutes: number): string {
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`;
}

/** UTC offset in seconds of `timeZone` at instant `t`, for data that carries none. */
export function zoneOffset(t: Epoch, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(t * 1000));
  const get = (k: string) => Number(parts.find((p) => p.type === k)?.value);
  const local =
    Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) / 1000;
  return Math.round((local - t) / 60) * 60;
}

/** Today's local date in `timeZone`. */
export function todayIn(timeZone: string, now: Epoch = Date.now() / 1000): IsoDate {
  return localDate(now, zoneOffset(now, timeZone));
}
