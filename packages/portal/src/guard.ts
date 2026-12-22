/**
 * Rejects requests that did not come from the portal's own pages: a foreign host (DNS rebinding),
 * a cross-site write, or a write without the header only the portal's own script sends.
 */
export function guard(origins: string[]) {
  const hosts = new Set(origins.map((o) => new URL(o).host));
  return async (
    c: {
      req: { header: (k: string) => string | undefined; method: string; url: string };
      text: (s: string, code: 403) => Response;
    },
    next: () => Promise<void>,
  ) => {
    // A request handed on inside the cloud carries its host in the URL, not always in a header.
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    if (!hosts.has(host)) return c.text("forbidden host", 403);
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const site = c.req.header("sec-fetch-site");
      const origin = c.req.header("origin");
      if (c.req.header("x-dincharya-request") !== "1") return c.text("missing request header", 403);
      if (site && site !== "same-origin" && site !== "none") return c.text("cross-site request", 403);
      if (origin && !origins.includes(origin)) return c.text("foreign origin", 403);
    }
    await next();
  };
}
