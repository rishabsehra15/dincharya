const DAY_MS = 86_400_000;

const at = (d: string) => new Date(`${d}T12:00:00Z`);

export function addDays(d: string, n: number): string {
  return new Date(at(d).getTime() + n * DAY_MS).toISOString().slice(0, 10);
}

export function longDate(d: string): string {
  return at(d).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

export function shortDate(d: string): string {
  return at(d).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function dayMonth(d: string): string {
  return at(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function weekdayLetter(d: string): string {
  return at(d).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }).slice(0, 2);
}

export function dayOfMonth(d: string): string {
  return String(at(d).getUTCDate());
}

export function isWeekend(d: string): boolean {
  const w = at(d).getUTCDay();
  return w === 0 || w === 6;
}

export function relativeTime(epochS: number, offset = 0, now = Date.now()): string {
  const s = Math.round(now / 1000 - epochS);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  const p = clockParts(epochS, offset, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const time = `${p.hour}:${p.minute}`;
  return s < 86_400 ? `at ${time}` : `${p.day} ${p.month} ${time}`;
}

export function int(n: number): string {
  return Math.round(n).toLocaleString("en-GB");
}

/** A number with `d` decimals. A value that rounds to zero is written without a minus sign. */
export function fixed(n: number, d: number): string {
  const text = n.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
  return /^-0(\.0*)?$/.test(text) ? text.slice(1) : text;
}

/** A difference with its sign. One that rounds to zero has none. */
export function signed(n: number, d: number): string {
  const text = fixed(Math.abs(n), d);
  if (/^0(\.0*)?$/.test(text)) return text;
  return `${n >= 0 ? "+" : "-"}${text}`;
}

/** "1 step", "1,234 steps": a whole number of things, in the singular for one. */
export function count(n: number, one: string, many: string = `${one}s`): string {
  return `${int(n)} ${Math.round(n) === 1 ? one : many}`;
}

export function hm(minutes: number): string {
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")}` : `${m} min`;
}

/** The state of a person's Google connection in a few words: the same on every surface that names it. */
export const GOOGLE_NOT_CONNECTED = "Google not connected";

/** A login that ends is announced this long before its end, so that no day of data is missed. */
const LOGIN_NOTICE_S = 48 * 3600;

/**
 * What to settle about a person's Google login, in a few words, or null: it is gone, or Google
 * ends it within two days. A login without an end never gives a notice.
 */
export function googleNotice(
  login: { connected: boolean; endsAt: number | null | undefined },
  now = Date.now() / 1000,
): string | null {
  if (!login.connected) return GOOGLE_NOT_CONNECTED;
  if (login.endsAt === null || login.endsAt === undefined) return null;
  const left = login.endsAt - now;
  if (left > LOGIN_NOTICE_S) return null;
  const hours = Math.floor(left / 3600);
  if (hours < 1) return "Google login ends within the hour";
  return `Google login ends in ${hours < 24 ? `${hours} h` : count(Math.floor(hours / 24), "day")}`;
}

/**
 * The parts of a moment on the person's own clock, `offset` seconds from UTC, each as the text
 * that `options` asks for. The browser's clock plays no part: it may be somewhere else.
 */
function clockParts(
  epochS: number,
  offset: number,
  options: Intl.DateTimeFormatOptions,
): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).formatToParts(
    (epochS + offset) * 1000,
  );
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/**
 * How fresh the data on screen is: the end of the last sync, on the clock of the
 * person. "Data to 09:13" for a sync of the day that is `today` there, "Data to Tue 1 Dec, 21:40"
 * for a day before it, "Data to 1 Dec 2025" for another year. Null while no sync has finished.
 */
export function dataAge(finishedAt: number | null | undefined, today: string, offset = 0): string | null {
  if (finishedAt === null || finishedAt === undefined) return null;
  const n = clockParts(finishedAt, offset, { year: "numeric", month: "2-digit", day: "2-digit" });
  const p = clockParts(finishedAt, offset, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const time = `${p.hour}:${p.minute}`;
  if (`${n.year}-${n.month}-${n.day}` === today) return `Data to ${time}`;
  if (n.year !== today.slice(0, 4)) return `Data to ${p.day} ${p.month} ${n.year}`;
  return `Data to ${p.weekday} ${p.day} ${p.month}, ${time}`;
}

/**
 * How many data types the last sync did not read. The portal names a failure by its data type;
 * the totals of a type fail under the type's name with " totals" after it, and are that same type.
 */
export function failedTypes(errors: Record<string, string> | undefined): number {
  return new Set(Object.keys(errors ?? {}).map((k) => k.replace(/ totals$/, ""))).size;
}

/** A sync that did not read every data type, in a few words: the same on the bar and on the phone Home. */
export function syncFailed(types: number): string {
  return `Sync failed: ${types} data ${types === 1 ? "type" : "types"}`;
}

/**
 * What stands where a score would be. On the day itself the score is still to come; a day that
 * is over has none, and "yet" would promise one.
 */
export function noScore(isToday: boolean): string {
  return isToday ? "Not yet" : "No score";
}

export function pubmedUrl(ref: string): string | null {
  const m = /^PMID (\d+)$/.exec(ref);
  if (m) return `https://pubmed.ncbi.nlm.nih.gov/${m[1]}/`;
  const d = /^DOI (.+)$/.exec(ref);
  if (d) return `https://doi.org/${d[1]}`;
  return /^https:\/\//.test(ref) ? ref : null;
}

/** The space that a line does not break at. */
const NBSP = "\u00a0";

/** Keeps a number with its unit on one line ("7 h 01", "4.5 bpm") in a sentence that may wrap. */
export function whole(text: string): string {
  return text
    .replace(/(\d) h (\d\d)\b/g, `$1${NBSP}h${NBSP}$2`)
    .replace(/(\d) (?=(?:h|min|bpm|kg|ms)\b)/g, `$1${NBSP}`);
}

/** Google's names for the kinds of data, in plain words. */
const KIND: Record<string, string> = {
  "heart-rate-variability": "heart-rate variability",
  "body-fat": "body fat",
  exercise: "workouts",
  "daily-resting-heart-rate": "resting heart rate",
  "daily-heart-rate-variability": "nightly heart-rate variability",
  "daily-respiratory-rate": "breathing rate",
  "daily-oxygen-saturation": "blood oxygen",
  "daily-sleep-temperature-derivations": "skin temperature",
  "daily-vo2-max": "cardio fitness",
  "daily-heart-rate-zones": "heart-rate zones",
  "heart-rate": "heart rate",
  "distance totals": "daily distance",
  "active-zone-minutes totals": "zone minutes",
};
export const kindName = (key: string): string => KIND[key] ?? key.replaceAll("-", " ");
