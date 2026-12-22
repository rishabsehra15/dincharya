/** The store on a local SQLite file, through better-sqlite3 (Node only). */

import Database from "better-sqlite3";
import type { Sql } from "./sql.ts";
import { Store } from "./store.ts";

export function nodeSql(path: string): Sql {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  const prepared = new Map<string, Database.Statement>();
  const st = (query: string) => {
    let s = prepared.get(query);
    if (!s) {
      s = db.prepare(query);
      prepared.set(query, s);
    }
    return s;
  };
  return {
    all: <T>(query: string, ...params: unknown[]) => st(query).all(...params) as T[],
    run: (query, ...params) => void st(query).run(...params),
    tx: (fn) => db.transaction(fn)(),
    vacuum: () => void db.exec("VACUUM"),
    close: () => void db.close(),
  };
}

/** Opens (and creates, or migrates from an older schema) the store in the SQLite file at `path`. */
export function openStore(path: string): Store {
  return new Store(nodeSql(path));
}

/**
 * Holds the file at `path` for this process by an operating-system lock, and returns the way to
 * let it go; null when another holder has it. The lock is on a small SQLite file kept open in
 * exclusive mode. The system drops it when the process ends, however it ends, so no lock is ever
 * left behind by a process that is gone.
 */
export function holdFile(path: string): (() => void) | null {
  const db = new Database(path, { timeout: 0 });
  try {
    // In exclusive mode the lock taken by the first write stays until the file is closed.
    db.pragma("locking_mode = EXCLUSIVE");
    db.exec("BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS held(since INTEGER); COMMIT");
  } catch (e) {
    db.close();
    if ((e as { code?: string }).code?.startsWith("SQLITE_BUSY")) return null;
    throw e;
  }
  return () => void db.close();
}
