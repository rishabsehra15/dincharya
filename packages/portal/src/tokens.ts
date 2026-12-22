/** One person's Google login: where the token is kept, how it is refreshed, and the sign-in itself. */

import {
  buildAuthUrl,
  type ClientConfig,
  exchangeCode,
  LoginRequired,
  pkceChallenge,
  type postForm,
  randomToken,
  refresh,
  type TokenSet,
} from "@dincharya/google-health";
import type { Store } from "@dincharya/store";
import { accountOf, FIRST_GEN, ROUND, setAccount } from "./account.ts";

/** A person's Google credentials as they are kept. */
export interface Credentials extends TokenSet {
  /** The sign-in these credentials came from (see account.ts). Credentials from before sign-ins had names have none. */
  gen?: string;
  /** True once Google has refused these credentials: the person must sign in again. */
  needs_login?: boolean;
}

/** Where one person's Google token is kept: a file on the Mac, the person's own storage in the cloud. */
export interface TokenStore {
  read(): Credentials | null;
  write(t: Credentials): void;
  /** Removes the saved credentials; does nothing when there are none. */
  remove(): void;
}

export interface OAuthSettings {
  /** The Google OAuth client; throws LoginRequired when the portal has none. */
  client(): ClientConfig;
  /** Where Google sends the browser back after a sign-in. */
  redirectUri: string;
}

export interface LoginStatus {
  connected: boolean;
  refreshExpiresAt: number | null;
  daysLeft: number | null;
  /** True when the saved login cannot be used and only a new sign-in helps. */
  needsLogin: boolean;
  /**
   * A word for the sign-in the person's data is read under. It changes with every sign-in and
   * with nothing else, and says nothing about the Google account. Null when no login is saved.
   */
  account: string | null;
}

const genOf = (t: Credentials): string => t.gen ?? FIRST_GEN;

type Post = typeof postForm;

const SIGN_IN_AGAIN = "This Google login cannot be used any more. Sign in again in Settings.";

/**
 * A valid access token on demand, and whether the person is connected. Only the credentials of
 * the sign-in the store's history is read under are used: `gen` gives that sign-in's name.
 */
export class Tokens {
  /** The refresh under way, with the credentials it is for: their sign-in and refresh token. */
  private pending: { of: string; done: Promise<TokenSet> } | null = null;

  constructor(
    private readonly store: TokenStore,
    private readonly oauth: OAuthSettings,
    private readonly gen: () => string,
    private readonly post?: Post,
  ) {}

  /** The saved credentials when they are of the sign-in in use and Google has not refused them. */
  private usable(): Credentials | null {
    const t = this.store.read();
    return t && !t.needs_login && genOf(t) === this.gen() ? t : null;
  }

  /**
   * The saved credentials, read now, when they are still the ones a refresh began from: of the
   * same sign-in, which is still the store's, and with the same refresh token. A write that
   * follows an answer from Google is made only over these, in the same step as this read, so
   * that it never lands on credentials that someone else saved in the meantime.
   */
  private still(from: Credentials): Credentials | null {
    const now = this.store.read();
    const same =
      now &&
      genOf(now) === genOf(from) &&
      now.refresh_token === from.refresh_token &&
      this.gen() === genOf(from);
    return same ? now : null;
  }

