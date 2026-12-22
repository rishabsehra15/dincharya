/**
 * Lets the app run without a server, for the public sample: its requests to the API are answered
 * by a worker of the page. Any other request goes out as always.
 */

import { BASE } from "../base.ts";

export interface Ask {
  id: number;
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface Answer {
  id: number;
  status: number;
  type: string;
  body: string;
}

/** What `startSample` needs of a worker. */
type Desk = Pick<Worker, "postMessage" | "addEventListener">;

export function startSample(desk: Desk): void {
  const waiting = new Map<number, (a: Answer) => void>();
  let last = 0;
  desk.addEventListener("message", (e) => {
    const answer = (e as MessageEvent<Answer>).data;
    waiting.get(answer.id)?.(answer);
    waiting.delete(answer.id);
  });
  const out = window.fetch.bind(window);
  const api = `${BASE}api/`;
  window.fetch = async (input, init) => {
    const req = new Request(input instanceof Request ? input : new URL(String(input), location.href), init);
    const url = new URL(req.url);
    if (url.origin !== location.origin || !url.pathname.startsWith(api)) return out(input, init);
    // The sample's server stands at the root, as every Dincharya server does.
    url.pathname = url.pathname.slice(BASE.length - 1);
    const id = ++last;
    const body = req.method === "GET" || req.method === "HEAD" ? null : await req.text();
    const answer = await new Promise<Answer>((done) => {
      waiting.set(id, done);
      const ask: Ask = {
        id,
        url: url.href,
        method: req.method,
        headers: Object.fromEntries(req.headers),
        body,
      };
      desk.postMessage(ask);
    });
    return new Response(answer.body, { status: answer.status, headers: { "content-type": answer.type } });
  };
}
