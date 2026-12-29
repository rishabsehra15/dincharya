/**
 * The portal in the cloud: one Durable Object that holds the accounts and the list of people, and
 * serves the portal's API. Every household gets a portal of its own, made over a list that holds
 * its people only, so a person of another household does not exist for it. Each person's data lives
 * in an object of their own (PersonDO); this one hands requests on and puts shared pages together
 * from each person's part.
 */

import { DurableObject } from "cloudflare:workers";
import type { Profile, TogetherPart } from "@dincharya/engine";
import {
  createPortal,
  guard,
  otherLogin,
  type PersonHandle,
  type PersonInput,
  type PersonSummary,
  type Registry,
  signUpInput,
  USER_HEADER,
} from "@dincharya/portal";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { Accounts, HOME, privateId } from "./accounts.ts";
import { DoorError, doorOf } from "./door.ts";
import { type DurableStub, type Env, originsOf, ownersOf } from "./env.ts";
import { INTERNAL_HOST } from "./person-do.ts";

/** The first person, there from the start; the owner fills in the profile or imports it. */
export const DEFAULT_PERSON = "me";
/** The largest request body, in bytes: a file of a person's records, and room to spare. */
const MAX_BODY = 8_000_000;
/** A person's name and login state may be this old in a list. */
const SUMMARY_TTL_MS = 30_000;

/** The signed-in user of a request, as the Worker named them after checking the login. */
const userOf = (req: Request): string | null => req.headers.get(USER_HEADER)?.trim().toLowerCase() || null;

const INTERNAL = `https://${INTERNAL_HOST}`;

async function read<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new Error(`${what} failed with HTTP ${res.status}`);
  return (await res.json()) as T;
}

export class PortalDO extends DurableObject<Env> {
  /** One portal for each household, each over its own people. */
  private readonly portals = new Map<string, ReturnType<typeof createPortal>>();
  private accounts: Accounts | null = null;
  private front: Hono | null = null;
  /** What lets invited people through to the login, where this deployment has it. */
  private readonly door = doorOf(this.env);
  /** The first person of a new deployment, while they are being made. */
  private first: Promise<void> | null = null;

  private sql<T>(query: string, ...params: unknown[]): T[] {
    return this.ctx.storage.sql.exec(query, ...params).toArray() as T[];
  }

  private stub(id: string): DurableStub {
    return this.env.PERSON.get(this.env.PERSON.idFromName(id));
  }

  private handle(id: string): PersonHandle {
    const stub = this.stub(id);
    return {
      id,
      fetch: (req) => stub.fetch(req),
      summary: async () => read<PersonSummary>(await stub.fetch(`${INTERNAL}/internal/summary`), "summary"),
      togetherPart: async (date) =>
        read<TogetherPart>(
          await stub.fetch(`${INTERNAL}/internal/together${date ? `?date=${date}` : ""}`),
          "together",
        ),
    };
  }

  /**
   * The people of one household. The household that runs the portal has the table `people`; an
   * invited person stands in `guests`, a table that nothing else reads, so that no query for the
   * people of the portal can ever name one.
   */
  private ids(household: string): string[] {
    const rows =
      household === HOME
        ? this.sql<{ id: string }>("SELECT id FROM people ORDER BY pos")
        : this.sql<{ id: string }>("SELECT id FROM guests WHERE household = ?", household);
    return rows.map((r) => r.id);
  }

  /** Everyone, of every household. */
  private everyone(): string[] {
    return this.sql<{ id: string }>("SELECT id FROM people UNION SELECT id FROM guests").map((r) => r.id);
  }