  /**
   * A valid access token, refreshed when under two minutes remain. Callers that hold the same
   * credentials share one refresh; a caller that holds other credentials never joins it. A
   * refresh belongs to the sign-in it was started for: when the person has signed in again in
   * the meantime, its result is not saved and the caller gets LoginRequired. Its result is
   * saved only over the credentials it began from (see `still`).
   */
  async accessToken(now = () => Math.floor(Date.now() / 1000)): Promise<string> {
    if (!this.store.read())
      throw new LoginRequired("No Google login saved. Connect your account in Settings.");
    const t = this.usable();
    if (!t) throw new LoginRequired(SIGN_IN_AGAIN);
    if (t.expires_at - now() > 120) return t.access_token;
    const gen = genOf(t);
    const of = `${gen}\n${t.refresh_token}`;
    if (this.pending?.of !== of) {
      const entry = { of, done: refresh(this.oauth.client(), t, this.post) };
      this.pending = entry;
      const clear = () => {
        if (this.pending === entry) this.pending = null;
      };
      entry.done.then(clear, clear);
    }
    let fresh: TokenSet;
    try {
      fresh = await this.pending.done;
    } catch (e) {
      // Google refused the credentials: noted against these very credentials, if they are
      // still the saved ones.
      const refused = e instanceof LoginRequired ? this.still(t) : null;
      if (refused) this.store.write({ ...refused, needs_login: true });
      throw e;
    }
    // A token of an earlier sign-in is not given out.
    if (this.gen() !== gen) throw new LoginRequired(SIGN_IN_AGAIN);
    if (this.still(t)) this.store.write({ ...fresh, gen });
    return fresh.access_token;
  }

  status(now = Math.floor(Date.now() / 1000)): LoginStatus {
    const none = { connected: false, refreshExpiresAt: null, daysLeft: null };
    if (!this.store.read()) return { ...none, needsLogin: false, account: null };
    const account = this.gen();
    const t = this.usable();
    if (!t) return { ...none, needsLogin: true, account };
    const exp = t.refresh_expires_at ?? null;
    // A login that Google has ended by its date is as one it refuses: it asks for a new sign-in,
    // and what was synced through it is still here.
    const over = exp !== null && exp <= now;
    return {
      connected: !over,
      refreshExpiresAt: exp,
      daysLeft: exp === null ? null : Math.max(0, (exp - now) / 86_400),
      needsLogin: over,
      account,
    };
  }
}

interface PendingLogin {
  /** Names this try. A newer `start` replaces the pending sign-in, and with it this name. */
  attempt: string;
  state: string;
  verifier: string;
  redirectUri: string;
  created: number;
  /** The signed-in user of the portal who started it, where the host has a login; else null. */
  user: string | null;
}

const PENDING = "pendingLogin";
const LOGIN_MINUTES = 10;

/**
 * The person a sign-in belongs to, read from its `state` ("<person>.<random>"), or null. The portal
 * uses it to hand Google's redirect to the right person; that person still checks the whole state.
 */
export function personOfState(state: string | undefined | null): string | null {
  const id = /^([a-z0-9][a-z0-9-]{0,23})\.[A-Za-z0-9_-]{16,}$/.exec(state ?? "")?.[1];
  return id ?? null;
}

/** A newer sign-in replaced this one before it was finished: its exchange came back late, or its credentials came too late to be saved. */
export class LoginReplaced extends Error {
  override name = "LoginReplaced";
}

/** The Google account of this sign-in is linked to another person of the portal. */
export class AccountInUse extends Error {
  override name = "AccountInUse";
}

/**
 * Browser sign-in: `start` gives Google's URL; `finish` handles the redirect back. A sign-in is
 * bound to the portal user who started it, so that nobody else can link their own Google account
 * to this person by bringing the redirect back.
 *
 * A sign-in is the one place where the Google account of a person's history is decided. Google
 * says which account signed in (the `sub` of its ID token), and `finish` settles everything in
 * one transaction of the person's store: a history of another account goes, and the store gets
 * the new generation. Syncs never decide this and never delete history.
 *
 * One Google account belongs to one person of the portal. `finish` is told which accounts the
 * other people hold, and a sign-in with one of them is refused before anything is changed.
 */
export class LoginFlow {
  constructor(
    private readonly person: string,
    private readonly store: Store,
    private readonly tokens: TokenStore,
    private readonly oauth: OAuthSettings,
    private readonly post?: Post,
    private readonly clock: () => number = Date.now,
  ) {}

