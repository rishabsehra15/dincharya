import { useSyncExternalStore } from "react";

/**
 * Whose pages this tab shows, and for which sign-in.
 *
 * The portal tells the tab who is signed in to the website: an opaque word for the login itself
 * and, when the login's address belongs to a person, that person (`you`). Until it has said so,
 * the tab knows nothing and asks for nothing personal. The word then goes out with every request,
 * and the portal refuses a request whose word is not the login of that request.
 *
 * Without a choice the pages show `you`, and else the portal's default person (null). A person
 * can be picked instead. The choice is kept per tab (sessionStorage), so two tabs can show two
 * people, and a new tab starts on the person chosen last (localStorage). A choice belongs to the
 * login that made it: it is stored together with that login's word, and it counts only while the
 * same login is signed in.
 */
const KEY = "dincharya.person";

interface Choice {
  id: string;
  /** The word of the login that made the choice; null where the portal names no login. */
  by: string | null;
}

/** A stored choice; anything else, a bare name from an older version included, is no choice. */
function parse(raw: string | null): Choice | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as Partial<Choice> | null;
    if (c && typeof c.id === "string" && (c.by === null || typeof c.by === "string"))
      return { id: c.id, by: c.by };
  } catch {
    // Not a choice.
  }
  return null;
}

function stored(): Choice | null {
  try {
    return parse(sessionStorage.getItem(KEY)) ?? parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

function store(choice: Choice | null): void {
  try {
    for (const s of [sessionStorage, localStorage]) {
      if (choice) s.setItem(KEY, JSON.stringify(choice));
      else s.removeItem(KEY);
    }
  } catch {
    // Storage can be blocked; the choice then lasts for this page only.
  }
}

let choice: Choice | null = stored();
/** True for a choice made on this page before the portal answered; it has no login yet. */
let fresh = false;
/** The word of the login the portal named; undefined while it has not answered. */
let login: string | null | undefined;
let signedIn: string | null = null;
const listeners = new Set<() => void>();
const tell = () => {
  for (const l of listeners) l();
};

/** The picked person, when the choice counts: made on this page, or by the login signed in now. */
const picked = (): string | null =>
  choice !== null && (fresh || (login !== undefined && choice.by === login)) ? choice.id : null;

/** The person every request is for; null is the portal's default person. */
export function getPerson(): string | null {
  return picked() ?? (login === undefined ? null : signedIn);
}

/** The person picked in this browser by the login signed in now, or null. */
export function getChosenPerson(): string | null {
  return picked();
}

/** Picks a person for this browser, or with null goes back to the signed-in person. */
export function setPerson(id: string | null): void {
  if (id === picked()) return;
  if (id === null) {
    choice = null;
    fresh = false;
    store(null);
  } else {
    fresh = login === undefined;
    choice = { id, by: login ?? null };
    // A choice with no login yet is not written down: it gets its login with the portal's answer.
    if (!fresh) store(choice);
  }
  tell();
}

/**
 * The word of the login this tab knows to be signed in; null where the portal names no login, and
 * undefined while the portal has not answered yet.
 */
export function getLogin(): string | null | undefined {
  return login;
}

/**
 * What the portal said about who is signed in: the login's word and the person it belongs to.
 * A choice made on this page before the answer becomes this login's choice. A choice of another
 * login (somebody else was signed in to the website in this browser when it was made) is dropped.
 */
export function setSignedIn(you: string | null, word: string | null): void {
  login = word;
  signedIn = you;
  if (choice !== null) {
    if (fresh) {
      choice = { id: choice.id, by: word };
      fresh = false;
      store(choice);
    } else if (choice.by !== word) {
      choice = null;
      store(null);
    }
  }
  tell();
}

/** Back to a tab that the portal has told nothing, with no choice; for tests. */
export function forgetSignedIn(): void {
  login = undefined;
  signedIn = null;
  choice = null;
  fresh = false;
  tell();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function usePerson(): string | null {
  return useSyncExternalStore(subscribe, getPerson, getPerson);
}

/** True once the portal has said who is signed in; before that nothing personal is asked for. */
export function useSignInKnown(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => login !== undefined,
    () => false,
  );
}
