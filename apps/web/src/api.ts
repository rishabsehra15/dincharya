import type { Method, Profile, TodayView, TogetherView } from "@dincharya/engine";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { withBase } from "./base.ts";
import { addDays } from "./format.ts";
import {
  getChosenPerson,
  getLogin,
  getPerson,
  setPerson,
  setSignedIn,
  usePerson,
  useSignInKnown,
} from "./person.ts";
import { session } from "./session.ts";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly kind?: string,
    /** The address that is signed in, where the portal refuses it as a whole. */
    readonly email?: string,
  ) {
    super(message);
  }
}

/** Set while the page reloads to sign in again, so that a login that keeps failing reloads once only. */
const RELOAD_KEY = "dincharya.signin";

const flag = {
  get: () => {
    try {
      return sessionStorage.getItem(RELOAD_KEY) !== null;
    } catch {
      return true;
    }
  },
  set: (on: boolean) => {
    try {
      if (on) sessionStorage.setItem(RELOAD_KEY, "1");
      else sessionStorage.removeItem(RELOAD_KEY);
    } catch {
      // Without storage the reload is skipped: see `get`.
    }
  },
};

/** The page's own reload, in one place so that a test can watch it. */
export const page = {
  reload: () => window.location.reload(),
  assign: (url: string) => window.location.assign(url),
};

/**
 * One request to the portal's API, for the person this tab is showing.
 *
 * `X-Requested-With` makes the website's login (Cloudflare Access) answer 401 when its session has
 * ended, where it would else send a redirect that a fetch cannot follow. That 401 has no portal
 * error in it. With nothing typed on the page, the page reloads once and the login page appears.
 * With something typed, the page stays and says so, because a reload would lose it. The portal's
 * own 401 (Google is not connected) carries a `kind` and is an ordinary error.
 */
