/** What the Mac keeps in files: the Google OAuth client, each person's token, and the seed. */

import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";
import type { LabReport, Measurement, Profile } from "@dincharya/engine";
import { type ClientConfig, LoginRequired, parseClientFile } from "@dincharya/google-health";
import type { Credentials, TokenStore } from "@dincharya/portal";

export function loadClient(path: string): ClientConfig {
  if (!existsSync(path)) throw new LoginRequired(`OAuth client file not found at ${path}`);
  return parseClientFile(JSON.parse(readFileSync(path, "utf8")));
}

/** One person's token file, readable by the owner only. */
export class FileTokenStore implements TokenStore {
  constructor(private readonly path: string) {}

  /**
   * The saved credentials, or null when there are none. A file that cannot be read as credentials
   * (cut short, emptied, not a token) is no login: the person shows as not connected and can sign
   * in again, which replaces the file.
   */
  read(): Credentials | null {
    try {
      const t = JSON.parse(readFileSync(this.path, "utf8")) as Partial<Credentials> | null;
      const whole =
        t !== null &&
        typeof t === "object" &&
        typeof t.access_token === "string" &&
        typeof t.refresh_token === "string" &&
        typeof t.expires_at === "number";
      return whole ? (t as Credentials) : null;
    } catch {
      return null;
    }
  }

  /** Removes the token file; does nothing when there is none. */
  remove(): void {
    rmSync(this.path, { force: true });
  }

  /**
   * Replaces the file whole: the credentials go into a new owner-only file beside it, which then
   * takes its name. A reader, or a start after a crash, finds the old file or the new one, never
   * a part of one.
   */
  write(t: Credentials): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const next = `${this.path}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      const fd = openSync(next, "wx", 0o600);
      try {
        writeSync(fd, JSON.stringify(t));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(next, this.path);
    } catch (e) {
      rmSync(next, { force: true });
      throw e;
    }
  }
}

export interface SeedFile {
  profile?: Partial<Profile>;
  records?: { inbodyFiles?: string[]; labs?: LabReport[]; measurements?: Measurement[] };
}

/** A person's optional seed file (profile and records loaded at start), or null when there is none. */
export function readSeed(path: string): SeedFile | null {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as SeedFile) : null;
}
