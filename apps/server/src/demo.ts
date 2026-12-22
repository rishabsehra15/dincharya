/**
 * The demo with two invented people, served on this computer.
 *
 *   npm run demo      then open http://127.0.0.1:8485
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { demoPortal } from "@dincharya/demo";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { HOST, WEB_DIST } from "./config.ts";

const PORT = Number(process.env.DINCHARYA_PORT ?? 8485);

if (!existsSync(WEB_DIST)) {
  console.error("Build the web app first: npm run build");
  process.exit(1);
}
const app = demoPortal([`http://${HOST}:${PORT}`, `http://localhost:${PORT}`]);
app.use("*", serveStatic({ root: WEB_DIST }));
app.get("*", (c) => c.html(readFileSync(join(WEB_DIST, "index.html"), "utf8")));
serve({ fetch: app.fetch, hostname: HOST, port: PORT }, () =>
  console.log(`Dincharya demo, with invented people, on http://${HOST}:${PORT}`),
);
