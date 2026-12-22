/**
 * The small synchronous SQLite surface the store needs. better-sqlite3 (Node) and the SQL storage
 * of a Durable Object (Cloudflare) both give it, so one Store runs in both places.
 */
export interface Sql {
  /** Every row of a query. */
  all<T = Record<string, unknown>>(query: string, ...params: unknown[]): T[];
  /** Runs one statement that returns no rows. */
  run(query: string, ...params: unknown[]): void;
  /** Runs `fn` in one transaction and rolls it back when `fn` throws. The Store never nests calls. */
  tx<T>(fn: () => T): T;
  /** Gives freed pages back to the file, where the driver can. */
  vacuum?(): void;
  close?(): void;
}
