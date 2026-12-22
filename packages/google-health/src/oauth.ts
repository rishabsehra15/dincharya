/**
 * Google OAuth 2.0 for one person's own data: authorization code with PKCE, and refresh.
 * Uses only fetch and Web Crypto, so it runs in Node 22 and in Cloudflare Workers.
 */

export const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";

const PREFIX = "https://www.googleapis.com/auth/googlehealth.";
/**
 * "openid" comes first, as Google's OpenID Connect page asks: with it the token endpoint also
 * says which Google account signed in (see `googleSub`). The rest are read-only health scopes.
 */
export const SCOPES = [
  "openid",
  `${PREFIX}activity_and_fitness.readonly`,
  `${PREFIX}health_metrics_and_measurements.readonly`,
  `${PREFIX}sleep.readonly`,
] as const;

export interface ClientConfig {
  clientId: string;
  clientSecret: string;
  redirectUris: string[];
}

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  /** Epoch seconds when the access token stops working. */
  expires_at: number;
  scope?: string;
  token_type?: string;
  /** Epoch seconds when Google ends the refresh token, when it says so (Testing status: 7 days). */
  refresh_expires_at?: number;
}

/** No usable login: the person must sign in again. */
export class LoginRequired extends Error {
  override name = "LoginRequired";
}

export function parseClientFile(json: unknown): ClientConfig {
  const raw = json as Record<
    string,
    { client_id?: string; client_secret?: string; redirect_uris?: string[] }
  >;
  const body = raw?.installed ?? raw?.web;
  if (!body?.client_id || !body.client_secret) throw new Error("not a Google OAuth client file");
  return {
    clientId: body.client_id,
    clientSecret: body.client_secret,
    redirectUris: body.redirect_uris ?? [],
  };
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export function buildAuthUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
}): string {
  const q = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    access_type: "offline",
    // The account chooser is shown every time: a household shares one browser, and the portal must
    // not link whichever account happens to be signed in.
    prompt: "consent select_account",
    scope: SCOPES.join(" "),
    state: opts.state,
    code_challenge: opts.challenge,
    code_challenge_method: "S256",
  });
  return `${AUTH_URL}?${q.toString()}`;
}

type Post = (url: string, form: Record<string, string>) => Promise<Record<string, unknown>>;

export const postForm: Post = async (url, form) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = String(body.error ?? `http ${res.status}`);
    if (code === "invalid_grant") {
      throw new LoginRequired(
        "Google refused the saved login. In Testing status it ends after 7 days. Sign in again.",
      );
    }
    throw new Error(`token request failed: ${code}: ${String(body.error_description ?? "")}`);
  }
  return body;
};

/** Turn Google's token response into a TokenSet; keep the old refresh token when none is sent. */
export function stamp(raw: Record<string, unknown>, now: number, old?: TokenSet): TokenSet {
  const refresh = (raw.refresh_token as string | undefined) ?? old?.refresh_token;
  if (!refresh) throw new Error("Google sent no refresh token");
  const out: TokenSet = {
    access_token: String(raw.access_token),
    refresh_token: refresh,
    expires_at: now + Number(raw.expires_in ?? 3600),
  };
  if (raw.scope) out.scope = String(raw.scope);
  if (raw.token_type) out.token_type = String(raw.token_type);
  if (raw.refresh_token_expires_in) out.refresh_expires_at = now + Number(raw.refresh_token_expires_in);
  else if (old?.refresh_expires_at) out.refresh_expires_at = old.refresh_expires_at;
  return out;
}

/** Google did not say, in a way the portal can use, which account signed in. */
export class NoAccount extends Error {
  override name = "NoAccount";
}

/**
 * The Google account of a sign-in: the `sub` of the ID token that the token endpoint sent, "unique
 * among all Google Accounts and never reused". The token comes straight from Google over TLS in
 * answer to the portal's own request, so its signature is not checked (Google's OpenID Connect
 * page says this is safe); who it is from, whom it is for and its end are checked.
 */
export function googleSub(idToken: unknown, clientId: string, now: number): string {
  let claims: Record<string, unknown>;
  try {
    const payload = String(idToken).split(".")[1] ?? "";
    const b64 = payload.replaceAll("-", "+").replaceAll("_", "/");
    claims = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))),
    ) as Record<string, unknown>;
  } catch {
    throw new NoAccount("Google sent no ID token that can be read");
  }
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com")
    throw new NoAccount("the ID token is not from Google");
  if (claims.aud !== clientId) throw new NoAccount("the ID token is for another application");
  if (typeof claims.exp !== "number" || claims.exp <= now) throw new NoAccount("the ID token has ended");
  if (typeof claims.sub !== "string" || !claims.sub) throw new NoAccount("the ID token names no account");
  return claims.sub;
}

/**
 * The credentials of a finished sign-in, and the Google account that signed in. `clock` gives the
 * time in epoch seconds. The access token counts from the moment it was asked for; the ID token
 * is checked at the moment the answer is there, since it must not have ended by then.
 */
export async function exchangeCode(
  client: ClientConfig,
  code: string,
  redirectUri: string,
  verifier: string,
  post: Post = postForm,
  clock: () => number = () => Math.floor(Date.now() / 1000),
): Promise<{ token: TokenSet; sub: string }> {
  const asked = clock();
  const raw = await post(TOKEN_URL, {
    code,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
    code_verifier: verifier,
  });
  // The account first: without it the sign-in is no sign-in, and its tokens are not used.
  const sub = googleSub(raw.id_token, client.clientId, clock());
  return { token: stamp(raw, asked), sub };
}

export async function refresh(
  client: ClientConfig,
  token: TokenSet,
  post: Post = postForm,
  now = Math.floor(Date.now() / 1000),
): Promise<TokenSet> {
  const raw = await post(TOKEN_URL, {
    client_id: client.clientId,
    client_secret: client.clientSecret,
    refresh_token: token.refresh_token,
    grant_type: "refresh_token",
  });
  return stamp(raw, now, token);
}

/** The authorization code from a redirect URL, after checking `state`. */
export function parseRedirect(url: string, state: string): string {
  const q = new URL(url.trim(), "http://127.0.0.1").searchParams;
  const err = q.get("error");
  if (err) throw new Error(`Google returned an error: ${err}`);
  if (q.get("state") !== state)
    throw new Error("state mismatch: this redirect does not belong to this login");
  const code = q.get("code");
  if (!code) throw new Error("no authorization code in the redirect URL");
  return code;
}