  /** A new sign-in. It replaces one that was under way: only the newest can be finished. */
  async start(user: string | null = null): Promise<string> {
    const client = this.oauth.client();
    const state = `${this.person}.${randomToken(24)}`;
    const verifier = randomToken(48);
    const pending: PendingLogin = {
      attempt: randomToken(12),
      state,
      verifier,
      redirectUri: this.oauth.redirectUri,
      created: this.clock(),
      user,
    };
    this.store.set(PENDING, pending);
    return buildAuthUrl({
      clientId: client.clientId,
      redirectUri: pending.redirectUri,
      state,
      challenge: await pkceChallenge(verifier),
    });
  }

  private pending(): PendingLogin | null {
    const p = this.store.get<PendingLogin>(PENDING);
    return p && this.clock() - p.created < LOGIN_MINUTES * 60_000 ? p : null;
  }

  /** True when this state is the one of the sign-in under way (whoever brings it back). */
  matches(state: string | undefined | null): boolean {
    const p = this.pending();
    return Boolean(p && state && state === p.state);
  }

  /** True when `user` is the portal user who started the sign-in under way. */
  startedBy(user: string | null): boolean {
    const p = this.pending();
    return Boolean(p && (p.user ?? null) === user);
  }

  /**
   * Takes the person's Google account away from the portal. Like a sign-in, it is settled in one
   * transaction of the person's store: the account is gone and the store gets a new generation,
   * so a round that is running writes nothing more; everything that was synced goes, with every
   * note of how far it was read, a saved round and a sign-in that was under way. Then the
   * credentials are removed. The profile and the records typed in by hand stay. With nothing
   * connected it changes nothing that matters. The next sign-in is a first one.
   */
  disconnect(): void {
    this.store.tx(() => {
      this.store.clearSynced();
      setAccount(this.store, { sub: null, gen: randomToken(12), recordId: null });
      this.store.unset(ROUND);
      this.store.unset(PENDING);
    });
    this.tokens.remove();
  }

  /**
   * Finishes the sign-in under way. `taken` are the Google accounts (`sub`) that other people of
   * the portal hold: with one of them the sign-in ends as AccountInUse.
   */
  async finish(
    code: string,
    state: string,
    user: string | null = null,
    taken: readonly string[] = [],
  ): Promise<void> {
    const p = this.pending();
    if (!p || state !== p.state)
      throw new Error("This login link has expired or does not belong here. Start again.");
    if ((p.user ?? null) !== user) throw new Error("This Google sign-in was started by another user.");
    // Throws when Google does not say which account signed in: then nothing is stored.
    const { token, sub } = await exchangeCode(
      this.oauth.client(),
      code,
      p.redirectUri,
      p.verifier,
      this.post,
    );
    const gen = randomToken(12);
    const inUse = this.store.tx(() => {
      // Only the newest sign-in may finish: an exchange that comes back late changes nothing.
      if (this.store.get<PendingLogin>(PENDING)?.attempt !== p.attempt)
        throw new LoginReplaced("A newer Google sign-in replaced this one. Nothing was changed.");
      // The account of another person: refused before anything is changed. No history is
      // cleared and no account or credentials are written; only this attempt is over.
      if (taken.includes(sub)) {
        this.store.unset(PENDING);
        return true;
      }
      // The same account keeps its history. Another account, or a history whose account Google
      // never named, goes with every note of how far it was read; the profile and the records
      // typed in by hand stay.
      const before = accountOf(this.store);
      if (before.sub === null || before.sub !== sub) this.store.clearSynced();
      setAccount(this.store, { sub, gen, recordId: null });
      // A round of the earlier sign-in is over: it could not write any more in any case.
      this.store.unset(ROUND);
      this.store.unset(PENDING);
      return false;
    });
    if (inUse)
      throw new AccountInUse("This Google account is linked to another person here. Nothing was changed.");
    // Saved after the store knows the sign-in, and with its name: credentials of any other
    // sign-in are not used (see Tokens). The store is looked at once more in the same step as
    // the write: where it is kept apart from the credentials (a file on the Mac), another
    // process can have finished a newer sign-in since the commit, and its credentials stand.
    if (accountOf(this.store).gen !== gen)
      throw new LoginReplaced("A newer Google sign-in replaced this one. Its credentials were kept.");
    this.tokens.write({ ...token, gen });
  }
}
