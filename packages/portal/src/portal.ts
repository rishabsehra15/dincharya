/**
 * The portal's one HTTP API, over a registry of people. A request names its person in the
 * `X-Dincharya-Person` header and is handed to that person's own API; without the header it is for the
 * default person. The registry hides where a person lives: in this process (Node) or in an object
 * of their own (the cloud), so this code is the same in both.
 */

import {
  earlier,
  MAX_PEOPLE,
  mergeTogether,
  type PersonTone,
  personTone,
  type TogetherPart,
} from "@dincharya/engine";
import { Hono } from "hono";
import { z } from "zod";
import { plainError } from "./errors.ts";
import { guard } from "./guard.ts";
import { dateParam, type PersonSummary, SAME_ACCOUNT_HEADER, TAKEN_ACCOUNTS_HEADER } from "./person.ts";
import { adultBirthDate, profileFields } from "./schemas.ts";
import { personOfState } from "./tokens.ts";

/** One person, wherever they live. */
export interface PersonHandle {
  readonly id: string;
  /** The person's own API (see person.ts). */
  fetch(req: Request): Promise<Response>;
  summary(): Promise<PersonSummary>;
  togetherPart(date?: string): Promise<TogetherPart>;
}

/** Everyone the portal holds, in the order that also decides each person's colour on shared charts. */
export interface Registry {
  /** The person a request is for when it names none. */
  defaultId(): Promise<string>;
  ids(): Promise<string[]>;
  get(id: string): Promise<PersonHandle | null>;
  /** Makes a person with this id and these facts. The portal has checked both. */
  create(id: string, input: PersonInput): Promise<PersonHandle>;
  /** Deletes a person with everything they have here. The portal has checked that they may go. */
  remove(id: string): Promise<void>;
}

export const PERSON_ID = /^[a-z0-9][a-z0-9-]{0,23}$/;

export const personInput = z.object({
  name: z.string().trim().min(1).max(40),
  birthDate: adultBirthDate,
  sex: z.enum(["male", "female"]),
  heightCm: z.number().min(100).max(230),
  /** The address the person signs in to the portal with, so it opens on their own page. */
  email: z.string().trim().toLowerCase().max(254).optional(),
  /** The zone the person lives in; without it, that of the default profile. */
  timeZone: profileFields.shape.timeZone.optional(),
});
export type PersonInput = z.infer<typeof personInput>;

/** A file-safe id from a name: "Maya S." gives "maya-s". */
export function slug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/, "");
}

