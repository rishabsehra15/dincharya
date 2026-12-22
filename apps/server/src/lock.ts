/**
 * One server for one folder. Two servers on one folder would work on the same stores or the same
 * credentials without knowing of each other; the second one does not start. The lock is an
 * operating-system lock on a file in the folder, held for the life of the process: when the
 * process ends, however it ends, the system lets it go. There is no lock of a dead process to
 * find and take over, so two starting servers cannot both win.
 */

import { chmodSync } from "node:fs";
import { join } from "node:path";
import { holdFile } from "@dincharya/store/node";

export const LOCK_FILE = "server.lock";

/** Another server, which is running, has the folder. */
export class ServerRunning extends Error {
  override name = "ServerRunning";
}

/**
 * Takes the lock of the folder `dir` and returns the way to give it back. Throws ServerRunning
 * when a running process has it. The lock file itself stays in the folder; it holds nothing.
 */
export function takeLock(dir: string): () => void {
  const path = join(dir, LOCK_FILE);
  const release = holdFile(path);
  if (!release)
    throw new ServerRunning(
      `Another Dincharya server is running on the folder ${dir}. Stop it first; a second server on the same folder is not started.`,
    );
  chmodSync(path, 0o600);
  return release;
}
