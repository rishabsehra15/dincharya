// Builds the web app for the cloud into ./dist, where wrangler takes the static assets from:
//   dist/**   the app, built to be served at the root of the portal's own address
// The Worker adds the security and cache headers itself, so there is no _headers file.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The path the app is served under; empty for the root. */
export const BASE = "";

/** Builds into `out` (the worker's dist folder by default). */
export function build(out = resolve(dirname(fileURLToPath(import.meta.url)), "../dist")) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const app = BASE ? join(out, BASE.slice(1)) : out;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  execFileSync("npx", ["vite", "build", "--base", `${BASE}/`, "--outDir", app, "--emptyOutDir"], {
    cwd: join(root, "apps", "web"),
    env: { ...process.env, DINCHARYA_BASE: `${BASE}/` },
    stdio: "inherit",
  });
  if (!existsSync(join(app, "index.html"))) throw new Error(`the web build made no ${app}/index.html`);
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`cloud build ready in ${build()}`);
}
