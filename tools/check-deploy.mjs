#!/usr/bin/env node
/**
 * Checks a deployed portal from outside, with no login. Nothing private may answer, the website's
 * path to it (`--site`) must send visitors on, and the website itself must still work. Run it after every
 * deploy and before the first sign-in.
 *
 *   node tools/check-deploy.mjs https://dincharya.example.com --team example.cloudflareaccess.com
 *                               [--site https://example.com]
 *                               [--workers-dev https://name.sub.workers.dev]
 *
 * Exit code 0: every check passed. 1: at least one failed. 2: wrong arguments.
 */

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Paths under the portal that hold or change private data. */
export const PRIVATE_PATHS = [
  "/api/people",
  "/api/status",
  "/api/today",
  "/api/export",
  "/api/together",
  "/oauth/callback?code=x&state=y",
];

/**
 * The checks for one deployment. `base` is the portal's address and `site` the website's, both
 * without a slash at the end. Each check names what an anonymous request must get back.
 */
export function plan(base, site, workersDev) {
  const checks = [
    { name: "app shell asks for a login", url: `${base}/`, want: "login" },
    ...PRIVATE_PATHS.map((p) => ({ name: `GET ${p} is refused`, url: `${base}${p}`, want: "refused" })),
    {
      name: "API call from the app gets 401, not a page",
      url: `${base}/api/status`,
      headers: { "X-Requested-With": "XMLHttpRequest" },
      want: "401",
    },
    {
      name: "a write is refused",
      url: `${base}/api/sync`,
      method: "POST",
      headers: { "X-Dincharya-Request": "1" },
      want: "refused",
    },
  ];
  // A website whose "/health" path is routed to the portal, where there is one.
  if (site)
    checks.push(
      {
        name: "the website's old path sends visitors on",
        url: `${site}/health/sleep`,
        want: "moved",
        to: `${base}/sleep`,
      },
      {
        name: "the old path gives no data",
        url: `${site}/health/api/people`,
        want: "moved",
        to: `${base}/api/people`,
      },
      { name: "the website still answers", url: `${site}/`, want: "ok" },
    );
  if (workersDev)
    checks.push({ name: "no way in through workers.dev", url: `${workersDev}/api/status`, want: "absent" });
  return checks;
}

/** True for the sign-in page of this team's Cloudflare Access, and for nothing else. */
export function isLogin(location, team) {
  try {
    const u = new URL(location);
    // `host` has the port in it when one is given, so another port is another place.
    return u.protocol === "https:" && u.host === team && u.pathname.startsWith("/cdn-cgi/access/login/");
  } catch {
    return false;
  }
}

/**
 * Whether a response is what the check wants. `res` is `{ status, location }`, or `{ error }`
 * when the request could not be made at all. `team` is the Access team's host.
 */
export function judge(check, res, team) {
  if (res.error) {
    // Only an address that is meant not to exist may fail to resolve, and then for good
    // (ENOTFOUND), not for the moment (EAI_AGAIN). Every other check needs an answer.
    return { pass: check.want === "absent" && res.error === "ENOTFOUND", got: res.error };
  }
  const { status, location } = res;
  // Only the codes that send a browser to another address; 304 and its like are not redirects.
  const redirect = [301, 302, 303, 307, 308].includes(status);
  // The address without its query: the login's query is a long token that says nothing here.
  const where = (location || "nowhere").split("?")[0];
  const got = location || redirect ? `${status} to ${where}` : String(status);
  const refused = (redirect && isLogin(location, team)) || status === 401 || status === 403;
  switch (check.want) {
    case "ok":
      return { pass: status === 200, got };
    case "401":
      return { pass: status === 401, got };
    case "login":
      return { pass: redirect && isLogin(location, team), got };
    case "moved":
      return { pass: redirect && location === check.to, got };
    case "absent":
      // An address that should not exist: refused, or Cloudflare's own "no such Worker" page.
      return { pass: refused || status === 404, got };
    default:
      // Refused by the login: a redirect to it, or a 401 or 403. Any other answer, such as a
      // 400 or 404 from the portal itself, means the request got past the login.
      return { pass: refused, got };
  }
}

async function ask(check) {
  try {
    const res = await fetch(check.url, {
      method: check.method ?? "GET",
      headers: check.headers ?? {},
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
    return { status: res.status, location: res.headers.get("location") ?? "" };
  } catch (e) {
    return { error: String(e?.cause?.code ?? e?.cause?.message ?? e?.message ?? e) };
  }
}

export function parseArgs(argv) {
  let base;
  let site;
  let team;
  let workersDev;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--workers-dev") workersDev = argv[++i];
    else if (a === "--site") site = argv[++i];
    else if (a === "--team") team = argv[++i];
    else if (a.startsWith("-")) return null;
    else base = a;
  }
  const clean = (u) => u?.replace(/\/+$/, "");
  try {
    new URL(base);
    if (site) new URL(site);
    if (workersDev) new URL(workersDev);
  } catch {
    return null;
  }
  if (!team || /[/:\s]/.test(team)) return null;
  return { base: clean(base), site: clean(site), team, workersDev: clean(workersDev) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error(
      "usage: node tools/check-deploy.mjs <portal-url> --team <access-host> [--site url] [--workers-dev url]",
    );
    process.exit(2);
  }
  let failed = 0;
  for (const check of plan(args.base, args.site, args.workersDev)) {
    const { pass, got } = judge(check, await ask(check), args.team);
    if (!pass) failed++;
    console.log(`${pass ? "ok  " : "FAIL"}  ${check.name}  (${got})`);
  }
  console.log(
    failed ? `${failed} check(s) failed: do not sign in or import data yet.` : "All checks passed.",
  );
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
