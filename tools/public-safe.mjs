#!/usr/bin/env node
/**
 * Refuses to let private things into the repository: databases, exports, tokens, keys, real
 * e-mail addresses, and the words in your own `.private-words` file. It reads the files Git
 * tracks or is about to track, and prints where it found something, never what it found. A picture
 * is taken only from the two folders that hold pictures of invented people, and the lock file may
 * name no registry but the public one.
 *
 *   node tools/public-safe.mjs            the files as they are on disk
 *   node tools/public-safe.mjs --staged   what is staged for the next commit
 *
 * Exit code 0: nothing found. 1: something was found.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Files that never belong here, by name. */
const BAD_NAME =
  /(^|\/)(data|\.wrangler)\/|\.(db|sqlite3?|csv|pdf|pem|key|p12)(-\w+)?$|(^|\/)(\.env|\.dev\.vars)|(^|\/)(client|token|seed|export|health-portal|dincharya)[-_].*\.json$|(^|\/)wrangler\.(jsonc|toml)$|(^|\/)client\.json$/i;
/** A picture can show a real person's page, and nothing here can read it: it needs a known place. */
const PICTURE = /\.(png|jpe?g|webp|gif|avif|heic|mp4|mov)$/i;
const PICTURE_PLACE = /^(\.github|apps\/web\/public)\//;
const LOCKED = /"resolved": "(?!https:\/\/registry\.npmjs\.org\/|[^":]*")/;

const SECRETS = [
  ["a Google OAuth client id", /\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/],
  ["a Google OAuth client secret", /GOCSPX-[\w-]{20,}/],
  ["a Google access or refresh token", /\bya29\.[\w-]{20,}|\b1\/\/0[\w-]{20,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["an Access audience tag", /ACCESS_AUD"?\s*[:=]\s*"[0-9a-f]{64}"/],
  ["a signed token", /\beyJ[\w-]{20,}\.eyJ[\w-]{20,}\.[\w-]{20,}/],
];
const EMAIL = /[\w.+-]+@([\w-]+(?:\.[\w-]+)*\.[a-z]{2,})/gi;
/** Reserved for examples (RFC 2606), so no real person has an address there. */
const SAFE_DOMAIN = /(^|\.)example(\.(com|org|net))?$/i;

/** What is wrong with one file: a list of `{ line, what }`, without the text itself. */
export function inspect(name, text, words = []) {
  const found = [];
  if (BAD_NAME.test(name)) found.push({ line: 0, what: "a kind of file that holds private data" });
  if (PICTURE.test(name) && !PICTURE_PLACE.test(name))
    found.push({ line: 0, what: "a picture outside the folders for pictures" });
  if (text === null) return found;
  if (name.endsWith("package-lock.json")) {
    text.split("\n").forEach((content, i) => {
      if (LOCKED.test(content)) found.push({ line: i + 1, what: "a package from another registry" });
    });
    return found;
  }
  text.split("\n").forEach((content, i) => {
    for (const [what, re] of SECRETS) if (re.test(content)) found.push({ line: i + 1, what });
    for (const m of content.matchAll(EMAIL))
      if (!SAFE_DOMAIN.test(m[1])) found.push({ line: i + 1, what: "an e-mail address" });
    const low = `${name}\n${content}`.toLowerCase();
    if (words.some((w) => low.includes(w))) found.push({ line: i + 1, what: "one of your private words" });
  });
  return found;
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const BINARY = /\.(png|jpe?g|webp|gif|avif|heic|mp4|mov|ico|woff2?)$/i;

export function readWords(path = ".private-words") {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w && !w.startsWith("#"));
}

/** Every finding in the repository, as lines to print. */
export function scan(staged = false) {
  const names = (
    staged
      ? git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z")
      : git("ls-files", "-c", "-o", "--exclude-standard", "-z")
  )
    .split("\0")
    .filter(Boolean);
  const words = readWords();
  return names.flatMap((name) => {
    if (!staged && !existsSync(name)) return [];
    const text = BINARY.test(name) ? null : staged ? git("show", `:${name}`) : readFileSync(name, "utf8");
    return inspect(name, text, words).map((f) => `${name}${f.line ? `:${f.line}` : ""}  ${f.what}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const found = scan(process.argv.includes("--staged"));
  for (const line of found) console.error(line);
  if (found.length) console.error(`${found.length} private thing(s) found. Nothing should be published.`);
  process.exit(found.length ? 1 : 0);
}
