/** The store on the SQL storage of a Cloudflare Durable Object. */

import type { Sql } from "./sql.ts";

/** The parts of a Durable Object's storage this driver uses. */
export interface DurableSqlStorage {
  sql: { exec(query: string, ...bindings: unknown[]): { toArray(): unknown[] } };
  transactionSync<T>(fn: () => T): T;
}

export function durableSql(storage: DurableSqlStorage): Sql {
  return {
    // A cursor is read to its end at once, so no statement stays open across an await.
    all: <T>(query: string, ...params: unknown[]) => storage.sql.exec(query, ...params).toArray() as T[],
    run: (query, ...params) => void storage.sql.exec(query, ...params).toArray(),
    tx: (fn) => storage.transactionSync(fn),
  };
}
