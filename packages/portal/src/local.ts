/** A registry whose people all live in this process: the local server, and tests. */

import type { Profile } from "@dincharya/engine";
import { createPersonApp, type PersonApp, type PersonContext } from "./person.ts";
import type { PersonHandle, PersonInput, Registry } from "./portal.ts";

export interface LocalOptions {
  /** The person a request is for when it names none; opened first, so the first colour is theirs. */
  defaultId: string;
  /** People who already have a store, besides the default person. */
  ids: string[];
  /** Opens (or creates) the store and login of one person. */
  open(id: string): PersonContext;
  /** Deletes what `open` made. The person's store is closed by then. */
  remove?(id: string): void;
}

export class LocalRegistry implements Registry {
  private readonly byId = new Map<string, PersonApp>();

  constructor(private readonly opts: LocalOptions) {
    this.open(opts.defaultId);
    for (const id of opts.ids) if (!this.byId.has(id)) this.open(id);
  }

  private open(id: string): PersonApp {
    const person = createPersonApp(this.opts.open(id));
    this.byId.set(id, person);
    return person;
  }

  private handle(p: PersonApp): PersonHandle {
    return {
      id: p.id,
      fetch: async (req) => p.app.fetch(req),
      summary: async () => p.summary(),
      togetherPart: async (date) => p.togetherPart(date),
    };
  }

  async defaultId(): Promise<string> {
    return this.opts.defaultId;
  }

  async ids(): Promise<string[]> {
    return [...this.byId.keys()];
  }

  async get(id: string): Promise<PersonHandle | null> {
    const p = this.byId.get(id);
    return p ? this.handle(p) : null;
  }

  async create(id: string, input: PersonInput): Promise<PersonHandle> {
    const person = this.open(id);
    const facts: Partial<Profile> = { ...input };
    person.store.set("profile", facts);
    return this.handle(person);
  }

  async remove(id: string): Promise<void> {
    const person = this.byId.get(id);
    if (!person) return;
    // The login and the synced data go first, so nothing of them is left if a file cannot be deleted.
    person.login.disconnect();
    this.byId.delete(id);
    person.store.close();
    this.opts.remove?.(id);
  }

  /** The person with this id, for the host's own use (the background sync, the first seed). */
  person(id: string): PersonApp | undefined {
    return this.byId.get(id);
  }

  all(): PersonApp[] {
    return [...this.byId.values()];
  }

  close(): void {
    for (const p of this.byId.values()) p.store.close();
  }
}
