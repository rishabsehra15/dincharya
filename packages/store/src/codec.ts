/**
 * Day buckets. A time series is kept as one row per UTC day: a flat JSON array of numbers. A day
 * of heart rate is then one row, not thousands, which keeps reads and writes far below the daily
 * row limits of a hosted SQLite.
 *
 * Times are written as seconds from the start of the day, which is short. That is exact for the
 * whole-second times the portal stores. A time that would not come back as the very same number
 * (a fraction of a second close to zero, for one) makes its whole bucket keep full times instead,
 * so what is read is always exactly what was written.
 */

export const DAY = 86_400;

/** The UTC day number of an epoch-second time. */
export const dayOf = (t: number): number => Math.floor(t / DAY);

export interface SampleRow {
  t: number;
  off: number;
  v: number;
  src: string;
}

export interface SpanRow {
  start: number;
  end: number;
  off: number;
  v: number;
  src: string;
}

export interface MinuteRow {
  t: number;
  off: number;
  bpm: number;
  n: number;
}

export type Kind = "sample" | "span" | "minute" | "raw";

/** Every kind of series a store can hold. */
export const KINDS: readonly Kind[] = ["sample", "span", "minute", "raw"];

/** How one kind of row sits in a bucket: its numbers in order, and which of them are times. */
export interface Shape<R> {
  kind: Kind;
  /** How many numbers a row takes. */
  stride: number;
  /** How many of them, from the first, are times. */
  times: number;
  /** The time a row is filed and ordered by. */
  key(r: R): number;
  /** What names a row among the rows of its source, where its time alone does not. */
  id?(r: R): number | string;
  pack(r: R, out: number[]): void;
  unpack(a: readonly number[], i: number, src: string): R;
}

export const SAMPLE: Shape<SampleRow> = {
  kind: "sample",
  stride: 3,
  times: 1,
  key: (r) => r.t,
  pack: (r, out) => void out.push(r.t, r.off, r.v),
  unpack: (a, i, src) => ({ t: a[i] as number, off: a[i + 1] as number, v: a[i + 2] as number, src }),
};

export const SPAN: Shape<SpanRow> = {
  kind: "span",
  stride: 4,
  times: 2,
  key: (r) => r.start,
  pack: (r, out) => void out.push(r.start, r.end, r.off, r.v),
  unpack: (a, i, src) => ({
    start: a[i] as number,
    end: a[i + 1] as number,
    off: a[i + 2] as number,
    v: a[i + 3] as number,
    src,
  }),
};

/**
 * A record of an interval type as its source wrote it. Two records of one source may start at the
 * same moment, so a record is named by its start and its end.
 */
export const RAW: Shape<SpanRow> = { ...SPAN, kind: "raw", id: (r) => `${r.start}|${r.end}` };

export const MINUTE: Shape<MinuteRow> = {
  kind: "minute",
  stride: 4,
  times: 1,
  key: (r) => r.t,
  pack: (r, out) => void out.push(r.t, r.off, r.bpm, r.n),
  unpack: (a, i) => ({
    t: a[i] as number,
    off: a[i + 1] as number,
    bpm: a[i + 2] as number,
    n: a[i + 3] as number,
  }),
};

/** The rows of one day, in time order, as the text a bucket row holds. */
export function encode<R>(shape: Shape<R>, day: number, rows: readonly R[]): string {
  const full: number[] = [];
  for (const r of rows) shape.pack(r, full);
  const base = day * DAY;
  const short = full.slice();
  for (let i = 0; i < full.length; i += shape.stride)
    for (let k = 0; k < shape.times; k++) {
      const t = full[i + k] as number;
      const rel = t - base;
      // The short form is used only when every time comes back as the same number.
      if (rel + base !== t) return JSON.stringify({ full });
      short[i + k] = rel;
    }
  return JSON.stringify(short);
}

/** The numbers a bucket row holds, with full times: `stride` numbers per row. */
export function numbers<R>(shape: Shape<R>, day: number, data: string): number[] {
  const parsed = JSON.parse(data) as number[] | { full: number[] };
  if (!Array.isArray(parsed)) return parsed.full;
  const base = day * DAY;
  for (let i = 0; i + shape.stride <= parsed.length; i += shape.stride)
    for (let k = 0; k < shape.times; k++) parsed[i + k] = (parsed[i + k] as number) + base;
  return parsed;
}

/** How many rows a bucket row holds, told from its text alone: nothing is parsed. */
export function rowCount<R>(shape: Shape<R>, data: string): number {
  let commas = 0;
  for (let i = data.indexOf(","); i !== -1; i = data.indexOf(",", i + 1)) commas++;
  return Math.floor((commas + 1) / shape.stride);
}

/** The rows a bucket row holds. */
export function decode<R>(shape: Shape<R>, day: number, src: string, data: string): R[] {
  const a = numbers(shape, day, data);
  const out: R[] = [];
  for (let i = 0; i + shape.stride <= a.length; i += shape.stride) out.push(shape.unpack(a, i, src));
  return out;
}
