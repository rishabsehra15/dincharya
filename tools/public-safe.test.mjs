import { describe, expect, it } from "vitest";
import { inspect, scan } from "./public-safe.mjs";

const what = (name, text, words) => inspect(name, text, words).map((f) => f.what);
// Made of parts, so that this file does not hold the very thing it looks for.
const mail = ["someone", "gmail.com"].join("@");

describe("public-safe", () => {
  it("finds nothing private in this repository", () => {
    expect(scan()).toEqual([]);
  }, 30_000);

  it("refuses files that hold data, logins or a real installation's settings", () => {
    for (const name of [
      "data/portal-me.db",
      "x.db-wal",
      "scan.csv",
      "a/export-me.json",
      "token-me.json",
      "client.json",
      ".env.local",
      "apps/worker/wrangler.jsonc",
      "wrangler.toml",
    ])
      expect([name, what(name, "").length]).toEqual([name, 1]);
    for (const name of ["package.json", "apps/worker/wrangler.example.jsonc", "src/data.ts", "tokens.css"])
      expect([name, what(name, "")]).toEqual([name, []]);
  });

  it("finds secrets and real addresses, and lets example addresses through", () => {
    expect(what("a.ts", `x ${mail}`)).toEqual(["an e-mail address"]);
    expect(what("a.ts", "x a@example.com b@mail.example.org c@example")).toEqual([]);
    expect(what("a.ts", `${"GOC"}SPX-${"a".repeat(28)}`)).toEqual(["a Google OAuth client secret"]);
    expect(what("a.ts", `"ACCESS_AUD": "${"0a".repeat(32)}"`)).toEqual(["an Access audience tag"]);
    expect(what("a.ts", `-----BEGIN ${"PRIVATE"} KEY-----`)).toEqual(["a private key"]);
  });

  it("takes pictures only from the folders for them", () => {
    for (const name of ["shot.png", "docs/me.webp", "apps/web/src/today.jpg"])
      expect(what(name, null)).toEqual(["a picture outside the folders for pictures"]);
    for (const name of [".github/dincharya.webp", "apps/web/public/icon-512.png"])
      expect(what(name, null)).toEqual([]);
  });

  it("lets the lock file name the public registry only", () => {
    const lock = (from) => `"node_modules/a": {\n  "resolved": "${from}",`;
    expect(what("package-lock.json", lock("https://registry.npmjs.org/a/-/a-1.0.0.tgz"))).toEqual([]);
    expect(what("package-lock.json", lock("packages/engine"))).toEqual([]);
    expect(what("package-lock.json", lock("https://npm.example.com/a/-/a-1.0.0.tgz"))).toEqual([
      "a package from another registry",
    ]);
  });

  it("finds a private word in any case, and says where but not what", () => {
    const found = inspect("notes.md", "one\nMy Secretname here", ["secretname"]);
    expect(found).toEqual([{ line: 2, what: "one of your private words" }]);
  });
});