export async function call<T>(path: string, init: RequestInit = {}, who?: string | null): Promise<T> {
  // A request made for a person carries that person, whoever the tab shows by the time it goes
  // out (a request can wait, for example while the phone is offline). `who` is that person; null
  // is the portal's default person. Without `who` it is the person on screen now.
  const person = who === undefined ? getPerson() : who;
  // The login this tab knows to be signed in goes with the request, as the word the portal gave
  // for it. When another login has signed in to the website since, the portal refuses the request
  // (409) and the page loads again, so a tab left open never shows or changes anything under the
  // login that was signed in before.
  const login = getLogin();
  const res = await fetch(withBase(path), {
    ...init,
    headers: {
      Accept: "application/json",
      "X-Dincharya-Request": "1",
      "X-Requested-With": "XMLHttpRequest",
      ...(login === undefined ? {} : { "X-Dincharya-Login": login ?? "" }),
      ...(person ? { "X-Dincharya-Person": person } : {}),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; kind?: string; email?: string };
  if (res.status === 401 && !body.kind) {
    if (session.hasEdits()) session.setSignedOut(true);
    else if (!flag.get()) {
      flag.set(true);
      page.reload();
    }
    throw new HttpError(401, "Your sign-in has ended. Sign in again, then try once more.", "SignedOut");
  }
  if (res.status === 409 && body.kind === "SignedInChanged") {
    // The page that loads again knows no login yet and asks the portal first, so this cannot loop.
    page.reload();
    throw new HttpError(409, body.error ?? "Another person is signed in now.", body.kind);
  }
  if (res.ok) {
    flag.set(false);
    session.setSignedOut(false);
  }
  if (!res.ok)
    throw new HttpError(
      res.status,
      body.error ?? `Request failed (${res.status})`,
      body.kind,
      body.email ?? undefined,
    );
  return body as T;
}

export interface Status {
  /** The id of the person this status is for. */
  person: string;
  /** `offset` is how far the person's clock is from UTC now, in seconds: the tracker's own, also on a trip. */
  profile: { name: string; timeZone: string; offset?: number; today: string };
  login: {
    connected: boolean;
    /** Google refused the saved login: the person must sign in again. */
    needsLogin?: boolean;
    /** Changes with every Google sign-in and says nothing else; null with no sign-in. */
    account?: string | null;
    refreshExpiresAt: number | null;
    daysLeft: number | null;
    /** Another person whose data comes from the same Google account: a wrong sign-in. */
    sameAccountAs: string | null;
  };
  sync: {
    running: boolean;
    startedAt: number | null;
    finishedAt: number | null;
    current: string | null;
    errors: Record<string, string>;
    /** While a sync runs: its part of all parts, and the day it has reached. */
    step?: { n: number; of: number; name: string; upTo: string | null; share: number } | null;
  };
  lastSync: { finishedAt: number | null; errors: Record<string, string> } | null;
  version: number;
}

export function useStatus() {
  const person = usePerson();
  // Asking who is signed in is part of asking for anything personal: the lookup runs with it.
  usePeople();
  const known = useSignInKnown();
  return useQuery({
    queryKey: ["status", person],
    queryFn: () => call<Status>("/api/status", {}, person),
    refetchInterval: (q) => (q.state.data?.sync.running ? 2000 : 30_000),
    // Nothing personal is asked for until the portal has said who is signed in: only then does
    // the tab know whose pages to show, and only then do its requests carry the login.
    enabled: known,
  });
}

/** Any view, keyed by the data version so a finished sync refreshes every page. */
export function useView<T>(name: string, params: Record<string, string | undefined> = {}) {
  const status = useStatus();
  const person = usePerson();
  // A view belongs to a person and to the Google sign-in its data came through.
  const account = status.data?.login?.account ?? null;
  const qs = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString();
  const q = useQuery<T>({
    queryKey: [name, qs, status.data?.version ?? 0, person, account],
    queryFn: () => call<T>(`/api/${name}${qs ? `?${qs}` : ""}`, {}, person),
    // The last view stays on screen while a new date or a new sync loads, but never across people
    // or sign-ins.
    placeholderData: ((prev: unknown, prevQuery: { queryKey: readonly unknown[] } | undefined) =>
      prevQuery?.queryKey[3] === person && prevQuery?.queryKey[4] === account ? prev : undefined) as never,
    enabled: status.isSuccess,
  });
  // The last good answer for this same view, date, person and sign-in. A sync gives the view a
  // new request; when that one fails, the page keeps what it showed and does not drop a form.
  const owner = `${name}?${qs}|${person ?? ""}|${account ?? ""}`;
  const last = useRef<{ owner: string; data: T } | null>(null);
  if (q.data !== undefined && !q.isPlaceholderData) last.current = { owner, data: q.data };
  const held = q.isError && last.current?.owner === owner ? last.current.data : undefined;
  // The view waits for the portal to say who is signed in. If that first lookup failed, say so
  // and retry it; nobody's view is shown in its place.
  const people = usePeople();
  const known = useSignInKnown();
  if (!known && people.isError)
    return {
      data: undefined,
      isError: true as const,
      error: new Error(`Dincharya could not say who is signed in: ${people.error.message}`),
      isPlaceholderData: false,
      refetch: () => people.refetch(),
    };
  // The view waits for the status request. If that one failed, say so and retry it, not the view.
  if (status.isError && !q.data)
    return {
      data: undefined,
      isError: true as const,
      error: new Error(`Dincharya's server did not answer: ${status.error.message}`),
      isPlaceholderData: false,
      refetch: () => status.refetch(),
    };
  return {
    data: q.data ?? held,
    isError: q.isError,
    error: q.error ?? new Error("Unknown error"),
    isPlaceholderData: q.isPlaceholderData,
    refetch: () => q.refetch(),
  };
}

/**
 * Asks for the days beside the one on screen before they are wanted, so that turning the day is
 * at once. It waits a moment: a reader who runs through the days asks for none of them twice.
 */
export function usePrefetchDay(
  date: string | undefined,
  today: string | undefined,
  names: readonly string[],
) {
  const qc = useQueryClient();
  const status = useStatus();
  const person = usePerson();
  const version = status.data?.version ?? 0;
  const account = status.data?.login?.account ?? null;
  const ready = status.isSuccess;
  const list = names.join(",");
  useEffect(() => {
    if (!ready || !date || !today) return;
    const timer = window.setTimeout(() => {
      for (const d of [addDays(date, -1), addDays(date, 1)]) {
        if (d >= today) continue;
        for (const name of list.split(","))
          void qc.prefetchQuery({
            queryKey: [name, `date=${d}`, version, person, account],
            queryFn: () => call(`/api/${name}?date=${d}`, {}, person),
          });
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [qc, ready, date, today, list, version, person, account]);
}

/** The view behind each section, by its address. */
const VIEW_OF: Record<string, string> = {
  "/week": "week",
  "/sleep": "sleep",
  "/heart": "heart",
  "/training": "training",
  "/body": "body",
  "/move": "move",
  "/patterns": "patterns",
  "/record": "record",
};

/**
 * Asks for a section's view as soon as a pointer or a finger is on its link, so that the page
 * opens with its numbers in place.
 */
export function usePrefetchSection(): (to: string) => void {
  const qc = useQueryClient();
  const status = useStatus();
  const person = usePerson();
  return (to) => {
    const name = VIEW_OF[to];
    if (!name || !status.data) return;
    const { version, login } = status.data;
    void qc.prefetchQuery({
      queryKey: [name, "", version, person, login?.account ?? null],
      queryFn: () => call(`/api/${name}`, {}, person),
    });
  };
}

export const useToday = (date?: string) => useView<TodayView>("today", { date });

export function useMethods() {
  return useQuery({
    queryKey: ["methods"],
    queryFn: () => call<Record<string, Method>>("/api/methods"),
    staleTime: Infinity,
  });
}

export function useProfile() {
  const person = usePerson();
  usePeople();
  const known = useSignInKnown();
  return useQuery({
    queryKey: ["profile", person],
    queryFn: () => call<Profile>("/api/profile", {}, person),
    // Not before the portal has said who is signed in: until then no profile is shown or saved.
    enabled: known,
  });
}

export interface PersonEntry {
  id: string;
  name: string;
  /** False while the person's date of birth, sex and height are only assumed. */
  factsKnown?: boolean;
  connected: boolean;
  /** The person's colour on shared charts ("p1" to "p4"), decided by the server. */
  tone?: string;
  /** Changes with every Google sign-in of this person and says nothing else; null with no login. */
  account?: string | null;
  /** Epoch seconds when Google ends this person's login; null when it does not end. */
  loginEndsAt?: number | null;
  /** Epoch seconds of the end of the person's last sync. */
  syncedAt?: number | null;
}

export interface People {
  people: PersonEntry[];
  defaultId: string;
  /** An opaque word for the login that is signed in to the website; null where there is none. */
  login?: string | null;
  /** The person who is signed in to the website, when the portal knows; absent on the Mac. */
  you?: string | null;
  /** True while another person may be added to this household; absent counts as yes (an older server). */
  canAdd?: boolean;
  /** The account that is signed in, where the portal has accounts; null on the Mac. */
  signedIn?: { email: string; owner: boolean; opensLogin?: boolean } | null;
}

export interface Invitation {
  email: string;
  /** Milliseconds since 1970. */
  invitedAt: number;
  joinedAt: number | null;
}

/** The people invited to a portal of their own; only for those who run this one. */
export function useInvites() {
  return useQuery({ queryKey: ["invites"], queryFn: () => call<Invitation[]>("/api/invites") });
}

export function useInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ email, remove }: { email: string; remove?: boolean }) =>
      call<Invitation[]>(remove ? "/api/invites/remove" : "/api/invites", {
        method: "POST",
        body: JSON.stringify({ email }),
      }),
    onSuccess: (list) => qc.setQueryData(["invites"], list),
    // A removal can be done here and still fail in Cloudflare: the list says what is true.
    onError: () => void qc.invalidateQueries({ queryKey: ["invites"] }),
  });
}

export interface SignUpFacts {
  email: string;
  name: string;
  birthDate: string;
  sex: "male" | "female";
  heightCm: number;
  timeZone: string;
}

/** Makes the signed-in user's own account; the app then starts again as that person. */
export function useSignUp() {
  return useMutation({
    mutationFn: (f: SignUpFacts) => call("/api/signup", { method: "POST", body: JSON.stringify(f) }),
    // The next thing to do is there: connecting Google.
    onSuccess: () => page.assign(withBase("/settings")),
  });
}

/** Deletes the signed-in user's own account and everything in it. */
export function useDeleteAccount() {
  return useMutation({
    mutationFn: () => call("/api/account/delete", { method: "POST" }),
    onSuccess: () => page.reload(),
  });
}

export function usePeople() {
  return useQuery({
    queryKey: ["people"],
    queryFn: async () => {
      const r = await call<People>("/api/people");
      const known = (id: string | null | undefined) =>
        id && (r.people ?? []).some((x) => x.id === id) ? id : null;
      setSignedIn(known(r.you), r.login ?? null);
      // A person picked earlier who is no longer in the portal falls back to the signed-in one.
      if (getChosenPerson() && !known(getChosenPerson())) setPerson(null);
      return r;
    },
    // Asked again on a timer, as often as the status: a person added, or signed in to Google, in
    // another tab or on another device is seen here too.
    refetchInterval: 30_000,
  });
}

/**
 * Whether the app knows whose pages it shows: the portal has said who is signed in. While the
 * first lookup has failed, the app does not know, and nothing of any one person is shown or
 * changed. Once it knows, every request carries the login, and the portal itself refuses a tab
 * whose login is no longer the one signed in; a later failed lookup therefore hides nothing.
 */
export function useKnownPerson(): { known: true } | { known: false; error: Error; retry: () => void } {
  const known = useSignInKnown();
  const people = usePeople();
  if (!known && people.isError)
    return { known: false, error: people.error, retry: () => void people.refetch() };
  return { known: true };
}

/**
 * Everyone's view at once. It is asked for again on a timer, because any person's sync can change
 * it, and it belongs to the Google sign-ins of all the people in it: a view made before one of
 * them signed in again is never reused after.
 */
export function useTogether(date?: string, enabled = true) {
  const people = usePeople();
  const signIns = (people.data?.people ?? []).map((x) => `${x.id}:${x.account ?? ""}`).join(",");
  return useQuery({
    queryKey: ["together", date ?? "", signIns],
    queryFn: () => call<TogetherView>(`/api/together${date ? `?date=${date}` : ""}`),
    refetchInterval: 60_000,
    // The day before stays on screen while another day loads, but never across sign-ins.
    placeholderData: ((prev: unknown, prevQuery: { queryKey: readonly unknown[] } | undefined) =>
      prevQuery?.queryKey[2] === signIns ? prev : undefined) as never,
    enabled: enabled && people.isSuccess,
  });
}

export interface NewPerson {
  name: string;
  birthDate: string;
  sex: "male" | "female";
  heightCm: number;
  /** The address this person signs in to the website with; the portal then opens on them. */
  email?: string;
  timeZone?: string;
}

/** Everything one person typed in: what `/api/export` gives and `/api/import` takes. */
export interface PersonExport {
  /** Files of an earlier version carry the second name. */
  format: "dincharya-export" | "health-portal-export";
  version: 1;
  exportedAt: string;
  person: string;
  profile: Profile;
  records: Array<{ id: string; kind: string; date: string; json: unknown }>;
}

/** A file's text as an export of the portal; throws with a plain reason when it is not one. */
export function readExport(text: string): PersonExport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This file is not a Dincharya export.");
  }
  const d = data as Partial<PersonExport> | null;
  if ((d?.format !== "dincharya-export" && d?.format !== "health-portal-export") || !Array.isArray(d.records))
    throw new Error("This file is not a Dincharya export.");
  if (d.version !== 1) throw new Error("This export was made by a newer Dincharya. Update this one first.");
  return d as PersonExport;
}

