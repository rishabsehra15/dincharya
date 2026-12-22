/**
 * The words that every page shares, so that one thing is said in one way everywhere.
 */

/**
 * A wait that is a count: what there is against what is needed, "5 of 14 nights so far". The unit
 * is the plural noun of what is counted ("nights", "weigh-ins", "days").
 */
export function waitText(have: number, need: number, unit: string): string {
  return `${Math.max(0, Math.min(have, need))} of ${need} ${unit} so far`;
}

/** A wait with the name of what waits before it: "Score: 3 of 7 nights so far". */
export function waitOf(what: string, have: number, need: number, unit: string): string {
  return `${what}: ${waitText(have, need, unit)}`;
}

/** A range that does not exist yet, where there is no count to give. */
export const RANGE_FORMING = "Range still forming";

/** "1 night", "2 nights". The plural is the word with an "s" unless it is given. */
export function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A length of time from minutes: "6 h 42", and "43 min" under an hour. Never decimal hours. */
export function hm(minutes: number): string {
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")}` : `${m} min`;
}

/** The same from hours: 6.3 is "6 h 18". */
export function hoursText(hours: number): string {
  return hm(hours * 60);
}

/** A need or a target that is set in hours: "8 h", and "7 h 30" when it is not a whole number of hours. */
export function targetHours(hours: number): string {
  return Number.isInteger(hours) ? `${hours} h` : hoursText(hours);
}