  /** Makes a person's own object. Nothing lists them yet. */
  private async init(id: string, profile: Partial<Profile>): Promise<void> {
    await read(
      await this.stub(id).fetch(`${INTERNAL}/internal/init`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, profile }),
      }),
      "making the person",
    );
  }

  private enlist(id: string, household: string): void {
    if (household === HOME)
      this.sql("INSERT INTO people(id, pos) VALUES(?, (SELECT coalesce(max(pos), -1) + 1 FROM people))", id);
    else this.sql("INSERT INTO guests(id, household) VALUES(?, ?)", id, household);
  }

  /** Adds a person to the household that runs the portal. */
  private async add(id: string, profile: Partial<Profile>): Promise<void> {
    // The person is made first: a list that names someone who does not exist would break every page.
    await this.init(id, profile);
    // Two that were added at the same moment under one name: the second starts again.
    if (this.ids(HOME).includes(id)) throw new Error("someone with this name was added just now");
    this.enlist(id, HOME);
  }

  /** Deletes a person's object. With `revoke`, Google is told to forget the permission too. */
  private async erase(id: string, revoke: boolean): Promise<void> {
    await read(
      await this.stub(id).fetch(`${INTERNAL}/internal/delete`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ revoke }),
      }),
      "deleting the person",
    );
  }

  /**
   * Whether nobody else here uses the same Google account. Google holds one permission for an
   * account and this app: taking it back for one person would end the login of the other.
   */
  private async soleUser(id: string): Promise<boolean> {
    try {
      const { sub } = await this.handle(id).summary();
      if (!sub) return true;
      const others = await Promise.all(
        this.everyone()
          .filter((x) => x !== id)
          .map((x) => this.handle(x).summary()),
      );
      return others.every((o) => o.sub !== sub);
    } catch {
      // Not known: the login here is deleted in any case, and nobody else's is put at risk.
      return false;
    }
  }

  /** The tables, made or brought up to date once for each time the object is loaded. */
  private setUp(): Accounts {
    if (this.accounts) return this.accounts;
    this.sql("CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY, pos INTEGER NOT NULL)");
    this.sql("CREATE TABLE IF NOT EXISTS guests(id TEXT PRIMARY KEY, household TEXT NOT NULL)");
    this.accounts = new Accounts((q, ...p) => this.sql(q, ...p), ownersOf(this.env));
    return this.accounts;
  }

  /** The people of one household, and nobody else: an id of another household gives null. */
  private registry(household: string): Registry {
    return {
      defaultId: async () => this.ids(household)[0] ?? DEFAULT_PERSON,
      ids: async () => this.ids(household),
      get: async (id) => (this.ids(household).includes(id) ? this.handle(id) : null),
      create: async (id, input: PersonInput) => {
        // An account of its own is made by signing up, with its one person, and in no other way.
        // A request that was held back until the account was deleted finds this closed.
        if (household !== HOME) throw new Error("this account is for one person");
        await this.add(id, { ...input });
        return this.handle(id);
      },
      remove: async (id) => {
        // The data goes first: when that fails, the person is still listed and can be removed again.
        await this.erase(id, await this.soleUser(id));
        this.sql("DELETE FROM people WHERE id = ?", id);
      },
    };
  }

  private async portalOf(household: string): Promise<ReturnType<typeof createPortal>> {
    if (household === HOME && !this.ids(HOME).length) {
      // The first requests of a new deployment come together: they wait for the same person.
      this.first ??= this.add(DEFAULT_PERSON, {}).finally(() => {
        this.first = null;
      });
      await this.first;
    }
    let app = this.portals.get(household);
    if (!app) {
      app = createPortal(this.registry(household), {
        origins: originsOf(this.env),
        user: userOf,
        summaryTtlMs: SUMMARY_TTL_MS,
        // Only the household that runs the portal is shared; everyone else is on their own.
        ...(household === HOME ? {} : { maxPeople: 1 }),
        account: (r) => {
          const email = userOf(r);
          if (!email) return null;
          const owner = household === HOME;
          return { email, owner, ...(owner && this.door ? { opensLogin: true } : {}) };
        },
      });
      this.portals.set(household, app);
    }
    return app;
  }

  /**
   * Takes an address off the portal and deletes everything of its household. The data goes first:
   * when that fails, the account is still there and the deletion can be asked for again.
   */
  private async removeAccount(accounts: Accounts, email: string): Promise<void> {
    const household = accounts.privateHousehold(email);
    if (household !== null) {
      for (const id of this.ids(household)) await this.erase(id, await this.soleUser(id));
      this.sql("DELETE FROM guests WHERE household = ?", household);
      this.portals.delete(household);
    }
    accounts.mayPass(email);
    accounts.remove(email);
  }

  /**
   * Has Cloudflare let the right addresses through, where this deployment can. `failed` is what the
   * failure means for the person who asked.
   */
  private async settleDoor(accounts: Accounts, failed: string, joining?: string): Promise<void> {
    if (!this.door) return;
    if (joining) accounts.mayPass(joining);
    let stopped: string[] = [];
    try {
      await this.door.settle(() => {
        const guests = accounts.atTheDoor(joining);
        stopped = guests.stop;
        return guests;
      });
    } catch (e) {
      throw new DoorError(`${(e as DoorError).message} ${failed}`);
    }
    // One of them can have been invited again while Cloudflare was writing: that note stays.
    const { stop } = accounts.atTheDoor();
    accounts.settled(stopped.filter((x) => stop.includes(x)));
  }

  /** What comes before any household's portal: signing up, invitations and leaving. */
  private frontDoor(accounts: Accounts): Hono {
    const app = new Hono();
    app.use("*", guard(originsOf(this.env)) as never);
    app.use(
      "/api/*",
      bodyLimit({
        maxSize: MAX_BODY,
        onError: (c) => c.json({ error: "That is too large.", kind: "TooLarge" }, 413),
      }),
    );
    app.use("/api/*", async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
    });
    app.use("/api/*", async (c, next) => (await otherLogin(c.req.raw, userOf(c.req.raw))) ?? next());
    app.onError((err, c) => {
      if (err instanceof DoorError) return c.json({ error: err.message, kind: err.name }, 503);
      return c.json(
        {
          error:
            err.name === "ZodError" ? "Some of these facts are not valid." : "That did not work. Try again.",
          kind: err.name,
        },
        err.name === "ZodError" ? 400 : 500,
      );
    });
    const deny = (kind: string, error: string, email: string | null) =>
      Response.json({ error, kind, email }, { status: 403, headers: { "Cache-Control": "no-store" } });

    app.post("/api/signup", async (c) => {
      const user = userOf(c.req.raw);
      // Nothing of a login without an open invitation is read.
      if (!user || accounts.of(user).state !== "invited")
        return deny("NotInvited", "There is no open invitation for this address.", user);
      const { email, ...facts } = signUpInput.extend({ email: z.string() }).parse(await c.req.json());
      // The page names the address it was filled in under: another login never gets these facts.
      if (email.toLowerCase() !== user)
        return deny("SignedInChanged", "Another person is signed in now.", user);
      const id = privateId();
      await this.init(id, facts);
      // Both lists change in one step, with nothing awaited between: of two sign-ups that run at
      // the same time one gets the household, and the object the other made is emptied again.
      if (accounts.join(user, id, Date.now())) this.enlist(id, id);
      else await this.erase(id, false);
      return c.json({ ok: true });
    });

    app.use("*", async (c, next) => {
      const user = userOf(c.req.raw);
      const m = user ? accounts.of(user) : ({ state: "none" } as const);
      if (m.state === "invited") return deny("Invited", "This address has not signed up yet.", user);
      if (m.state === "none") return deny("NotInvited", "This address has no invitation.", user);
      return next();
    });

    const ownerOnly = (req: Request) => {
      const m = accounts.of(userOf(req) as string);
      return m.state === "member" && m.owner
        ? null
        : deny("OwnerOnly", "Only the people who run this site can do this.", userOf(req));
    };
    const address = z.string().trim().toLowerCase().max(254).email();

    app.get("/api/invites", (c) => ownerOnly(c.req.raw) ?? c.json(accounts.list()));
    app.post("/api/invites", async (c) => {
      const no = ownerOnly(c.req.raw);
      if (no) return no;
      const { email } = z.object({ email: address }).parse(await c.req.json());
      // The login first: an invitation that the login does not know would lead to a closed door.
      await this.settleDoor(accounts, "Nobody was invited.", email);
      accounts.invite(email, Date.now());
      return c.json(accounts.list());
    });
    app.post("/api/invites/remove", async (c) => {
      const no = ownerOnly(c.req.raw);
      if (no) return no;
      const { email } = z.object({ email: address }).parse(await c.req.json());
      await this.removeAccount(accounts, email);
      await this.settleDoor(
        accounts,
        "The account is removed. Cloudflare still lets the address through to the login, until the next invitation or removal.",
      );
      return c.json(accounts.list());
    });
    app.post("/api/account/delete", async (c) => {
      const user = userOf(c.req.raw) as string;
      const m = accounts.of(user);
      if (m.state !== "member" || m.owner)
        return c.json(
          { error: "The household that runs this site is not deleted here.", kind: "Owner" },
          403,
        );
      await this.removeAccount(accounts, user);
      // The account is gone whatever Cloudflare answers, and its owner does not wait for that. What
      // fails here is done with the next change.
      this.ctx.waitUntil(this.settleDoor(accounts, "").catch(() => {}));
      return c.json({ deleted: true });
    });

    app.all("*", async (c) => {
      const m = accounts.of(userOf(c.req.raw) as string);
      if (m.state !== "member")
        return deny("NotInvited", "This address has no invitation.", userOf(c.req.raw));
      return (await this.portalOf(m.household)).fetch(c.req.raw);
    });
    return app;
  }

  async fetch(req: Request): Promise<Response> {
    if (!ownersOf(this.env).length)
      return Response.json(
        { error: "Dincharya's owners are not set up, so it is closed.", kind: "OwnersNotSetUp" },
        { status: 503 },
      );
    this.front ??= this.frontDoor(this.setUp());
    return this.front.fetch(req);
  }
}
