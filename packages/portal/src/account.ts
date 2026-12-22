/**
 * Whose Google account a person's synced history belongs to.
 *
 * The account is decided when the person signs in to Google, and only then (see LoginFlow in
 * tokens.ts). Every sign-in gets a name, its generation. The credentials carry it, and a sync
 * round takes it when it starts and may write only while it is still the store's. So nothing that
 * was read under one sign-in is ever stored after another.
 */

import type { Store } from "@dincharya/store";

export interface Account {
  /** Google's id of the account, the `sub` of the sign-in. Null for a history from before sign-ins gave one. */
  sub: string | null;
  /** The name of the sign-in the history is read under. */
  gen: string;
  /** The user id in the names of synced records ("users/<id>/..."), once a window under this sign-in held one. */
  recordId: string | null;
}

/** The generation of a store and of credentials made before sign-ins had names. */
export const FIRST_GEN = "first";
/** A generation that no credentials carry: only a new sign-in gives the store one that is in use. */
const NO_GEN = "sign-in-needed";

/** Where a sync keeps its round between two ticks. A sign-in drops it. */
export const ROUND = "syncRound";

const ACCOUNT = "account";
/** What older versions kept: the record id of the history, and whether a sign-in still waited for its check. */
const OLD_ID = "accountId";
const OLD_CHECK = "accountCheck";

/**
 * The account of a store. A store from before this record existed is of generation "first" with
 * no `sub`, and keeps the record id it had. Where such a store still waited for the check of a
 * sign-in, whose history it holds is not known: it gets a generation that needs a new sign-in.
 */
export function accountOf(store: Pick<Store, "get">): Account {
  return (
    store.get<Account>(ACCOUNT) ?? {
      sub: null,
      gen: store.get<boolean>(OLD_CHECK) ? NO_GEN : FIRST_GEN,
      recordId: store.get<string>(OLD_ID),
    }
  );
}

export function setAccount(store: Pick<Store, "set">, account: Account): void {
  store.set(ACCOUNT, account);
}

/** Writes the account of an older store down in the form of now, once, when the person is opened. */
export function adoptAccount(store: Store): void {
  if (store.get<Account>(ACCOUNT)) return;
  store.tx(() => {
    setAccount(store, accountOf(store));
    store.unset(OLD_ID);
    store.unset(OLD_CHECK);
  });
}
