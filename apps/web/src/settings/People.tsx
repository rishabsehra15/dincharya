import { useLocation } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import {
  type PersonEntry,
  useAddPerson,
  useDeleteAccount,
  useInvite,
  useInvites,
  usePeople,
  useRemovePerson,
  useStatus,
} from "../api.ts";
import { withBase } from "../base.ts";
import { SaveButton, TextField } from "../components/Field.tsx";
import { browserZone } from "../pages/FactsForm.tsx";
import { PersonFacts, readFacts } from "../pages/PersonFacts.tsx";
import { SIGN_OUT } from "../pages/SignUp.tsx";
import { setPerson } from "../person.ts";
import { Sheet } from "../phone/Sheet.tsx";
import { mayLeave, SITE } from "../route.tsx";
import { Ask, Group } from "./Group.tsx";
import s from "./Settings.module.css";

/** The form for one more person, in a sheet. */
function AddPerson({ onClose }: { onClose: () => void }) {
  const add = useAddPerson();
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const { facts, bad } = readFacts(f);
    const email = String(f.get("email") ?? "").trim();
    setError(bad);
    if (bad) return;
    // The app shows a new person at once, so changes that are not saved would go: ask first.
    if (!mayLeave()) return;
    add.mutate({ ...facts, timeZone: browserZone(), ...(email ? { email } : {}) }, { onSuccess: onClose });
  };
  return (
    <Sheet title="Add a person" onClose={onClose}>
      <form className={s.sheetForm} onSubmit={submit}>
        <PersonFacts />
        <TextField
          label="Sign-in email, optional"
          type="email"
          name="email"
          autoComplete="off"
          inputMode="email"
          maxLength={254}
          hint="With it, Dincharya opens on that person when they sign in to the website."
        />
        <p className={s.said}>
          Each person has their own Google login, data and records. You see each other's pages. Connect their
          Google account next.
        </p>
        {(error || add.isError) && (
          <p className={s.bad} role="alert">
            {error ?? add.error?.message}
          </p>
        )}
        <SaveButton busy={add.isPending} busyText="Adding" done={0}>
          Add person
        </SaveButton>
      </form>
    </Sheet>
  );
}

/** The people who share these pages. */
export function People() {
  const people = usePeople();
  const status = useStatus();
  // "Add a person" in the person menu leads here with `#people`, and then the form is open.
  const hash = useLocation({ select: (l) => l.hash });
  const [adding, setAdding] = useState(hash === "people");
  useEffect(() => {
    if (hash === "people") setAdding(true);
  }, [hash]);
  const active = status.data?.person;
  const list = people.data?.people ?? [];
  const canAdd = people.data?.canAdd ?? true;
  const remove = useRemovePerson();
  const [asking, setAsking] = useState<string | null>(null);
  // The first person stays: an address that names nobody opens on them.
  const mayGo = (x: PersonEntry) => x.id !== people.data?.defaultId;
  return (
    <Group id="people" summary={list.map((x) => x.name).join(", ")}>
      <ul className={s.people}>
        {list.map((x) => (
          <li
            key={x.id}
            data-asking={asking === x.id || undefined}
            style={{ ["--c" as string]: `var(--${x.tone})` }}
          >
            <span className={s.face} aria-hidden="true">
              {x.name.charAt(0).toUpperCase()}
            </span>
            <span>
              <b>{x.name}</b>
              <small>{x.connected ? "Google connected" : "Google not connected"}</small>
            </span>
            {asking === x.id ? (
              <Ask
                act={`Delete ${x.name}'s data`}
                busy={remove.isPending}
                onAct={() => remove.mutate(x.id, { onSettled: () => setAsking(null) })}
                onCancel={() => setAsking(null)}
              >
                {x.name}'s pages go, with everything synced and typed in. This cannot be undone.
              </Ask>
            ) : (
              <span className={s.acts}>
                {x.id === active ? (
                  <small>On screen</small>
                ) : (
                  <button
                    type="button"
                    className={s.quiet}
                    // Changes that are not saved go with the person: the person is asked first.
                    onClick={() => mayLeave() && setPerson(x.id)}
                  >
                    Show {x.name}
                  </button>
                )}
                {mayGo(x) && (
                  <button
                    type="button"
                    className={s.quiet}
                    onClick={() => setAsking(x.id)}
                    aria-label={`Remove ${x.name}`}
                  >
                    Remove
                  </button>
                )}
              </span>
            )}
          </li>
        ))}
        {canAdd && (
          <li>
            <button type="button" className={s.add} onClick={() => setAdding(true)}>
              <span aria-hidden="true">
                <Plus size={20} strokeWidth={2.25} />
              </span>
              Add a person
            </button>
          </li>
        )}
      </ul>
      {remove.isError && (
        <p className={s.bad} role="alert">
          {remove.error.message}
        </p>
      )}
      {adding && canAdd && <AddPerson onClose={() => setAdding(false)} />}
    </Group>
  );
}

/** What an invited person needs to know, to be sent to them by the person who invites. */
const messageFor = (email: string) =>
  `I have invited you to ${SITE}: ${window.location.origin}${withBase("/")}

1. Sign in with ${email}.
2. Fill in four facts.
3. Connect the Google account your tracker or watch uses. Google will say that it has not verified the app: choose "Advanced", then continue.

Only you see your pages. I run the server, so I could reach the stored data, and you can delete all of it in Settings.`;

