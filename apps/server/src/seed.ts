import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseInBody } from "@dincharya/engine";
import { type RecordKind, recordSchemas } from "@dincharya/portal";
import type { Store } from "@dincharya/store";
import { readSeed } from "./files.ts";

/** The stored key of what the seed file has given: for each record, a hash of what it said. */
const SEEDED = "seeded";

/**
 * Loads the personal records named in the seed file. A record is taken once: it comes in again only
 * when the file says something else about it, so one that was deleted in the app stays deleted. A
 * record is checked as one that comes in through the portal is; one that is not valid is left
 * out and named in the log, so that it cannot stop the server or break a page later.
 */
export function seedRecords(
  store: Store,
  path: string,
): { scans: number; labs: number; measurements: number } {
  const out = { scans: 0, labs: 0, measurements: 0 };
  const rec = readSeed(path)?.records;
  if (!rec) return out;
  const put = (kind: RecordKind, record: unknown): boolean => {
    const checked = recordSchemas[kind].safeParse(record);
    if (!checked.success) {
      const id = String((record as { id?: unknown } | null)?.id ?? "?");
      console.error(
        `seed ${path}: ${kind} ${id} left out: ${checked.error.issues[0]?.path.join(".")} ${checked.error.issues[0]?.message}`,
      );
      return false;
    }
    const { id, date } = checked.data;
    const hash = createHash("sha256").update(JSON.stringify(record)).digest("hex").slice(0, 16);
    store.tx(() => {
      const seen = store.get<Record<string, string>>(SEEDED) ?? {};
      if (seen[`${kind} ${id}`] === hash) return;
      store.putRecord(id, kind, date, record);
      store.set(SEEDED, { ...seen, [`${kind} ${id}`]: hash });
    });
    return true;
  };
  for (const f of rec.inbodyFiles ?? []) {
    if (!existsSync(f)) continue;
    for (const s of parseInBody(readFileSync(f, "utf8"))) if (put("scan", s)) out.scans++;
  }
  for (const l of rec.labs ?? []) if (put("lab", l)) out.labs++;
  for (const m of rec.measurements ?? []) if (put("measurement", m)) out.measurements++;
  return out;
}
