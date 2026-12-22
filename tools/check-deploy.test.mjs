import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isLogin, judge, PRIVATE_PATHS, parseArgs, plan } from "./check-deploy.mjs";

const TEAM = "team.cloudflareaccess.com";
const LOGIN = `https://${TEAM}/cdn-cgi/access/login/hp.example.com?kid=1`;

describe("check-deploy", () => {
  it("reads the portal address, the website address and the optional workers.dev address", () => {
    const HP = "https://hp.example.com";
    expect(parseArgs([])).toBeNull();
    expect(parseArgs([HP])).toBeNull();
    expect(parseArgs([HP, "--team", "t.cloudflareaccess.com"])).toEqual({
      base: HP,
      site: undefined,
      team: "t.cloudflareaccess.com",
      workersDev: undefined,
    });
    expect(parseArgs([HP, "--team", "https://t.cloudflareaccess.com/"])).toBeNull();
    // Without a website nothing is asked about one.
    expect(plan(HP).some((c) => c.want === "moved")).toBe(false);
    expect(
      parseArgs([
        "https://hp.example.com/",
        "--team",
        "example.cloudflareaccess.com",
        "--site",
        "https://example.com/",
        "--workers-dev",
        "https://hp.x.workers.dev/",
      ]),
    ).toEqual({
      base: "https://hp.example.com",
      site: "https://example.com",
      team: "example.cloudflareaccess.com",
      workersDev: "https://hp.x.workers.dev",
    });
    expect(parseArgs(["--unknown"])).toBeNull();
    expect(parseArgs(["not a url"])).toBeNull();
    expect(parseArgs(["--site", "nope"])).toBeNull();
    expect(parseArgs(["--workers-dev", "nope"])).toBeNull();
  });

  it("plans a check for the shell, every private path, a write, the old path and the website", () => {
    const checks = plan("https://hp.example.com", "https://example.com");
    expect(checks.map((c) => c.want)).toEqual([
      "login",
      ...PRIVATE_PATHS.map(() => "refused"),
      "401",
      "refused",
      "moved",
      "moved",
      "ok",
    ]);
    expect(checks.at(-1)?.url).toBe("https://example.com/");
    expect(checks.find((c) => c.method === "POST")?.url).toBe("https://hp.example.com/api/sync");
    expect(checks.filter((c) => c.want === "moved").map((c) => [c.url, c.to])).toEqual([
      ["https://example.com/health/sleep", "https://hp.example.com/sleep"],
      ["https://example.com/health/api/people", "https://hp.example.com/api/people"],
    ]);
    const withDev = plan("https://hp.example.com", "https://example.com", "https://hp.x.workers.dev");
    expect(withDev.at(-1)).toMatchObject({ url: "https://hp.x.workers.dev/api/status", want: "absent" });
  });

  it("passes the old path only when it sends the visitor to the same place on the portal", () => {
    const moved = { want: "moved", to: "https://hp.example.com/sleep" };
    expect(judge(moved, { status: 301, location: "https://hp.example.com/sleep" }, TEAM).pass).toBe(true);
    expect(judge(moved, { status: 301, location: "https://evil.example/sleep" }, TEAM).pass).toBe(false);
    // The website answering the old path itself means the route is missing.
    expect(judge(moved, { status: 404, location: "" }, TEAM).pass).toBe(false);
    expect(judge(moved, { status: 200, location: "" }, TEAM).pass).toBe(false);
  });

  it("passes the shell only when it sends the visitor to the Access login", () => {
    const shell = { want: "login" };
    expect(judge(shell, { status: 302, location: LOGIN }, TEAM).pass).toBe(true);
    // The app shell served to anyone means the Access application is missing.
    expect(judge(shell, { status: 200, location: "" }, TEAM).pass).toBe(false);
    expect(judge(shell, { status: 302, location: "https://evil.example/login" }, TEAM).pass).toBe(false);
    expect(judge(shell, { status: 302, location: "" }, TEAM)).toEqual({ pass: false, got: "302 to nowhere" });
  });

  it("counts only the login's own redirect, 401 or 403 as refused", () => {
    const priv = { want: "refused" };
    expect(judge(priv, { status: 302, location: LOGIN }, TEAM).pass).toBe(true);
    expect(judge(priv, { status: 401, location: "" }, TEAM).pass).toBe(true);
    expect(judge(priv, { status: 403, location: "" }, TEAM).pass).toBe(true);
    // An answer from the portal itself means the request got past the login.
    expect(judge(priv, { status: 404, location: "" }, TEAM).pass).toBe(false);
    expect(judge(priv, { status: 400, location: "" }, TEAM).pass).toBe(false);
    expect(judge(priv, { status: 200, location: "" }, TEAM)).toEqual({ pass: false, got: "200" });
    expect(judge(priv, { status: 500, location: "" }, TEAM).pass).toBe(false);
    expect(judge(priv, { status: 302, location: "https://example.com/elsewhere" }, TEAM).pass).toBe(false);
  });

  it("wants exactly 401 for a call from the app and exactly 200 for the website", () => {
    expect(judge({ want: "401" }, { status: 401, location: "" }, TEAM).pass).toBe(true);
    expect(judge({ want: "401" }, { status: 302, location: LOGIN }, TEAM).pass).toBe(false);
    expect(judge({ want: "ok" }, { status: 200, location: "" }, TEAM).pass).toBe(true);
    expect(judge({ want: "ok" }, { status: 404, location: "" }, TEAM).pass).toBe(false);
  });

  it("needs a real answer: a name that does not resolve passes only where no address should exist", () => {
    // A private path that cannot be reached proves nothing, and a passing DNS fault even less.
    expect(judge({ want: "refused" }, { error: "ENOTFOUND" }, TEAM)).toEqual({
      pass: false,
      got: "ENOTFOUND",
    });
    expect(judge({ want: "refused" }, { error: "EAI_AGAIN" }, TEAM).pass).toBe(false);
    expect(judge({ want: "ok" }, { error: "ENOTFOUND" }, TEAM).pass).toBe(false);
    const dev = { want: "absent" };
    expect(judge(dev, { error: "ENOTFOUND" }, TEAM).pass).toBe(true);
    expect(judge(dev, { error: "EAI_AGAIN" }, TEAM).pass).toBe(false);
    expect(judge(dev, { error: "ETIMEDOUT" }, TEAM).pass).toBe(false);
    expect(judge(dev, { status: 404, location: "" }, TEAM).pass).toBe(true);
    expect(judge(dev, { status: 403, location: "" }, TEAM).pass).toBe(true);
    expect(judge(dev, { status: 200, location: "" }, TEAM).pass).toBe(false);
  });

  it("takes only this team's own sign-in page as the login", () => {
    expect(isLogin(LOGIN, TEAM)).toBe(true);
    // Another Access team, a look-alike host, plain http, or another page of the team.
    expect(isLogin("https://other.cloudflareaccess.com/cdn-cgi/access/login/x", TEAM)).toBe(false);
    expect(isLogin(`https://evil.example/${TEAM}/cdn-cgi/access/login/x`, TEAM)).toBe(false);
    expect(isLogin(`http://${TEAM}/cdn-cgi/access/login/x`, TEAM)).toBe(false);
    expect(isLogin(`https://${TEAM}/somewhere-else`, TEAM)).toBe(false);
    expect(isLogin("", TEAM)).toBe(false);
    // Another port on the team's host is another place.
    expect(isLogin(`https://${TEAM}:8443/cdn-cgi/access/login/x`, TEAM)).toBe(false);
    // 304 is not a redirect, whatever address it carries.
    expect(judge({ want: "login" }, { status: 304, location: LOGIN }, TEAM).pass).toBe(false);
    expect(judge({ want: "refused" }, { status: 304, location: LOGIN }, TEAM).pass).toBe(false);
    expect(
      judge(
        { want: "moved", to: "https://hp.example.com/sleep" },
        { status: 304, location: "https://hp.example.com/sleep" },
        TEAM,
      ).pass,
    ).toBe(false);
    expect(
      judge(
        { want: "login" },
        { status: 302, location: "https://other.cloudflareaccess.com/cdn-cgi/access/login/x" },
        TEAM,
      ).pass,
    ).toBe(false);
  });
});

describe("the command", () => {
  it("runs from a folder with a space in its name, and through a link", () => {
    // Arrange
    const dir = mkdtempSync(join(tmpdir(), "a b "));
    const [copy, link] = [join(dir, "check-deploy.mjs"), join(dir, "link.mjs")];
    cpSync(new URL("./check-deploy.mjs", import.meta.url), copy);
    symlinkSync(copy, link);

    // Act: with no arguments it says how it is used.
    const said = [copy, link].map((file) => spawnSync(process.execPath, [file], { encoding: "utf8" }));
    rmSync(dir, { recursive: true });

    // Assert
    for (const r of said) expect([r.status, r.stderr]).toEqual([2, expect.stringContaining("usage:")]);
  });
});
