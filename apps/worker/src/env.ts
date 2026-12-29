import type { DurableSqlStorage } from "@dincharya/store/do";

/** The storage of one Durable Object: its SQLite database and its one alarm. */
export interface DurableStorage extends DurableSqlStorage {
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
  deleteAlarm(): Promise<void>;
  deleteAll(): Promise<void>;
}

export interface DurableState {
  storage: DurableStorage;
  /** Lets work go on after the answer was given. */
  waitUntil(work: Promise<unknown>): void;
}

export interface DurableStub {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface DurableNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): DurableStub;
}

/** The Worker's bindings and settings (see wrangler.jsonc). */
export interface Env {
  /** The one object that holds the list of people. */
  PORTAL: DurableNamespace;
  /** One object per person: their data, login and sync. */
  PERSON: DurableNamespace;
  ASSETS?: { fetch(req: Request): Promise<Response> };
  /** The Cloudflare Access team, for example "name.cloudflareaccess.com". */
  ACCESS_TEAM_DOMAIN?: string;
  /** The audience tag of the Access application that guards the portal. */
  ACCESS_AUD?: string;
  /** Origins the browser may use, separated by commas. */
  ORIGINS?: string;
  /** The path the portal is served under. */
  BASE_PATH?: string;
  /**
   * A path of another website, such as "/health", that was the portal's address before. Where that
   * site routes the path to this Worker, its requests are sent on to the portal's own address.
   */
  ALIAS_PATH?: string;
  /**
   * The addresses of the household that runs the portal, separated by commas. They share the first
   * household and may invite others. A secret, not a var: addresses stay out of the repository.
   * While it is empty nobody gets in.
   */
  OWNER_EMAILS?: string;
  /**
   * The Access policy that lets invited people through to the login (see door.ts): the Cloudflare
   * account it belongs to, its id, and a token that may change policies, which is a secret.
   * Without all three an invited address is added in Cloudflare by hand.
   */
  GUEST_POLICY_ACCOUNT?: string;
  GUEST_POLICY_ID?: string;
  GUEST_POLICY_TOKEN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /**
   * Local development only: the user every request is taken to come from, in place of the Access
   * login. It works only when the request is for localhost, and it is never set in wrangler.jsonc.
   */
  DEV_USER?: string;
}

export const DEFAULT_BASE = "";
export const DEFAULT_ORIGIN = "http://localhost:8787";
export const originsOf = (env: Env): string[] =>
  (env.ORIGINS ?? DEFAULT_ORIGIN)
    .split(",")
    // An origin has no path: a slash typed after it would match no request.
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);

export const ownersOf = (env: Env): string[] =>
  (env.OWNER_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

export const baseOf = (env: Env): string => (env.BASE_PATH ?? DEFAULT_BASE).replace(/\/+$/, "");
