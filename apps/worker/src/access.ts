/**
 * Checks the token Cloudflare Access adds to every request it lets through. The login itself is
 * Access's work, at the edge; this is the second lock, so a request that reaches the Worker some
 * other way is still refused. Web Crypto only.
 */

export class AccessError extends Error {
  override name = "AccessError";
}

export interface AccessUser {
  email: string;
  sub: string;
}

export interface AccessConfig {
  /** "name.cloudflareaccess.com", with or without "https://". */
  teamDomain: string;
  /** The audience tag of the Access application. */
  aud: string;
}

interface Jwk {
  kid: string;
  kty: string;
  alg?: string;
  n: string;
  e: string;
}

/** A key as Web Crypto holds it; named this way because the type has no global name on every runtime. */
type VerifyKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

const KEYS_TTL_MS = 3_600_000;
/** An unknown key id asks Access for its keys again, but not more often than this. */
const REFETCH_MS = 60_000;
const SKEW_S = 60;

const cache = new Map<string, { at: number; keys: Map<string, VerifyKey> }>();

/** Forgets the keys kept in memory; for tests. */
export function forgetAccessKeys(): void {
  cache.clear();
}

function bytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replaceAll("-", "+").replaceAll("_", "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function json(part: string): Record<string, unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(bytes(part))) as Record<string, unknown>;
  } catch {
    throw new AccessError("the login token is not readable");
  }
}

export const issuerOf = (teamDomain: string): string =>
  `https://${teamDomain.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;

async function keyFor(
  issuer: string,
  kid: string,
  now: number,
  fetcher: typeof fetch,
): Promise<VerifyKey | null> {
  const hit = cache.get(issuer);
  const known = hit?.keys.get(kid);
  if (hit && known && now - hit.at < KEYS_TTL_MS) return known;
  if (hit && !known && now - hit.at < REFETCH_MS) return null;
  const res = await fetcher(`${issuer}/cdn-cgi/access/certs`);
  if (!res.ok) throw new AccessError(`the login keys could not be read (HTTP ${res.status})`);
  const body = (await res.json()) as { keys?: Jwk[] };
  const keys = new Map<string, VerifyKey>();
  for (const k of body.keys ?? []) {
    if (k.kty !== "RSA") continue;
    keys.set(
      k.kid,
      await crypto.subtle.importKey(
        "jwk",
        { kty: "RSA", n: k.n, e: k.e, alg: "RS256", ext: true },
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      ),
    );
  }
  cache.set(issuer, { at: now, keys });
  return keys.get(kid) ?? null;
}

/**
 * The signed-in user of an Access token, after checking its signature against the team's keys,
 * its issuer, its audience and its dates. Throws AccessError for anything else.
 */
export async function verifyAccessJwt(
  token: string,
  cfg: AccessConfig,
  opts: { now?: number; fetch?: typeof fetch } = {},
): Promise<AccessUser> {
  const nowMs = opts.now ?? Date.now();
  const parts = token.split(".");
  if (parts.length !== 3) throw new AccessError("the login token is not a signed token");
  const [h, p, s] = parts as [string, string, string];
  const header = json(h);
  if (header.alg !== "RS256" || typeof header.kid !== "string")
    throw new AccessError("the login token is signed in a way Dincharya does not accept");
  const issuer = issuerOf(cfg.teamDomain);
  const key = await keyFor(issuer, header.kid, nowMs, opts.fetch ?? fetch);
  if (!key) throw new AccessError("the login token is signed with a key the team does not have");
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    bytes(s),
    new TextEncoder().encode(`${h}.${p}`),
  );
  if (!ok) throw new AccessError("the login token's signature is wrong");

  const claims = json(p);
  const now = nowMs / 1000;
  if (claims.iss !== issuer) throw new AccessError("the login token is from another team");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!cfg.aud || !aud.includes(cfg.aud)) throw new AccessError("the login token is for another application");
  if (typeof claims.exp !== "number" || claims.exp <= now) throw new AccessError("the login has ended");
  if (typeof claims.nbf === "number" && claims.nbf > now + SKEW_S)
    throw new AccessError("the login token is not valid yet");
  if (typeof claims.email !== "string" || !claims.email)
    throw new AccessError("the login token names no person");
  return { email: claims.email.toLowerCase(), sub: String(claims.sub ?? "") };
}
