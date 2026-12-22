/**
 * The portal with two invented people, to look at it without a Google account. Nothing is stored
 * and nothing is asked of Google: every number is made up by data.ts. It needs nothing from the
 * machine it runs on, so it answers in a browser as well as in a server.
 */

import { type Analysis, analyse, type DataSet, METHODS, todayIn, togetherPart } from "@dincharya/engine";
import { createPortal, dateParam, type PersonHandle, type Registry, VIEWS } from "@dincharya/portal";
import { Hono } from "hono";
import { demoClock, demoData, INVENTED } from "./data.ts";

export { demoClock, demoData } from "./data.ts";

const now = () => demoClock(Math.floor(Date.now() / 1000));

const readOnly = () =>
  Response.json({ error: "This is a demo: nothing is saved.", kind: "Demo" }, { status: 403 });

function person(id: string): PersonHandle {
  let data: { at: number; ds: DataSet } | null = null;
  const cache = new Map<string, Analysis>();
  const of = (date?: string): Analysis => {
    const at = now();
    if (data === null || data.at !== at) {
      data = { at, ds: demoData(id, at) };
      cache.clear();
    }
    const day = date ?? data.ds.date;
    let a = cache.get(day);
    if (!a) {
      a = analyse({ ...data.ds, date: day });
      // A few days are kept: the one on screen and those beside it.
      if (cache.size >= 4) cache.delete(cache.keys().next().value as string);
      cache.set(day, a);
    }
    return a;
  };
  const name = INVENTED[id]?.profile.name ?? id;
  const app = new Hono();
  // Only a date that is no date gets this far.
  app.onError((err, c) => c.json({ error: "This is not a valid request.", kind: err.name }, 400));
  app.get("/api/status", (c) =>
    c.json({
      person: id,
      profile: { name, timeZone: "Europe/London", today: todayIn("Europe/London", now()) },
      login: {
        connected: true,
        needsLogin: false,
        account: "demo",
        refreshExpiresAt: null,
        daysLeft: null,
        sameAccountAs: null,
      },
      sync: { running: false, startedAt: null, finishedAt: null, current: null, errors: {} },
      lastSync: { finishedAt: now(), errors: {} },
      version: 1,
    }),
  );
  app.get("/api/methods", (c) => c.json(METHODS));
  app.get("/api/profile", (c) => c.json(of().ds.profile));
  for (const [view, make] of Object.entries(VIEWS))
    app.get(`/api/${view}`, (c) => c.json(make(of(dateParam.parse(c.req.query("date"))))));
  app.all("*", readOnly);
  return {
    id,
    fetch: async (req) => app.fetch(req),
    summary: async () => ({
      name,
      factsKnown: true,
      connected: true,
      loginEndsAt: null,
      syncedAt: now(),
      sub: null,
      account: "demo",
      email: "",
    }),
    togetherPart: async (date) => togetherPart({ id, name, a: of(date) }),
  };
}

/** The demo's portal, without the files of the web app. */
export function demoPortal(origins: string[]) {
  const people = new Map(Object.keys(INVENTED).map((id) => [id, person(id)]));
  const registry: Registry = {
    defaultId: async () => "me",
    ids: async () => [...people.keys()],
    get: async (id) => people.get(id) ?? null,
    create: async () => {
      throw new Error("the demo adds nobody");
    },
    remove: async () => {
      throw new Error("the demo removes nobody");
    },
  };
  return createPortal(registry, { origins, maxPeople: people.size });
}
