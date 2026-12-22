import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createPortal, type PersonApp, syncDue } from "@dincharya/portal";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import {
  CONFIG_DIR,
  clientPath,
  DATA_DIR,
  HOST,
  PORT,
  PROFILE,
  SYNC_EVERY_MIN,
  tokenPath,
  WEB_DIST,
  WEB_ORIGIN,
} from "./config.ts";
import { ServerRunning, takeLock } from "./lock.ts";
import { People } from "./people.ts";
import { seedRecords } from "./seed.ts";

mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
// One server for one data folder and one folder of logins: a second one would work on the same
// stores or the same credentials without knowing of the first. A server for a copy of the data
// (a test, a screenshot run) needs its own DINCHARYA_CONFIG_DIR too. The locks are given back when this
// process ends.
try {
  process.on("exit", takeLock(DATA_DIR));
  if (resolve(CONFIG_DIR) !== resolve(DATA_DIR)) {
    mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    process.on("exit", takeLock(CONFIG_DIR));
  }
} catch (e) {
  if (!(e instanceof ServerRunning)) throw e;
  console.error(e.message);
  process.exit(1);
}
const origins = [
  WEB_ORIGIN,
  `http://${HOST}:${PORT}`,
  `http://localhost:${PORT}`,
  "http://127.0.0.1:5173",
  "http://localhost:5173",
];
const people = new People({
  dataDir: DATA_DIR,
  defaultId: PROFILE,
  clientFile: clientPath(),
  tokenFile: tokenPath,
  redirectUri: `${WEB_ORIGIN}/oauth/callback`,
});
for (const p of people.all()) seedRecords(p.store, people.seedFile(p.id));
const app = createPortal(people, { origins });

const CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
if (existsSync(WEB_DIST)) {
  // Every file of the built web app, then the app itself for any other path (its own routes).
  app.use(
    "*",
    serveStatic({ root: WEB_DIST, onFound: (_path, c) => void c.header("Content-Security-Policy", CSP) }),
  );
  app.get("*", (c) => {
    c.header("Content-Security-Policy", CSP);
    return c.html(readFileSync(join(WEB_DIST, "index.html"), "utf8"));
  });
}

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, (info) => {
  console.log(
    `Dincharya on http://${info.address}:${info.port}; people: ${people
      .all()
      .map((p) => `${p.profile().name} (${p.id})`)
      .join(", ")}`,
  );
});

// Each person is checked every minute against the wall clock, so a Mac that slept through a sync
// catches up within a minute of waking, and a person added while the server runs is picked up.
// A failed sync is logged and tried again; it never stops the server.
const lastStart = new Map<string, number>();
const busy = new Set<string>();
const syncOne = async (p: PersonApp) => {
  // Somebody can be removed while another person's sync runs: their store is closed then.
  if (people.person(p.id) !== p) return;
  if (busy.has(p.id) || !syncDue(lastStart.get(p.id) ?? 0, Date.now(), SYNC_EVERY_MIN)) return;
  busy.add(p.id);
  try {
    if (!p.tokens.status().connected) {
      // Nothing can be read. A round that was under way when the login ended is closed with that reason.
      if (p.syncer.progress.running || p.store.get("syncRound")) await p.syncer.run();
      return;
    }
    lastStart.set(p.id, Date.now());
    // A round is done in ticks; here nothing limits one run, so every tick follows at once.
    const r = await p.syncer.runAll();
    const errs = Object.entries(r.errors);
    console.log(
      `sync ${p.id} ${new Date().toISOString()}: ${Object.values(r.done).reduce((a, b) => a + b, 0)} points${errs.length ? `, errors: ${errs.map(([k, v]) => `${k}: ${v}`).join("; ")}` : ""}`,
    );
  } catch (e) {
    console.error(
      `sync ${p.id} ${new Date().toISOString()} failed: ${e instanceof Error ? e.message : String(e)}`,
    );
  } finally {
    busy.delete(p.id);
  }
};
// People sync one after another: the Google API quota is shared by the one OAuth client.
const tick = async () => {
  for (const p of people.all()) await syncOne(p);
};
setTimeout(() => void tick(), 2_000);
setInterval(() => void tick(), 60_000);

const stop = () => {
  people.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
