/**
 * The Worker in front of the portal. Every request runs it: the API, the OAuth redirect and the
 * files of the web app. Every request must carry a valid Cloudflare Access login, which is checked
 * again here; an API request is then handed to the portal's object.
 */

import { USER_HEADER } from "@dincharya/portal";
import { AccessError, verifyAccessJwt } from "./access.ts";
import { aliasTarget, isApiPath, stripBase } from "./base.ts";
import { baseOf, type Env, originsOf } from "./env.ts";

export { PersonDO } from "./person-do.ts";
export { PortalDO } from "./portal-do.ts";

const refuse = (status: number, kind: string, error: string) =>
  Response.json({ error, kind }, { status, headers: { "Cache-Control": "no-store" } });

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The signed-in user of a request, or the response that refuses it. Nothing passes without a login. */
export async function authenticate(req: Request, env: Env): Promise<{ email: string } | Response> {
  if (env.DEV_USER && LOCAL.has(new URL(req.url).hostname)) return { email: env.DEV_USER.toLowerCase() };
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD)
    return refuse(503, "AccessNotSetUp", "Dincharya's login is not set up, so it is closed.");
  const token = req.headers.get("cf-access-jwt-assertion");
  if (!token) return refuse(403, "AccessDenied", "This request did not come through Dincharya's login.");
  try {
    return await verifyAccessJwt(token, { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD });
  } catch (e) {
    if (e instanceof AccessError)
      return refuse(403, "AccessDenied", `The login was not accepted: ${e.message}.`);
    // The token could not be checked at all (the team's keys were not reachable): closed, not open.
    return refuse(503, "AccessUnavailable", "The login could not be checked just now. Try again.");
  }
}

const CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/**
 * A file of the web app with the headers every page of the portal carries. A built file under
 * /assets/ has its content in its name and may be kept for good; the app's page itself (also the
 * answer for a path that is no file) is asked for again each time, so a new version is seen.
 */
export function asPage(res: Response, path: string): Response {
  const h = new Headers(res.headers);
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "no-referrer");
  h.set("X-Robots-Tag", "noindex, nofollow");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Content-Security-Policy", CSP);
  const html = (h.get("content-type") ?? "").includes("text/html");
  h.set(
    "Cache-Control",
    path.startsWith("/assets/") && !html ? "private, max-age=31536000, immutable" : "private, no-cache",
  );
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // The portal has one address. On a website that routes an older path here, that path is sent on
    // and anything else goes to the website untouched. Any other address is a setting that is wrong.
    const home = originsOf(env)[0] as string;
    if (url.host !== new URL(home).host && !LOCAL.has(url.hostname)) {
      const alias = env.ALIAS_PATH;
      if (!alias)
        return refuse(421, "WrongAddress", "This is not the address in ORIGINS, so nothing is served here.");
      return stripBase(url.pathname, alias) === null
        ? fetch(req)
        : Response.redirect(aliasTarget(url, home, alias), 301);
    }
    const path = stripBase(url.pathname, baseOf(env));
    if (path === null) return new Response("Not found", { status: 404 });

    // Nothing is served without a login, the files of the web app included.
    const user = await authenticate(req, env);
    if (user instanceof Response) return user;
    if (!isApiPath(path)) {
      if (!env.ASSETS) return new Response("Not found", { status: 404 });
      return asPage(await env.ASSETS.fetch(req), path);
    }

    url.pathname = path;
    const headers = new Headers(req.headers);
    headers.set(USER_HEADER, user.email);
    const portal = env.PORTAL.get(env.PORTAL.idFromName("portal"));
    return portal.fetch(new Request(url, new Request(req, { headers })));
  },
};