/**
 * Loads an export into the person `into`, whoever this tab is showing by the time the request
 * goes out. A file made from another person is refused (kind "WrongPerson") unless `sure` is set.
 */
export function importExport(file: PersonExport, into: string, sure: boolean) {
  return call<{ profileFields: number; records: number }>(
    `/api/import${sure ? `?into=${encodeURIComponent(into)}` : ""}`,
    { method: "POST", body: JSON.stringify(file), headers: { "X-Dincharya-Person": into } },
  );
}

/** Adds a person and switches this tab to them. */
export function useAddPerson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: NewPerson) => {
      // Not before the portal has said who is signed in: the request then carries the login,
      // and the new person becomes the choice of that login and of no other.
      if (getLogin() === undefined)
        throw new Error("Dincharya has not said who is signed in yet. Try again.");
      return call<{ id: string }>("/api/people", { method: "POST", body: JSON.stringify(p) });
    },
    onSuccess: async ({ id }) => {
      await qc.invalidateQueries({ queryKey: ["people"] });
      setPerson(id);
    },
  });
}

/** Deletes a person of this household with everything they have here. */
export function useRemovePerson() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => call(`/api/people/${id}`, { method: "DELETE" }),
    onSuccess: async (_done, id) => {
      // The person on screen is gone: back to the one who is signed in.
      if (getPerson() === id) setPerson(null);
      await qc.invalidateQueries();
    },
  });
}