/** The people invited to an account of their own. It shows who has joined and nothing about them. */
export function Invites() {
  const opensLogin = usePeople().data?.signedIn?.opensLogin;
  const [copied, setCopied] = useState<string | null>(null);
  /** The message itself, where the browser does not let a page copy. */
  const [toCopy, setToCopy] = useState<string | null>(null);
  const copy = async (to: string) => {
    const text = messageFor(to);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(to);
      setToCopy(null);
    } catch {
      setToCopy(text);
    }
  };
  const q = useInvites();
  const change = useInvite();
  const [asking, setAsking] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(0);
  const list = q.data ?? [];
  const leaving = change.isPending && change.variables.remove ? change.variables.email : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const to = email.trim();
    if (!to) return;
    change.mutate(
      { email: to },
      {
        onSuccess: () => {
          setEmail("");
          setSent(Date.now());
        },
      },
    );
  };
  return (
    <Group id="invites" summary={list.length ? String(list.length) : "None"}>
      <p className={s.said}>
        An invited person signs up here by themselves and connects their own Google account. Their pages are
        theirs alone: you do not see them, and they do not see yours.
      </p>
      {q.isError && <p className={s.bad}>{q.error.message}</p>}
      {list.length > 0 && (
        <ul className={s.people}>
          {list.map((x) => (
            <li key={x.email} data-asking={asking === x.email || undefined}>
              <span className={s.face} aria-hidden="true">
                {x.email.charAt(0).toUpperCase()}
              </span>
              <span>
                <b>{x.email}</b>
                <small>
                  {leaving === x.email ? "Removing" : x.joinedAt ? "Joined" : "Invited, not signed up yet"}
                </small>
              </span>
              {asking === x.email ? (
                <Ask
                  act={x.joinedAt ? "Remove and delete their data" : "Take the invitation back"}
                  busy={change.isPending}
                  onAct={() => {
                    change.mutate({ email: x.email, remove: true });
                    setAsking(null);
                  }}
                  onCancel={() => setAsking(null)}
                >
                  {x.joinedAt
                    ? "Their account and all of its data here are deleted. This cannot be undone."
                    : "They can no longer sign up."}
                </Ask>
              ) : (
                <span className={s.acts}>
                  {!x.joinedAt && (
                    <button
                      type="button"
                      className={s.quiet}
                      onClick={() => void copy(x.email)}
                      aria-label={`${copied === x.email ? "Copied" : "Copy"} the message for ${x.email}`}
                    >
                      {copied === x.email ? "Copied" : "Copy message"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={s.quiet}
                    onClick={() => setAsking(x.email)}
                    aria-label={`Remove ${x.email}`}
                  >
                    Remove
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {toCopy && <p className={s.message}>{toCopy}</p>}
      <form className={s.inline} onSubmit={submit}>
        <TextField
          label="Email address to invite"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="off"
          inputMode="email"
          maxLength={254}
          required
        />
        <SaveButton
          busy={change.isPending && !leaving}
          busyText="Inviting"
          done={sent}
          doneText="Invited"
          disabled={!email.trim()}
        >
          Invite
        </SaveButton>
      </form>
      {change.isError && (
        <p className={s.bad} role="alert">
          {change.error.message}
        </p>
      )}
      {opensLogin ? (
        <p className={s.said}>Then copy the message and send it to them. {SITE} sends nothing itself.</p>
      ) : (
        <p className={s.said}>
          Then let the same address through the login: add it to the policy of this site in{" "}
          <a href="https://one.dash.cloudflare.com/" target="_blank" rel="noopener noreferrer">
            Cloudflare Access
          </a>
          . Copy the message and send it to them.
        </p>
      )}
    </Group>
  );
}

/** The login of this browser, and the way to end it. */
export function SignedIn({ email }: { email: string }) {
  return (
    <Group id="account" summary={email}>
      <p className={s.said}>Signed in as {email}.</p>
      <div className={s.actions}>
        <a className={s.quiet} href={SIGN_OUT}>
          Sign out
        </a>
      </div>
    </Group>
  );
}

/** The account of a person who signed up by themselves, and the ways out. */
export function Account({ email }: { email: string }) {
  const remove = useDeleteAccount();
  const [asking, setAsking] = useState(false);
  return (
    <Group id="account" summary={email}>
      <p className={s.said}>
        Signed in as {email}. Nobody else sees your pages in Dincharya. Your data is stored on the server of
        the person who runs it.
      </p>
      {asking ? (
        <Ask
          act="Delete everything"
          busy={remove.isPending}
          onAct={() => remove.mutate()}
          onCancel={() => setAsking(false)}
        >
          Delete your account and all your data here? The link to your Google account is removed too. This
          cannot be undone. Cloudflare can hold a recovery copy for up to 30 days.
        </Ask>
      ) : (
        <div className={s.actions}>
          <a className={s.quiet} href={SIGN_OUT}>
            Sign out
          </a>
          <button type="button" className={s.textDanger} onClick={() => setAsking(true)}>
            Delete my account
          </button>
        </div>
      )}
      {remove.isError && <p className={s.bad}>{remove.error.message}</p>}
    </Group>
  );
}
