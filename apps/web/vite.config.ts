import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** The API the dev server passes requests to; DINCHARYA_API points it at another copy of the server. */
const api = process.env.DINCHARYA_API ?? "http://127.0.0.1:8484";

/** The path the app is served under: "/" unless DINCHARYA_BASE names a sub-path such as "/health/". */
const inner = (process.env.DINCHARYA_BASE ?? "").replace(/^\/+|\/+$/g, "");
const base = inner ? `/${inner}/` : "/";
/** The local server has no base path: a request under the base is passed on without it. */
// The request is passed on under the API's own host name, so a dev server on any port may use it.
const toApi = { target: api, changeOrigin: true, rewrite: (path: string) => path.slice(base.length - 1) };

/** Where the licences of what the built files hold are written. */
const LICENCES = "licences.md";

/**
 * Vite lists the licences of the page only. The sample carries its server in a worker, which is
 * bundled apart: these two note the packages in it, and add those that the list does not have.
 */
const inWorker = new Set<string>();
const noteWorker = (): Plugin => ({
  name: "note-worker-packages",
  generateBundle(_, bundle) {
    for (const file of Object.values(bundle))
      for (const id of file.type === "chunk" ? file.moduleIds : []) {
        const folder = /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id)?.[1];
        if (folder) inWorker.add(folder);
      }
  },
});
let out = "";
const workerLicences: Plugin = {
  name: "worker-licences",
  apply: "build",
  configResolved(config) {
    out = resolve(config.root, config.build.outDir, LICENCES);
  },
  closeBundle() {
    if (!existsSync(out)) return;
    const listed = readFileSync(out, "utf8");
    for (const folder of [...inWorker].sort()) {
      const { name, version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
      if (listed.includes(`## ${name} - `)) continue;
      const text = ["LICENSE", "LICENSE.md", "LICENCE"].map((f) => join(folder, f)).find(existsSync);
      if (!text) throw new Error(`no licence text in ${folder}`);
      appendFileSync(out, `\n## ${name} - ${version} (${license})\n\n${readFileSync(text, "utf8").trim()}\n`);
    }
  },
};

export default defineConfig({
  base,
  plugins: [react(), workerLicences],
  worker: { plugins: () => [noteWorker()] },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { [`${base}api`]: toApi, [`${base}oauth`]: toApi },
  },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true },
  build: {
    target: "es2023",
    // The licences of the libraries and of the font go with the built files.
    license: { fileName: LICENCES },
    // The libraries change less often than the app: in a file of their own a browser keeps them
    // over a new version of the app.
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: "vendor", test: /node_modules/ }] } },
    },
  },
});
