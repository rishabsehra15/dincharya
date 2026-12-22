/**
 * The sample's server, in a worker of the page: two invented people, and the same code that
 * answers on a real server. Nothing leaves the browser.
 */

import { demoPortal } from "@dincharya/demo";
import type { Answer, Ask } from "./start.ts";

let portal: ReturnType<typeof demoPortal> | null = null;

self.onmessage = async (e: MessageEvent<Ask>) => {
  const { id, url, method, headers, body } = e.data;
  portal ??= demoPortal([new URL(url).origin]);
  const res = await portal.fetch(new Request(url, { method, headers, ...(body === null ? {} : { body }) }));
  const answer: Answer = {
    id,
    status: res.status,
    type: res.headers.get("content-type") ?? "application/json",
    body: await res.text(),
  };
  self.postMessage(answer);
};
