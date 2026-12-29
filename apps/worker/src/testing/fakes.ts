/** Stand-ins for the Cloudflare runtime, on Node: a Durable Object's storage and a namespace of objects. */

import Database from "better-sqlite3";
import type { DurableNamespace, DurableState } from "../env.ts";

export function fakeState() {
  const db = new Database(":memory:");
  let alarm: number | null = null;
  const later: Array<Promise<unknown>> = [];
  const state: DurableState = {
    waitUntil: (work) => {
      later.push(work);
    },
    storage: {
      sql: {
        exec(query: string, ...bindings: unknown[]) {
          const st = db.prepare(query);
          if (st.reader) {
            const rows = st.all(...bindings);
            return { toArray: () => rows };
          }
          st.run(...bindings);
          return { toArray: () => [] };
        },
      },
      transactionSync: <T>(fn: () => T): T => db.transaction(fn)(),
      getAlarm: async () => alarm,
      setAlarm: async (at: number) => {
        alarm = at;
      },
      deleteAlarm: async () => {
        alarm = null;
      },
      deleteAll: async () => {
        const all = db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
          .all() as Array<{ name: string }>;
        for (const { name } of all) db.exec(`DROP TABLE "${name}"`);
        alarm = null;
      },
    },
  };
  return {
    state,
    db,
    alarm: () => alarm,
    /** Waits for the work that goes on after an answer. */
    rest: () => Promise.all(later),
    tables: () =>
      (
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
      ).map((r) => r.name),
  };
}

export type FakeState = ReturnType<typeof fakeState>;

interface Fetcher {
  fetch(req: Request): Promise<Response>;
}

/** A namespace that makes one object per name, each on storage of its own, as Cloudflare does. */
export function fakeNamespace<T extends Fetcher>(make: (state: DurableState) => T) {
  const states = new Map<string, FakeState>();
  const objects = new Map<string, T>();
  const object = (name: string): T => {
    let o = objects.get(name);
    if (!o) {
      let s = states.get(name);
      if (!s) {
        s = fakeState();
        states.set(name, s);
      }
      o = make(s.state);
      objects.set(name, o);
    }
    return o;
  };
  const namespace: DurableNamespace = {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: (input: Request | string, init?: RequestInit) =>
        object(String(id)).fetch(input instanceof Request ? input : new Request(input, init)),
    }),
  };
  return {
    namespace,
    object,
    /** The storage of a name, when anything ever asked for that object. */
    stateOf: (name: string) => states.get(name),
    names: () => [...states.keys()],
    /** Drops the objects from memory, as Cloudflare does with an idle object; their storage stays. */
    evict: () => objects.clear(),
  };
}

/**
 * An ID token as Google's token endpoint sends it with the scope "openid", for the Google account
 * `sub` and the OAuth client "cid". It is not signed: the portal takes it straight from Google
 * over TLS and reads only its claims. A stand-in for the token endpoint must send one, or the
 * sign-in fails: `{ access_token, refresh_token, expires_in, id_token: idToken("sub-1") }`.
 */
export function idToken(sub: string, clientId = "cid"): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const claims = { iss: "https://accounts.google.com", aud: clientId, exp: 4_000_000_000, sub };
  return `${part({ alg: "RS256" })}.${part(claims)}.c2ln`;
}
