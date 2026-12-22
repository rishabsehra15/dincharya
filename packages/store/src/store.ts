/**
 * The portal's store for one person, on any synchronous SQLite (see sql.ts).
 *
 * Raw data stays as the API sent it (points as JSON, numbers as rows), so every derived number can
 * be recomputed when a method changes. Dense time series (samples, spans, heart-rate minutes) are
 * kept in day buckets (see codec.ts); the rest is one row per item.
 */

import {
  DAY,
  dayOf,
  decode,
  encode,
  KINDS,
  type Kind,
  MINUTE,
  type MinuteRow,
  numbers,
  RAW,
  rowCount,
  SAMPLE,
  type SampleRow,
  type Shape,
  SPAN,
  type SpanRow,
} from "./codec.ts";
import type { Sql } from "./sql.ts";

export const SCHEMA_VERSION = 2;

// The key of `series` has the day before the source: a read of some days of one series then
// visits only those days' rows, whether it asks for one source or for all.
const seriesTable = (name: string) =>
  `CREATE TABLE IF NOT EXISTS ${name}(kind TEXT NOT NULL, dtype TEXT NOT NULL, day INTEGER NOT NULL, src TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(kind, dtype, day, src)) WITHOUT ROWID`;

const SCHEMA = [
  seriesTable("series"),
  `CREATE TABLE IF NOT EXISTS points(dtype TEXT NOT NULL, key TEXT NOT NULL, ts INTEGER NOT NULL, src TEXT NOT NULL, json TEXT NOT NULL,
  PRIMARY KEY(dtype, key)) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS points_ts ON points(dtype, ts)",
  "CREATE TABLE IF NOT EXISTS rollups(dtype TEXT NOT NULL, date TEXT NOT NULL, v REAL NOT NULL, PRIMARY KEY(dtype, date)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS sync_state(dtype TEXT PRIMARY KEY, synced_to INTEGER NOT NULL, last_run INTEGER, last_error TEXT)",
  "CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, json TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, kind TEXT NOT NULL, date TEXT NOT NULL, json TEXT NOT NULL)",
];

/** The tables of schema 1, where every sample, span and heart-rate minute was a row of its own. */
const V1_TABLES = ["samples", "spans", "hr_minute"];

/** Per-minute heart rate as columns: the same index in each array is one minute. */
export interface MinuteColumns {
  readonly length: number;
  readonly t: Float64Array;
  /** UTC offset in whole seconds. */
  readonly off: Int32Array;
  readonly bpm: Float64Array;
  /** How many samples the minute had. */
  readonly n: Int32Array;
}

export interface PointRow {
  key: string;
  ts: number;
  src: string;
  json: unknown;
}

export interface SyncState {
  dtype: string;
  synced_to: number;
  last_run: number | null;
  last_error: string | null;
}

export interface RecordRow {
  id: string;
  kind: string;
  date: string;
  json: unknown;
}

/** The read of the buckets of one series in a range of days, of every source or of one. */
export function bucketRangeQuery(oneSource: boolean): string {
  return `SELECT src, day, data FROM series WHERE kind = ? AND dtype = ? AND day >= ? AND day <= ?${oneSource ? " AND src = ?" : ""} ORDER BY day, src`;
}

/** True when this database already holds a person's store (any schema version). */
export function hasStore(sql: Sql): boolean {
  return sql.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'kv'").length > 0;
}

/** Day numbers a time range [start, end) touches, with open ends cut to a range SQLite can compare. */
function dayRange(start: number, end: number): [number, number] {
  const lo = start === -Infinity ? -1e7 : dayOf(start);
  const hi = end === Infinity ? 1e7 : dayOf(end);
  return [lo, hi];
}

export class Store {
  private depth = 0;

  constructor(private readonly sql: Sql) {
    const tables = new Set(
      sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name),
    );
    if (V1_TABLES.some((t) => tables.has(t))) {
      this.migrateV1(tables);
      sql.vacuum?.();
      return;
    }
    if (tables.has("kv")) {
      const found = this.get<number>("schema");
      if (found !== null && found > SCHEMA_VERSION)
        throw new Error(
          `This database has schema ${found}; this version of Dincharya reads up to ${SCHEMA_VERSION}.`,
        );
    }
    if (!SCHEMA_TABLES.every((t) => tables.has(t))) for (const q of SCHEMA) sql.run(q);
    // The layout is checked on its own: a file can lack a table and still hold the first layout.
    if (this.hasFirstLayout()) {
      this.rebuildSeries();
      sql.vacuum?.();
    }
    if (this.get<number>("schema") !== SCHEMA_VERSION) this.set("schema", SCHEMA_VERSION);
  }

  /**
   * True for a `series` table as the first cut of schema 2 made it: the source before the day in
   * its key, and a span kept as its start and its length.
   */
  private hasFirstLayout(): boolean {
    const made = this.sql.all<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'series'",
    )[0]?.sql;
    return /PRIMARY\s+KEY\s*\(\s*kind\s*,\s*dtype\s*,\s*src\s*,\s*day\s*\)/i.test(made ?? "");
  }

  /**
   * Moves a `series` table of the first layout into the layout of now, in one transaction: the
   * day before the source in the key, and a span with its end. If anything fails the table stays
   * as it was.
   */
  private rebuildSeries(): void {
    const sql = this.sql;
    this.tx(() => {
      sql.run(seriesTable("series_next"));
      const old = sql.all<{ kind: Kind; dtype: string; src: string; day: number; data: string }>(
        "SELECT kind, dtype, src, day, data FROM series ORDER BY kind, dtype, day, src",
      );
      for (const b of old) {
        let data = b.data;
        if (b.kind === SPAN.kind) {
          // The first layout held (start, length); the rows are read with that meaning and
          // written again as they are held now.
          const a = JSON.parse(b.data) as number[];
          const base = b.day * DAY;
          const rows: SpanRow[] = [];
          for (let i = 0; i + 4 <= a.length; i += 4) {
            const start = (a[i] as number) + base;
            rows.push({
              start,
              end: start + (a[i + 1] as number),
              off: a[i + 2] as number,
              v: a[i + 3] as number,
              src: b.src,
            });
          }
          data = encode(SPAN, b.day, rows);
        }
        sql.run(
          "INSERT INTO series_next(kind, dtype, day, src, data) VALUES(?, ?, ?, ?, ?)",
          b.kind,
          b.dtype,
          b.day,
          b.src,
          data,
        );
      }
      sql.run("DROP TABLE series");
      sql.run("ALTER TABLE series_next RENAME TO series");
    });
  }

  /**
   * Schema 1 to 2, in one transaction: every sample, span and heart-rate minute moves into its day
   * bucket and the old tables go. If anything fails the database stays as it was.
   */
  private migrateV1(tables: Set<string>): void {
    const sql = this.sql;
    this.tx(() => {
      for (const q of SCHEMA) sql.run(q);
      const move = <R>(shape: Shape<R>, dtype: string, src: string, rows: R[]) => {
        let day = Number.NaN;
        let bucket: R[] = [];
        const flush = () => {
          if (bucket.length) this.writeBucket(shape, dtype, src, day, bucket);
          bucket = [];
        };
        for (const r of rows) {
          const d = dayOf(shape.key(r));
          if (d !== day) {
            flush();
            day = d;
          }
          bucket.push(r);
        }
        flush();
      };
      if (tables.has("samples"))
        for (const { dtype, src } of sql.all<{ dtype: string; src: string }>(
          "SELECT DISTINCT dtype, src FROM samples",
        ))
          move(
            SAMPLE,
            dtype,
            src,
            sql.all<SampleRow>(
              "SELECT t, off, v, ? AS src FROM samples WHERE dtype = ? AND src = ? ORDER BY t",
              src,
              dtype,
              src,
            ),
          );
      if (tables.has("spans"))
        for (const { dtype, src } of sql.all<{ dtype: string; src: string }>(
          "SELECT DISTINCT dtype, src FROM spans",
        ))
          move(
            SPAN,
            dtype,
            src,
            sql.all<SpanRow>(
              'SELECT start, "end", off, v, ? AS src FROM spans WHERE dtype = ? AND src = ? ORDER BY start',
              src,
              dtype,
              src,
            ),
          );
      if (tables.has("hr_minute"))
        move(MINUTE, MINUTE_TYPE, "", sql.all<MinuteRow>("SELECT t, off, bpm, n FROM hr_minute ORDER BY t"));
      for (const t of V1_TABLES) if (tables.has(t)) sql.run(`DROP TABLE ${t}`);
      this.set("schema", SCHEMA_VERSION);
    });
  }

  close(): void {
    this.sql.close?.();
  }

  /** Runs `fn` in one transaction. A call inside another joins it. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.depth++;
    try {
      return this.sql.tx(fn);
    } finally {
      this.depth--;
    }
  }

  // ---- day buckets ---------------------------------------------------------------------------

  private writeBucket<R>(shape: Shape<R>, dtype: string, src: string, day: number, rows: readonly R[]): void {
    if (rows.length === 0)
      this.sql.run(
        "DELETE FROM series WHERE kind = ? AND dtype = ? AND src = ? AND day = ?",
        shape.kind,
        dtype,
        src,
        day,
      );
    else
      this.sql.run(
        "INSERT OR REPLACE INTO series(kind, dtype, src, day, data) VALUES(?, ?, ?, ?, ?)",
        shape.kind,
        dtype,
        src,
        day,
        encode(shape, day, rows),
      );
  }

  private readBuckets<R>(
    shape: Shape<R>,
    dtype: string,
    lo: number,
    hi: number,
    src?: string,
  ): Array<{ src: string; day: number; rows: R[] }> {
    const q = bucketRangeQuery(src !== undefined);
    const args: unknown[] = [shape.kind, dtype, lo, hi];
    if (src !== undefined) args.push(src);
    return this.sql
      .all<{ src: string; day: number; data: string }>(q, ...args)
      .map((b) => ({ src: b.src, day: b.day, rows: decode(shape, b.day, b.src, b.data) }));
  }

  /** Rows with their time in [start, end), in time order. */
  private read<R>(shape: Shape<R>, dtype: string, start: number, end: number, src?: string): R[] {
    const [lo, hi] = dayRange(start, end);
    const out: R[] = [];
    for (const b of this.readBuckets(shape, dtype, lo, hi, src))
      for (const r of b.rows) {
        const k = shape.key(r);
        if (k >= start && k < end) out.push(r);
      }
    return out.sort((a, b) => shape.key(a) - shape.key(b));
  }

  /**
   * Puts `rows` into their buckets; a row replaces the one of the same source and name (its time,
   * or what the shape names it by). With `drop`, stored rows go first: those filed in
   * [drop.start, drop.end) for which `drop.if` holds.
   */
  private write<R>(
    shape: Shape<R>,
    dtype: string,
    rows: ReadonlyArray<R & { src?: string }>,
    drop?: { start: number; end: number; if: (row: R, src: string) => boolean },
  ): void {
    if (rows.length === 0 && !drop) return;
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (const r of rows) {
      const d = dayOf(shape.key(r));
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    if (drop && drop.end > drop.start) {
      const [a, b] = dayRange(drop.start, drop.end);
      lo = Math.min(lo, a);
      hi = Math.max(hi, b);
    }
    if (lo > hi) return;
    const nameOf = shape.id ?? shape.key;
    this.tx(() => {
      // Bucket key to its rows by name; only buckets that change are written back.
      const buckets = new Map<
        string,
        { src: string; day: number; rows: Map<number | string, R>; dirty: boolean }
      >();
      for (const b of this.readBuckets(shape, dtype, lo, hi))
        buckets.set(`${b.day}|${b.src}`, {
          src: b.src,
          day: b.day,
          rows: new Map(b.rows.map((r) => [nameOf(r), r])),
          dirty: false,
        });
      if (drop)
        for (const b of buckets.values())
          for (const [name, row] of b.rows) {
            const k = shape.key(row);
            if (k >= drop.start && k < drop.end && drop.if(row, b.src)) {
              b.rows.delete(name);
              b.dirty = true;
            }
          }
      for (const r of rows) {
        const k = shape.key(r);
        const src = r.src ?? "";
        const id = `${dayOf(k)}|${src}`;
        let b = buckets.get(id);
        if (!b) {
          b = { src, day: dayOf(k), rows: new Map(), dirty: true };
          buckets.set(id, b);
        }
        b.rows.set(nameOf(r), r);
        b.dirty = true;
      }
      for (const b of buckets.values())
        if (b.dirty)
          this.writeBucket(
            shape,
            dtype,
            b.src,
            b.day,
            // By time, then by name: the text of a bucket does not depend on the order its rows came in.
            [...b.rows.entries()]
              .sort(([nx, x], [ny, y]) => shape.key(x) - shape.key(y) || (nx < ny ? -1 : 1))
              .map(([, row]) => row),
          );
    });
  }

  // ---- samples -------------------------------------------------------------------------------

  putSamples(dtype: string, rows: readonly SampleRow[]): void {
    this.write(SAMPLE, dtype, rows.filter(finite));
  }

  samples(dtype: string, start = -Infinity, end = Infinity, src?: string): SampleRow[] {
    return this.read(SAMPLE, dtype, start, end, src).sort((a, b) => a.t - b.t || a.src.localeCompare(b.src));
  }

  /**
   * Replaces every sample of one source in [start, end) with `rows`: a reconciled stream is a whole.
   * With no source, the samples of every source go.
   */
  replaceSamples(
    dtype: string,
    src: string | null,
    start: number,
    end: number,
    rows: readonly SampleRow[],
  ): void {
    this.write(SAMPLE, dtype, rows.filter(finite), {
      start,
      end,
      if: (_row, from) => src === null || from === src,
    });
  }

  // ---- spans ---------------------------------------------------------------------------------

  putSpans(dtype: string, rows: readonly SpanRow[]): void {
    this.write(SPAN, dtype, rows.filter(finite));
  }

  /**
   * Replaces every span of `dtype` that starts inside [start, end) with `rows`: the reconciled
   * stream is a whole. With `only`, the stored spans that go are those it holds for.
   */
  replaceSpans(
    dtype: string,
    start: number,
    end: number,
    rows: readonly SpanRow[],
    only: (row: SpanRow) => boolean = () => true,
  ): void {
    this.write(SPAN, dtype, rows.filter(finite), { start, end, if: only });
  }

  spans(dtype: string, start = -Infinity, end = Infinity): SpanRow[] {
    return this.read(SPAN, dtype, start, end).sort((a, b) => a.start - b.start || a.src.localeCompare(b.src));
  }

  // ---- raw records ---------------------------------------------------------------------------

  /**
   * Keeps the records of an interval type as their sources wrote them. A record is named by its
   * source, its start and its end. The stored records that start in [start, end) become exactly
   * the `rows` that start in it. A row that starts outside is not taken: it belongs to the window
   * it starts in, and the stored record of its name stays as that window left it.
   */
  replaceRaw(dtype: string, start: number, end: number, rows: readonly SpanRow[]): void {
    const mine = rows.filter((r) => finite(r) && r.start >= start && r.start < end);
    this.write(RAW, dtype, mine, { start, end, if: () => true });
  }

  /** The raw records of `dtype` that start in [start, end), by start, end and source. */
  raw(dtype: string, start = -Infinity, end = Infinity): SpanRow[] {
    return this.read(RAW, dtype, start, end).sort(
      (a, b) => a.start - b.start || a.end - b.end || a.src.localeCompare(b.src),
    );
  }

  /** Forgets one type: its series of every kind, its daily totals and how far it was synced. */
  resetType(dtype: string): void {
    this.tx(() => {
      for (const kind of KINDS) this.sql.run("DELETE FROM series WHERE kind = ? AND dtype = ?", kind, dtype);
      this.sql.run("DELETE FROM rollups WHERE dtype = ?", dtype);
      this.sql.run("DELETE FROM sync_state WHERE dtype = ?", dtype);
      this.sql.run("DELETE FROM kv WHERE key = ?", `rollup:${dtype}`);
    });
  }

  // ---- heart-rate minutes --------------------------------------------------------------------

  /** Replaces the per-minute heart rate in [start, end) with `rows`. */
  putMinutes(start: number, end: number, rows: readonly MinuteRow[]): void {
    this.write(MINUTE, MINUTE_TYPE, rows, { start, end, if: () => true });
  }

  minutes(start = -Infinity, end = Infinity): MinuteRow[] {
    return this.read(MINUTE, MINUTE_TYPE, start, end);
  }

  /**
   * The per-minute heart rate in [start, end) as columns, in time order. A long history is read
   * this way: no object is made per minute, so a year of minutes takes a few megabytes.
   */
  minuteColumns(start = -Infinity, end = Infinity): MinuteColumns {
    const [lo, hi] = dayRange(start, end);
    // The buckets are read a few weeks at a time, twice: first only to count the minutes, then
    // to fill columns of exactly that size. So the text of a whole year is never in memory at once.
    const days = this.sql
      .all<{ day: number }>(
        "SELECT day FROM series WHERE kind = ? AND dtype = ? AND day >= ? AND day <= ? ORDER BY day",
        MINUTE.kind,
        MINUTE_TYPE,
        lo,
        hi,
      )
      .map((r) => r.day);
    const each = (use: (day: number, data: string) => void) => {
      for (let i = 0; i < days.length; i += COLUMN_CHUNK_DAYS) {
        const last = days[Math.min(i + COLUMN_CHUNK_DAYS, days.length) - 1] as number;
        for (const b of this.sql.all<{ day: number; data: string }>(
          bucketRangeQuery(false),
          MINUTE.kind,
          MINUTE_TYPE,
          days[i],
          last,
        ))
          use(b.day, b.data);
      }
    };
    let room = 0;
    each((_day, data) => {
      room += rowCount(MINUTE, data);
    });
    const t = new Float64Array(room);
    const off = new Int32Array(room);
    const bpm = new Float64Array(room);
    const n = new Int32Array(room);
    let k = 0;
    each((day, data) => {
      const a = numbers(MINUTE, day, data);
      for (let i = 0; i + 4 <= a.length; i += 4) {
        const at = a[i] as number;
        if (at < start || at >= end) continue;
        t[k] = at;
        off[k] = a[i + 1] as number;
        bpm[k] = a[i + 2] as number;
        n[k] = a[i + 3] as number;
        k++;
      }
    });
    // Minutes outside the range at its two ends were counted but not taken: the columns end at k.
    return k === room
      ? { length: k, t, off, bpm, n }
      : {
          length: k,
          t: t.subarray(0, k),
          off: off.subarray(0, k),
          bpm: bpm.subarray(0, k),
          n: n.subarray(0, k),
        };
  }

  // ---- points --------------------------------------------------------------------------------

  putPoints(dtype: string, rows: readonly PointRow[]): void {
    this.tx(() => {
      for (const r of rows)
        this.sql.run(
          "INSERT OR REPLACE INTO points(dtype, key, ts, src, json) VALUES(?, ?, ?, ?, ?)",
          dtype,
          r.key,
          r.ts,
          r.src,
          JSON.stringify(r.json),
        );
    });
  }

  replacePoints(dtype: string, start: number, end: number, rows: readonly PointRow[]): void {
    this.tx(() => {
      this.sql.run("DELETE FROM points WHERE dtype = ? AND ts >= ? AND ts < ?", dtype, start, end);
      this.putPoints(dtype, rows);
    });
  }

  points<T = unknown>(
    dtype: string,
    start = -Infinity,
    end = Infinity,
  ): Array<{ key: string; ts: number; src: string; json: T }> {
    return this.sql
      .all<{ key: string; ts: number; src: string; json: string }>(
        "SELECT key, ts, src, json FROM points WHERE dtype = ? AND ts >= ? AND ts < ? ORDER BY ts",
        dtype,
        clampTs(start),
        clampTs(end),
      )
      .map((r) => ({ ...r, json: JSON.parse(r.json) as T }));
  }

  // ---- daily totals --------------------------------------------------------------------------

  putRollups(dtype: string, rows: ReadonlyArray<{ date: string; v: number }>): void {
    this.tx(() => {
      for (const r of rows)
        this.sql.run("INSERT OR REPLACE INTO rollups(dtype, date, v) VALUES(?, ?, ?)", dtype, r.date, r.v);
    });
  }

  /** Replaces the daily totals of every date from `first` to `last` with `rows`: a date not in `rows` has none. */
  replaceRollups(
    dtype: string,
    first: string,
    last: string,
    rows: ReadonlyArray<{ date: string; v: number }>,
  ): void {
    this.tx(() => {
      this.sql.run("DELETE FROM rollups WHERE dtype = ? AND date >= ? AND date <= ?", dtype, first, last);
      this.putRollups(dtype, rows);
    });
  }

  rollups(dtype: string): Map<string, number> {
    return new Map(
      this.sql
        .all<{ date: string; v: number }>("SELECT date, v FROM rollups WHERE dtype = ? ORDER BY date", dtype)
        .map((r) => [r.date, r.v]),
    );
  }

  // ---- sync state ----------------------------------------------------------------------------

  syncState(dtype: string): SyncState | null {
    return this.sql.all<SyncState>("SELECT * FROM sync_state WHERE dtype = ?", dtype)[0] ?? null;
  }

  allSyncState(): SyncState[] {
    return this.sql.all<SyncState>("SELECT * FROM sync_state ORDER BY dtype");
  }

  /**
   * Notes that `dtype` is synced up to `syncedTo`. The place never moves back: an earlier one
   * than the stored leaves it, and still notes the run. Only `resetType` and `clearSynced` take
   * a place away.
   */
  setSynced(dtype: string, syncedTo: number, now: number): void {
    this.sql.run(
      "INSERT INTO sync_state(dtype, synced_to, last_run, last_error) VALUES(?, ?, ?, NULL) ON CONFLICT(dtype) DO UPDATE SET synced_to = max(sync_state.synced_to, excluded.synced_to), last_run = excluded.last_run, last_error = NULL",
      dtype,
      syncedTo,
      now,
    );
  }

  setSyncError(dtype: string, error: string, now: number): void {
    this.sql.run(
      "INSERT INTO sync_state(dtype, synced_to, last_run, last_error) VALUES(?, 0, ?, ?) ON CONFLICT(dtype) DO UPDATE SET last_run = excluded.last_run, last_error = excluded.last_error",
      dtype,
      now,
      error,
    );
  }

  resetSync(): void {
    this.sql.run("DELETE FROM sync_state");
  }

  /** True when a series or a point of this type is stored. Each look is one seek, not a scan. */
  holds(dtype: string): boolean {
    return (
      KINDS.some(
        (kind) =>
          this.sql.all("SELECT 1 FROM series WHERE kind = ? AND dtype = ? LIMIT 1", kind, dtype).length > 0,
      ) || this.sql.all("SELECT 1 FROM points WHERE dtype = ? LIMIT 1", dtype).length > 0
    );
  }

  /** True when a daily total of this type is stored. */
  holdsTotals(dtype: string): boolean {
    return this.sql.all("SELECT 1 FROM rollups WHERE dtype = ? LIMIT 1", dtype).length > 0;
  }

  /**
   * Removes everything that was synced and every note of how far, so the next sync reads the full
   * history again. The profile and the hand-entered records stay. Used when a sign-in is for
   * another Google account than the stored history.
   */
  clearSynced(): void {
    this.tx(() => {
      for (const t of ["series", "points", "rollups", "sync_state"]) this.sql.run(`DELETE FROM ${t}`);
      this.sql.run(
        "DELETE FROM kv WHERE key = 'lastSync' OR key = 'syncRound' OR key = 'wholeRead' OR key = 'lateRead' OR key LIKE 'rollup:%'",
      );
    });
  }

  // ---- settings and records ------------------------------------------------------------------

  get<T>(key: string): T | null {
    const row = this.sql.all<{ json: string }>("SELECT json FROM kv WHERE key = ?", key)[0];
    return row ? (JSON.parse(row.json) as T) : null;
  }

  set(key: string, value: unknown): void {
    this.sql.run("INSERT OR REPLACE INTO kv(key, json) VALUES(?, ?)", key, JSON.stringify(value));
  }

  unset(key: string): void {
    this.sql.run("DELETE FROM kv WHERE key = ?", key);
  }

  putRecord(id: string, kind: string, date: string, json: unknown): void {
    this.sql.run(
      "INSERT OR REPLACE INTO records(id, kind, date, json) VALUES(?, ?, ?, ?)",
      id,
      kind,
      date,
      JSON.stringify(json),
    );
  }

  deleteRecord(id: string): boolean {
    const found = this.sql.all("SELECT 1 FROM records WHERE id = ?", id).length > 0;
    if (found) this.sql.run("DELETE FROM records WHERE id = ?", id);
    return found;
  }

  records<T>(kind: string): T[] {
    return this.sql
      .all<{ json: string }>("SELECT json FROM records WHERE kind = ? ORDER BY date, id", kind)
      .map((r) => JSON.parse(r.json) as T);
  }

  /** Every hand-entered record with its kind, for an export. */
  allRecords(): RecordRow[] {
    return this.sql
      .all<{ id: string; kind: string; date: string; json: string }>(
        "SELECT id, kind, date, json FROM records ORDER BY kind, date, id",
      )
      .map((r) => ({ ...r, json: JSON.parse(r.json) as unknown }));
  }

  /** How many rows the database holds, by table; a day bucket counts as one. */
  rowCounts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const t of SCHEMA_TABLES)
      out[t] = this.sql.all<{ n: number }>(`SELECT count(*) AS n FROM ${t}`)[0]?.n ?? 0;
    return out;
  }
}

const SCHEMA_TABLES = ["series", "points", "rollups", "sync_state", "kv", "records"];

/** The one stream of per-minute heart rate. */
const MINUTE_TYPE = "heart-rate";

/** A value SQLite and JSON both keep: a row with a NaN or an infinite number is left out. */
function finite(r: { v: number }): boolean {
  return Number.isFinite(r.v);
}

/** How many days of buckets a column read takes into memory at a time. */
const COLUMN_CHUNK_DAYS = 16;

function clampTs(x: number): number {
  if (x === -Infinity) return -9e15;
  if (x === Infinity) return 9e15;
  return x;
}