/**
 * A write for one person. The person is fixed when the write is started (the click) and travels
 * with it as its input, so a write that waits (a phone that is offline) and goes out after the
 * page moved to another person is still for the person it was started for.
 */
export function usePersonMutation<V, R>(
  run: (who: string | null, input: V) => Promise<R>,
  on: {
    /** `who` is the person the write was for, which need not be the person on screen any more. */
    onSuccess?: (result: R, who: string | null) => void;
    onError?: (error: Error) => void;
    onSettled?: () => void;
  } = {},
) {
  const person = usePerson();
  const known = useSignInKnown();
  const done = on.onSuccess;
  const m = useMutation({
    mutationFn: (x: { who: string | null; input: V }) => run(x.who, x.input),
    ...(done ? { onSuccess: (r: R, x: { who: string | null; input: V }) => done(r, x.who) } : {}),
    ...(on.onError ? { onError: on.onError } : {}),
    ...(on.onSettled ? { onSettled: on.onSettled } : {}),
  });
  return {
    ...m,
    mutate: (input: V) => {
      // No write goes out before the portal has said who is signed in.
      if (!known) return on.onError?.(new Error("Dincharya has not said who is signed in yet. Try again."));
      m.mutate({ who: person, input });
    },
  };
}

export function useSync() {
  const qc = useQueryClient();
  return usePersonMutation<void, { started: boolean }>((who) => call("/api/sync", { method: "POST" }, who), {
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["status"] }),
  });
}

export function useLogin() {
  return usePersonMutation<void, { url: string }>((who) => call("/api/login", { method: "POST" }, who), {
    // The answer is Google's sign-in page for the person the login was started for. When the page
    // has moved to another person since, that page is not opened: the Google account picked there
    // would be linked to a person who is no longer the one on screen.
    onSuccess: ({ url }, who) => {
      if (who === getPerson()) page.assign(url);
    },
  });
}

/**
 * Takes a person's Google account off them: the login and the synced data go, the profile and
 * what was typed in stay. The account is then free for the person it belongs to.
 */
export function useDisconnect() {
  const qc = useQueryClient();
  return usePersonMutation<void, { disconnected: boolean }>(
    (who) => call("/api/disconnect", { method: "POST" }, who),
    { onSuccess: () => void qc.invalidateQueries() },
  );
}

export function useSaveProfile() {
  const qc = useQueryClient();
  return usePersonMutation<Partial<Profile>, Profile>(
    (who, p) => call("/api/profile", { method: "PUT", body: JSON.stringify(p) }, who),
    { onSuccess: () => void qc.invalidateQueries() },
  );
}
