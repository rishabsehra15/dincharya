import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const DATA_DIR = process.env.DINCHARYA_DATA_DIR ?? join(ROOT, "data");
export const CONFIG_DIR = process.env.DINCHARYA_CONFIG_DIR ?? join(homedir(), ".config", "dincharya");
export const WEB_DIST = join(ROOT, "apps", "web", "dist");

/** The server only ever listens on the loopback interface. */
export const HOST = "127.0.0.1";
export const PORT = Number(process.env.DINCHARYA_PORT ?? 8484);
/** Where the browser is, when the Vite dev server stands in front of this one. */
export const WEB_ORIGIN = process.env.DINCHARYA_WEB_ORIGIN ?? `http://${HOST}:${PORT}`;
export const PROFILE = process.env.DINCHARYA_PROFILE ?? "me";

/** Minutes between background syncs while the server runs. */
export const SYNC_EVERY_MIN = Number(process.env.DINCHARYA_SYNC_EVERY_MIN ?? 15);

export const dbPath = (profile: string) => join(DATA_DIR, `portal-${profile}.db`);
export const tokenPath = (profile: string) => join(CONFIG_DIR, `token-${profile}.json`);
export const clientPath = () => join(CONFIG_DIR, "client.json");
export const seedPath = (profile: string) => join(DATA_DIR, `seed-${profile}.json`);
