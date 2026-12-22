/**
 * One person in the cloud: a Durable Object with its own SQLite database. It holds the person's
 * store and Google token, serves their API, and syncs from Google on an alarm.
 */

import { DurableObject } from "cloudflare:workers";
import type { Profile } from "@dincharya/engine";
import { LoginRequired } from "@dincharya/google-health";
import {
  type Credentials,
  createPersonApp,
  DEFAULT_BUDGET,
  type PersonApp,
  USER_HEADER,
} from "@dincharya/portal";
import { hasStore, Store } from "@dincharya/store";
import { durableSql } from "@dincharya/store/do";
import { baseOf, type Env, originsOf } from "./env.ts";

/** A finished round is followed by the next one after this long. */
export const SYNC_EVERY_MS = 15 * 60_000;
/** A round with work left goes on after this long. */
export const MORE_MS = 1_000;
/** A person with no alarm set gets one this soon after a request. */
const REARM_MS = 5_000;

/** The host under which the portal's object calls a person's object. */
export const INTERNAL_HOST = "person.internal";

const PERSON_KEY = "personId";
const TOKEN_KEY = "googleToken";

const unknown = () =>
  Response.json({ error: "Dincharya has no such person.", kind: "UnknownPerson" }, { status: 404 });

export class PersonDO extends DurableObject<Env> {
  private person: PersonApp | null = null;

  /**
   * The person, once the portal has made them. Before that nothing is opened, so an object reached
   * under an id that was never added keeps no state.
   */
  private load(): PersonApp | null {
    if (this.person) return this.person;
    const sql = durableSql(this.ctx.storage);
    if (!hasStore(sql)) return null;
    const store = new Store(sql);
    const id = store.get<string>(PERSON_KEY);
    if (!id) return null;
    const env = this.env;
    const base = baseOf(env);
    this.person = createPersonApp({
      id,
      store,
      tokens: {
        read: () => store.get<Credentials>(TOKEN_KEY),
        write: (t) => store.set(TOKEN_KEY, t),
        remove: () => store.unset(TOKEN_KEY),
      },
      oauth: {
        client: () => {
          if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET)
            throw new LoginRequired("Dincharya has no Google OAuth client set up yet.");
          return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUris: [] };
        },
        redirectUri: `${originsOf(env)[0]}${base}/oauth/callback`,
      },
      basePath: base,
      // A sync is the alarm's work: it runs in ticks that each fit one invocation.
      requestSync: () => void this.ctx.storage.setAlarm(Date.now()),
      // One invocation may send 50 requests; long retry chains would use them up.
      attempts: 3,
      // The Worker has checked the Access login and names its user here.
      user: (req) => req.headers.get(USER_HEADER),
    });
    return this.person;
  }

  /** Makes the person: called by the portal's list of people, once, with the facts given for them. */
  private init(id: string, profile: Partial<Profile>): void {
    const store = new Store(durableSql(this.ctx.storage));
    if (store.get<string>(PERSON_KEY)) return;
    store.tx(() => {
      store.set(PERSON_KEY, id);
      if (Object.keys(profile).length) store.set("profile", profile);
    });
  }

  /**
   * Removes everything the person has here: the store with the Google login in it, and the alarm.
   * A sync that is under way keeps a store that is gone; it can write nothing more, and `alarm`
   * sees that the person it began with is no longer the one in memory.
   */
  private async erase(revoke: boolean): Promise<void> {
    const token = revoke && this.load()?.store.get<Credentials>(TOKEN_KEY)?.refresh_token;
    // Google is told to forget the permission too, unless someone else here uses the same account. The deletion here does not wait on its answer
    // being good: a login that has ended already is refused, and is gone either way.
    if (token)
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }).toString(),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    this.person = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // The portal's own calls come under a host of their own; a request from a browser never does.
    const internal = url.hostname === INTERNAL_HOST;
    if (!internal && url.pathname.startsWith("/internal/")) return unknown();
    if (url.pathname === "/internal/init" && req.method === "POST") {
      const body = (await req.json()) as { id: string; profile?: Partial<Profile> };
      this.init(body.id, body.profile ?? {});
      return Response.json({ id: body.id });
    }
    if (url.pathname === "/internal/delete" && req.method === "POST") {
      const { revoke } = (await req.json()) as { revoke: boolean };
      await this.erase(revoke);
      return Response.json({ deleted: true });
    }
    const person = this.load();
    if (!person) return unknown();
    if (url.pathname === "/internal/summary") return Response.json(person.summary());
    if (url.pathname === "/internal/together")
      return Response.json(person.togetherPart(url.searchParams.get("date") ?? undefined));
    if (url.pathname.startsWith("/internal/")) return unknown();
    await this.keepAlarm(person);
    return person.app.fetch(req);
  }

  /** A connected person always has an alarm waiting, whatever stopped the last one. */
  private async keepAlarm(person: PersonApp): Promise<void> {
    if (!person.tokens.status().connected) return;
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + REARM_MS);
  }

  /**
   * One tick of the sync. While a round has work left the next tick comes at once; a finished round
   * is followed by the next one a quarter of an hour later. A person who is not connected has no
   * alarm: signing in sets one. For such a person the tick only closes a round that was under way.
   */
  async alarm(): Promise<void> {
    const person = this.load();
    if (!person) return;
    let wait = SYNC_EVERY_MS;
    try {
      const r = await person.syncer.run({ budget: DEFAULT_BUDGET });
      if (r.more) wait = MORE_MS;
    } catch (e) {
      // A tick that broke is tried again with the next round; a thrown alarm would be retried only
      // a few times and then dropped for good.
      console.error(`sync ${person.id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    // The person was deleted while the tick ran: nothing is read or set any more.
    if (this.person !== person || !person.tokens.status().connected) return;
    await this.ctx.storage.setAlarm(Date.now() + wait);
  }
}
