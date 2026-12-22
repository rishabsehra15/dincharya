/** Everyone the local server holds. Each person is one `portal-<id>.db` in the data folder. */

import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { LocalRegistry, PERSON_ID } from "@dincharya/portal";
import { openStore } from "@dincharya/store/node";
import { FileTokenStore, loadClient, readSeed } from "./files.ts";

export interface PeopleOptions {
  dataDir: string;
  /** The person a request is for when it names none. */
  defaultId: string;
  /** The Google OAuth client file. */
  clientFile: string;
  /** Where a person's Google token is kept. */
  tokenFile: (id: string) => string;
  /** Where Google sends the browser back after a sign-in. */
  redirectUri: string;
}

export class People extends LocalRegistry {
  constructor(private readonly where: PeopleOptions) {
    const ids = existsSync(where.dataDir)
      ? readdirSync(where.dataDir)
          .sort()
          .map((f) => /^portal-(.+)\.db$/.exec(f)?.[1])
          .filter((id): id is string => Boolean(id && PERSON_ID.test(id)))
      : [];
    super({
      defaultId: where.defaultId,
      ids,
      open: (id) => ({
        id,
        store: openStore(join(where.dataDir, `portal-${id}.db`)),
        tokens: new FileTokenStore(where.tokenFile(id)),
        oauth: { client: () => loadClient(where.clientFile), redirectUri: where.redirectUri },
        basePath: "",
        seed: () => readSeed(People.seedFileIn(where.dataDir, id))?.profile ?? null,
      }),
      // SQLite keeps two more files beside a database while it is in use. The seed goes too: it
      // would give what it holds to the next person with this id.
      remove: (id) => {
        for (const end of ["", "-wal", "-shm"])
          rmSync(join(where.dataDir, `portal-${id}.db${end}`), { force: true });
        rmSync(People.seedFileIn(where.dataDir, id), { force: true });
      },
    });
  }

  private static seedFileIn(dataDir: string, id: string): string {
    return join(dataDir, `seed-${id}.json`);
  }

  /** A person's optional seed file (profile and records loaded at start), beside their database. */
  seedFile(id: string): string {
    return People.seedFileIn(this.where.dataDir, id);
  }
}
