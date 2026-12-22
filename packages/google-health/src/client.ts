/** A small typed client for the Google Health API v4. Uses fetch only (Node 22 and Workers). */

import { buildFilter, type DataType, pageSizeOf } from "./datatypes.ts";

export const BASE = "https://health.googleapis.com/v4/users/me";

export class ApiError extends Error {
  override name = "ApiError";
  constructor(
    readonly status: number,
    readonly path: string,
    message: string,
  ) {
    super(`HTTP ${status} for ${path}: ${message}`);
  }
}

/** The client was asked for more requests than it is allowed for now (see `allow`). */
export class RequestLimit extends Error {
  override name = "RequestLimit";
}

export interface ClientOptions {
  /** Returns a valid access token; called before every request, so long syncs outlive one token. */
  token: () => Promise<string>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  attempts?: number;
}

export type DataPoint = Record<string, unknown> & { name?: string; dataSource?: Record<string, unknown> };

export interface ListResponse {
  dataPoints?: DataPoint[];
  nextPageToken?: string;
}

const RETRY = new Set([429, 500, 502, 503, 504]);

export class HealthClient {
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly attempts: number;
  /** HTTP requests sent so far, retries included. */
  requests = 0;
  private left = Number.POSITIVE_INFINITY;

  /**
   * Allows `n` more HTTP requests; the next one after that throws RequestLimit and is not sent.
   * A hosted runtime caps the requests of one invocation, so a sync sets its share before it starts.
   */
  allow(n: number): void {
    this.left = n;
  }

  constructor(private readonly opts: ClientOptions) {
    // The global fetch is looked up at each call, so the runtime's own (or a test's) is always used.
    this.fetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.attempts = opts.attempts ?? 5;
  }

  /** One request with retries on rate limits, server errors and network failures. */
  async request<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
    const path = url.split("?")[0] ?? url;
    for (let n = 0; ; n++) {
      const last = n >= this.attempts - 1;
      let res: Response;
      // A login that is refused or has changed is not a network failure: it ends the request at once.
      const token = await this.opts.token();
      if (this.left <= 0) throw new RequestLimit(`request limit reached before ${path}`);
      this.left--;
      this.requests++;
      try {
        const init: RequestInit = {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
        };
        if (body !== undefined) init.body = JSON.stringify(body);
        res = await this.fetch(url, init);
      } catch (e) {
        if (!last) {
          await this.sleep(2 ** (n + 1) * 1000);
          continue;
        }
        throw new ApiError(0, path, `network error: ${(e as Error).message}`);
      }
      if (res.ok) return (await res.json()) as T;
      const text = await res.text();
      if (RETRY.has(res.status) && !last) {
        await this.sleep(2 ** (n + 1) * 1000);
        continue;
      }
      let msg = text.slice(0, 300);
      try {
        msg = (JSON.parse(text) as { error: { message: string } }).error.message;
      } catch {
        /* not JSON: keep the raw text */
      }
      throw new ApiError(res.status, path, msg);
    }
  }

  /** Every data point of `dt` in [start, end), following pages. `method` "reconcile" merges sources. */
  async *points(
    dt: DataType,
    start: number,
    end: number,
    opts: { method?: "list" | "reconcile"; family?: string } = {},
  ): AsyncGenerator<DataPoint> {
    const params = new URLSearchParams({
      filter: buildFilter(dt, start, end),
      pageSize: String(pageSizeOf(dt)),
    });
    if (opts.family) params.set("dataSourceFamily", `users/me/dataSourceFamilies/${opts.family}`);
    const suffix = opts.method === "reconcile" ? ":reconcile" : "";
    for (;;) {
      const url = `${BASE}/dataTypes/${dt.name}/dataPoints${suffix}?${params.toString()}`;
      const page = await this.request<ListResponse & { reconciledDataPoints?: DataPoint[] }>("GET", url);
      for (const p of page.dataPoints ?? page.reconciledDataPoints ?? []) yield p;
      if (!page.nextPageToken) return;
      params.set("pageToken", page.nextPageToken);
    }
  }

  /** Daily totals for an interval type, reconciled across sources by Google. */
  dailyRollUp(dt: DataType, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request("POST", `${BASE}/dataTypes/${dt.name}/dataPoints:dailyRollUp`, body);
  }
}
