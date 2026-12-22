import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Run before the tests of the server-side projects: it replaces fetch with one that refuses. */
const noNetwork = fileURLToPath(new URL("./packages/portal/src/no-network.ts", import.meta.url));

const node = (name: string, root: string) => ({
  test: { name, root, environment: "node" as const, setupFiles: [noNetwork] },
});

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["**/src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}", "**/testing/**", "**/testing.ts", "**/no-network.ts", "**/*.d.ts"],
      reporter: ["text"],
    },
    projects: [
      node("engine", "packages/engine"),
      node("google-health", "packages/google-health"),
      node("store", "packages/store"),
      node("portal", "packages/portal"),
      node("demo", "packages/demo"),
      node("server", "apps/server"),
      ...(existsSync("apps/worker/src/index.ts")
        ? [
            {
              test: {
                name: "worker",
                root: "apps/worker",
                environment: "node" as const,
                setupFiles: [noNetwork],
                alias: {
                  "cloudflare:workers": fileURLToPath(
                    new URL("./apps/worker/src/testing/cloudflare.ts", import.meta.url),
                  ),
                },
              },
            },
          ]
        : []),
      ...(existsSync("tools")
        ? [{ test: { name: "tools", root: "tools", environment: "node" as const, include: ["*.test.mjs"] } }]
        : []),
      ...(existsSync("apps/web/vite.config.ts")
        ? [
            {
              extends: "apps/web/vite.config.ts",
              test: {
                name: "web",
                root: "apps/web",
                environment: "jsdom" as const,
                setupFiles: ["./src/test/setup.ts"],
              },
            },
          ]
        : []),
    ],
  },
});
