/**
 * Who may use the portal, and which household each login belongs to.
 *
 * A household is a wall: a request sees the people of its own household and no others. The
 * people who run the portal (OWNER_EMAILS) share the household "home". Everyone else is invited
 * by address and gets a household of their own, for one person, when they sign up.
 *
 * This table holds addresses and dates only, no health data. Membership comes from here and from
 * nothing a person can edit, so an address in a profile never opens a door.
 */

export const HOME = "home";

/** A household of one person has an id that no name can give: `slug` never makes two hyphens in a row. */
const PRIVATE_ID = "u--";

type Sql = <T>(query: string, ...params: unknown[]) => T[];

export type Membership =
  | { state: "member"; household: string; owner: boolean }
  /** Invited, and has not signed up yet. */
  | { state: "invited" }
  | { state: "none" };

export interface Invitation {
  email: string;
  invitedAt: number;
  /** When they signed up; null while the invitation is open. */
  joinedAt: number | null;
}

/** A random id for a private household and its one person. */
export function privateId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return PRIVATE_ID + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export class Accounts {
  constructor(
    private readonly sql: Sql,
    private readonly owners: readonly string[],
  ) {
    sql(
      "CREATE TABLE IF NOT EXISTS accounts(email TEXT PRIMARY KEY, household TEXT, invited_at INTEGER NOT NULL, joined_at INTEGER)",
    );
    // Addresses that Cloudflare may still let through without an account here (see `atTheDoor`).
    sql("CREATE TABLE IF NOT EXISTS loose(email TEXT PRIMARY KEY)");
  }

  of(email: string): Membership {
    if (this.owners.includes(email)) return { state: "member", household: HOME, owner: true };
    const row = this.sql<{ household: string | null }>(
      "SELECT household FROM accounts WHERE email = ?",
      email,
    )[0];
    if (!row) return { state: "none" };
    return row.household === null
      ? { state: "invited" }
      : { state: "member", household: row.household, owner: false };
  }

  list(): Invitation[] {
    return this.sql<Invitation>(
      "SELECT email, invited_at AS invitedAt, joined_at AS joinedAt FROM accounts ORDER BY invited_at",
    );
  }

  /** Invites an address. One that is invited or has joined already stays as it is. */
  invite(email: string, now: number): void {
    if (this.owners.includes(email)) return;
    this.sql("INSERT OR IGNORE INTO accounts(email, household, invited_at) VALUES(?, NULL, ?)", email, now);
  }

  /** Gives an open invitation its household. False when there is no open invitation (any more). */
  join(email: string, household: string, now: number): boolean {
    if (this.of(email).state !== "invited") return false;
    this.sql("UPDATE accounts SET household = ?, joined_at = ? WHERE email = ?", household, now, email);
    return true;
  }

  /**
   * The private household an address signed up with, also when the address runs the portal by now:
   * what it had before is still there, and is still to be deleted with it.
   */
  privateHousehold(email: string): string | null {
    const row = this.sql<{ household: string | null }>(
      "SELECT household FROM accounts WHERE email = ?",
      email,
    )[0];
    return row?.household && row.household !== HOME ? row.household : null;
  }

  /** Takes an address off the list. */
  remove(email: string): void {
    this.sql("DELETE FROM accounts WHERE email = ?", email);
  }

  /**
   * Notes that Cloudflare may let this address through. It is noted before Cloudflare is asked, so
   * an answer that never comes leaves no address there that nobody knows of.
   */
  mayPass(email: string): void {
    this.sql("INSERT OR IGNORE INTO loose(email) VALUES(?)", email);
  }

  /**
   * Whom Cloudflare must let through, and whom it must not any more: everyone with an account or an
   * invitation, against the noted addresses that have neither. Those who run the portal are in
   * neither list: their way in is set up by hand and never touched.
   */
  atTheDoor(joining?: string): { let: string[]; stop: string[] } {
    const guests = [...this.list().map((x) => x.email), ...(joining ? [joining] : [])].filter(
      (x) => !this.owners.includes(x),
    );
    const noted = this.sql<{ email: string }>("SELECT email FROM loose").map((r) => r.email);
    return { let: guests, stop: noted.filter((x) => !guests.includes(x) && !this.owners.includes(x)) };
  }

  /** Forgets noted addresses that Cloudflare has been told about. */
  settled(emails: readonly string[]): void {
    for (const email of emails) this.sql("DELETE FROM loose WHERE email = ?", email);
  }
}
