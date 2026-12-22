/**
 * The path of a request inside the portal, when the portal is served under `base` ("/health"):
 * "/health/api/status" gives "/api/status", "/health" gives "/". Null when the path is outside.
 */
export function stripBase(pathname: string, base: string): string | null {
  if (base === "" || base === "/") return pathname;
  if (pathname === base) return "/";
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : null;
}

/** True for the paths the Worker answers itself; everything else is a file of the web app. */
export function isApiPath(path: string): boolean {
  return path.startsWith("/api/") || path.startsWith("/oauth/");
}

/**
 * Where a request for another host belongs on the portal's own address. The portal has one
 * address; the website's path "/health" is an older name for it, so "/health/sleep" there gives
 * "<origin>/sleep". The origin is the portal's own, never taken from the request.
 */
export function aliasTarget(url: URL, origin: string, alias: string): string {
  const rest = stripBase(url.pathname, alias) ?? "/";
  return `${origin.replace(/\/+$/, "")}${rest}${url.search}`;
}