/** The id for a new person: from their name, with a number when the name is taken. */
export function newPersonId(name: string, taken: readonly string[]): string {
  const base = slug(name) || "person";
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base.slice(0, 22)}-${n}`;
  return id;
}

export class PeopleError extends Error {
  override name = "PeopleError";
}

/**
 * The request header in which the web app says under which login its tab was opened: the `login`
 * word of its last list of people, or an empty value for none. The portal is the authority: a
 * request whose word is not that of the login it comes with now is not carried out.
 */
export const LOGIN_HEADER = "x-dincharya-login";

/**
 * The word for a verified login of the portal: the same for the same address, another for any
 * other, and it does not give the address away. The first 16 hex characters of the SHA-256 of
 * "login", a line break and the address in lower case. Null when there is no user.
 */
export async function loginWord(user: string | null): Promise<string | null> {
  if (!user) return null;
  const text = new TextEncoder().encode(`login\n${user.trim().toLowerCase()}`);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return Array.from(hash.subarray(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Facts for a person who makes their own account: they are the signed-in user, so no address is asked. */
export const signUpInput = personInput
  .omit({ email: true })
  .extend({ timeZone: profileFields.shape.timeZone });

/** Who a login is to the host: shown in Settings. */
export interface AccountInfo {
  email: string;
  /** True for the people who run the portal: they may invite others. */
  owner: boolean;
  /** True where an invitation also lets the address through the login in front of the portal. */
  opensLogin?: boolean;
}

/** The host names the user of each request; lower case, or null when it has no login. */
export type UserOf = (req: Request) => string | null;

/**
 * Refuses an API request whose tab was opened under another login than the one it comes with now
 * (another user took over the browser): nothing of it is handed on, read or written, and the tab
 * is told to load again. An empty word stands for no login. A request without a word is handled
 * as ever.
 */
export async function otherLogin(req: Request, user: string | null): Promise<Response | null> {
  const said = req.headers.get(LOGIN_HEADER);
  if (said === null || (said || null) === (await loginWord(user))) return null;
  return Response.json(
    { error: "Another person is signed in now. The page is loading again.", kind: "SignedInChanged" },
    { status: 409 },
  );
}

export interface PortalOptions {
  /** How many people this portal may hold; at most, and by default, MAX_PEOPLE. */
  maxPeople?: number;
  /** What the host knows about the login of a request, where it has accounts. */
  account?: (req: Request) => AccountInfo | null;
  /** Origins the browser may use. */
  origins: string[];
  /** The address of the signed-in user of a request, when the host knows it (the cloud's login). */
  user?: (req: Request) => string | null;
  /** How long a person's summary may be reused, in milliseconds. 0 asks every time. */
  summaryTtlMs?: number;
  clock?: () => number;
}

export interface PeopleList {
  people: Array<{
    id: string;
    name: string;
    /** False while the person's date of birth, sex and height are only assumed. */
    factsKnown: boolean;
    connected: boolean;
    tone: PersonTone;
    /**
     * The word for the person's Google sign-in, the same as `login.account` in their status. It
     * changes with every sign-in and says nothing about the account. Null with no login.
     */
    account: string | null;
    /** Epoch seconds when Google ends this login, when Google says so; null when it does not end. */
    loginEndsAt: number | null;
    /** Epoch seconds of the end of the last sync, so that everyone sees whose data is old. */
    syncedAt: number | null;
  }>;
  defaultId: string;
  /** The person the signed-in user is, by their address; null when the host has no login or no match. */
  you: string | null;
  /**
   * The word for the login this answer was made for (see `loginWord`); null when the host has no
   * login. The web app sends it back in the header "x-dincharya-login" with every request.
   */
  login: string | null;
  /** True while another person may be added here. */
  canAdd: boolean;
  /** The account that is signed in; null where the host has no accounts (the Mac). */
  signedIn: AccountInfo | null;
}

export function createPortal(registry: Registry, opts: PortalOptions) {
  const app = new Hono();
  const clock = opts.clock ?? Date.now;
  const maxPeople = Math.min(opts.maxPeople ?? MAX_PEOPLE, MAX_PEOPLE);
  const ttl = opts.summaryTtlMs ?? 0;
  const summaries = new Map<string, { at: number; s: PersonSummary }>();

  const handles = async (): Promise<PersonHandle[]> => {
    const out: PersonHandle[] = [];
    for (const id of await registry.ids()) {
      const h = await registry.get(id);
      if (h) out.push(h);
    }
    return out;
  };
  const summaryOf = async (h: PersonHandle): Promise<PersonSummary> => {
    const hit = summaries.get(h.id);
    if (hit && clock() - hit.at < ttl) return hit.s;
    const s = await h.summary();
    summaries.set(h.id, { at: clock(), s });
    return s;
  };
  /**
   * The name of another person who signed in with the same Google account, or null. The accounts
   * are compared by Google's own id of them (`sub`). Everyone is asked now: a sign-in changes a
   * person's account, so an answer kept from before can be out of date.
   */
  const sameAccountAs = async (id: string): Promise<string | null> => {
    const all = await handles();
    const now = await Promise.all(
      all.map(async (h) => {
        const s = await h.summary();
        summaries.set(h.id, { at: clock(), s });
        return s;
      }),
    );
    const mine = now[all.findIndex((h) => h.id === id)]?.sub;
    if (!mine) return null;
    return now.find((s, i) => all[i]?.id !== id && s.sub === mine)?.name ?? null;
  };

  /** The address of the signed-in user of a request, lower case; null when the host has no login. */
  const userOf = (req: Request): string | null => opts.user?.(req)?.trim().toLowerCase() || null;

  /**
   * Google's redirects are handled one at a time, each after the one before it has come to its
   * end. So the accounts the other people hold are read after every earlier sign-in is settled,
   * and two redirects with the same account that come together cannot both be taken.
   */
  let redirects: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = redirects.then(work, work);
    redirects = mine.catch(() => {});
    return mine;
  };

  app.use("*", guard(opts.origins) as never);
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cross-Origin-Opener-Policy", "same-origin");
    if (c.req.path.startsWith("/api/")) c.header("Cache-Control", "no-store");
  });
  app.onError((err, c) =>
    c.json(
      { error: plainError(err), kind: err.name },
      err.name === "ZodError" || err.name === "PeopleError" ? 400 : 500,
    ),
  );

  app.use("/api/*", async (c, next) => (await otherLogin(c.req.raw, userOf(c.req.raw))) ?? next());

  app.get("/api/people", async (c) => {
    const all = await handles();
    const facts = await Promise.all(all.map(summaryOf));
    const user = userOf(c.req.raw);
    const body: PeopleList = {
      people: all.map((h, i) => ({
        id: h.id,
        name: facts[i]?.name ?? h.id,
        factsKnown: facts[i]?.factsKnown ?? true,
        connected: facts[i]?.connected ?? false,
        tone: personTone(i),
        account: facts[i]?.account ?? null,
        loginEndsAt: facts[i]?.loginEndsAt ?? null,
        syncedAt: facts[i]?.syncedAt ?? null,
      })),
      defaultId: await registry.defaultId(),
      you: user ? (all.find((_, i) => facts[i]?.email === user)?.id ?? null) : null,
      login: await loginWord(user),
      canAdd: all.length < maxPeople,
      signedIn: opts.account?.(c.req.raw) ?? null,
    };
    return c.json(body);
  });

  app.post("/api/people", async (c) => {
    const input = personInput.parse(await c.req.json());
    const ids = await registry.ids();
    if (ids.length >= maxPeople)
      throw new PeopleError(
        maxPeople === 1 ? "This account is for one person." : `Dincharya holds at most ${maxPeople} people.`,
      );
    const person = await registry.create(newPersonId(input.name, ids), input);
    return c.json({ id: person.id });
  });

  // The people of a household run it together, so any of them may take another off. The first
  // person stays: a request that names nobody is for them.
  app.delete("/api/people/:id", async (c) => {
    const id = c.req.param("id");
    if (!(await registry.ids()).includes(id))
      return c.json({ error: `Dincharya has no person "${id}".`, kind: "UnknownPerson" }, 404);
    if (id === (await registry.defaultId())) throw new PeopleError("The first person cannot be removed.");
    await registry.remove(id);
    summaries.delete(id);
    return c.json({ removed: true });
  });

  // Everyone on the same charts: the one view that reads more than one person. Each person makes
  // their own part where their data is; only the parts meet here.
  app.get("/api/together", async (c) => {
    const date = dateParam.parse(c.req.query("date"));
    const all = await handles();
    const parts = await Promise.all(all.map((h) => h.togetherPart(date)));
    // Without a date each person gave the day it is where they live. People in two time zones are
    // compared on one day: the one that has come for all of them.
    const day = parts.map((p) => p.date).reduce(earlier);
    return c.json(
      mergeTogether(
        await Promise.all(
          parts.map((p, i) => (p.date === day ? p : (all[i] as PersonHandle).togetherPart(day))),
        ),
      ),
    );
  });

  // Google sends the browser back here with no header: the login's own state says whose it is.
  app.get("/oauth/callback", async (c) => {
    const id = personOfState(c.req.query("state")) ?? (await registry.defaultId());
    const person = (await registry.get(id)) ?? (await registry.get(await registry.defaultId()));
    if (!person) return c.text("This login link has expired. Start again from Settings.", 400);
    return inTurn(async () => {
      try {
        // One Google account belongs to one person. The accounts of everyone else are asked for
        // now, not taken from a summary kept from before, and handed to the person in a header
        // that only the portal sets: a value from the browser is overwritten here.
        const others = (await handles()).filter((h) => h.id !== person.id);
        const taken = (await Promise.all(others.map((h) => h.summary())))
          .map((s) => s.sub)
          .filter((sub): sub is string => Boolean(sub));
        const headers = new Headers(c.req.raw.headers);
        headers.delete(LOGIN_HEADER);
        headers.set(TAKEN_ACCOUNTS_HEADER, encodeURIComponent(JSON.stringify(taken)));
        return await person.fetch(new Request(c.req.raw, { headers }));
      } finally {
        // The sign-in may have changed the person's login: the next list asks them again.
        summaries.delete(person.id);
      }
    });
  });

  app.all("/api/*", async (c) => {
    const id = c.req.header("x-dincharya-person") || (await registry.defaultId());
    const person = PERSON_ID.test(id) ? await registry.get(id) : null;
    if (!person) return c.json({ error: `Dincharya has no person "${id}".`, kind: "UnknownPerson" }, 404);
    // A write may change the person's name, address or login: the next list asks them again.
    if (c.req.method !== "GET" && c.req.method !== "HEAD") summaries.delete(person.id);
    const headers = new Headers(c.req.raw.headers);
    // Only the portal may say these; a value sent by the browser is dropped.
    headers.delete(SAME_ACCOUNT_HEADER);
    headers.delete(TAKEN_ACCOUNTS_HEADER);
    // The word of the tab's login was for the portal alone.
    headers.delete(LOGIN_HEADER);
    if (c.req.method === "GET" && c.req.path === "/api/status") {
      const same = await sameAccountAs(person.id);
      if (same) headers.set(SAME_ACCOUNT_HEADER, encodeURIComponent(same));
    }
    return person.fetch(new Request(c.req.raw, { headers }));
  });

  return app;
}
