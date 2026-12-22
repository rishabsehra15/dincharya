/**
 * The path the app is served under: "/" on the Mac and on the portal's own address, or a sub-path such as "/health/". Vite sets it at
 * build time from DINCHARYA_BASE; every link, API call and asset is built from it.
 */

/** A base path with one slash at each end: "health" gives "/health/", "" gives "/". */
export function normaliseBase(b: string | undefined): string {
  const inner = (b ?? "").replace(/^\/+|\/+$/g, "");
  return inner ? `/${inner}/` : "/";
}

export const BASE = normaliseBase(import.meta.env.BASE_URL);

/** The URL of an API or asset path under the base: "/api/status" gives "/health/api/status". */
export function withBase(path: string, base = BASE): string {
  return `${base}${path.replace(/^\/+/, "")}`;
}

/** The base as the router wants it: no slash at the end, "/" when there is no sub-path. */
export function routerBase(base = BASE): string {
  return base === "/" ? "/" : base.slice(0, -1);
}
