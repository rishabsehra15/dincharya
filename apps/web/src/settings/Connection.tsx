import { useSearch } from "@tanstack/react-router";
import { CloudAlert, CloudCheck, CloudOff } from "lucide-react";
import { useState } from "react";
import { useDisconnect, useLogin, useStatus, useSync } from "../api.ts";
import { SaveButton } from "../components/Field.tsx";
import { count, dayMonth, kindName, relativeTime } from "../format.ts";
import { Ask, Group } from "./Group.tsx";
import s from "./Settings.module.css";

/** Where the owner of the Google app changes its publishing status. */
const GOOGLE_AUDIENCE = "https://console.cloud.google.com/auth/audience";

/** The kinds of data that failed, with one line for each reason, however many kinds share it. */
function reasons(errors: Array<[string, string]>): Array<{ why: string; kinds: string[] }> {
  const by = new Map<string, string[]>();
  for (const [kind, text] of errors) {
    // Google's own address of the request says nothing to a reader.
    const why = text.replace(/^HTTP \d+ for \S+: /, "").replace(/^network error: /, "");
    by.set(why, [...(by.get(why) ?? []), kindName(kind)]);
  }
  return [...by].map(([why, kinds]) => ({ why, kinds }));
}

/** The person's Google account: whether it is connected, the last sync, and the ways to change it. */
export function Connection() {
  const search = useSearch({ strict: false }) as { login?: string; person?: string };
  const status = useStatus();
  const login = useLogin();
  const sync = useSync();
  const disconnect = useDisconnect();
  // Disconnecting clears the synced data, so it is asked for twice.
  const [asking, setAsking] = useState(false);
  const st = status.data;
  if (!st) return null;
  const name = st.profile.name;
  const { connected, needsLogin, sameAccountAs, daysLeft } = st.login;
  // The way back from Google names the person the sign-in was for. Its result is shown only on
  // that person's own page; the page does not move to another person because of a link.
  const other = Boolean(search.login && search.person && search.person !== st.person);
  const result = other ? undefined : search.login;
  const running = st.sync.running || sync.isPending;
  const step = st.sync.step;
  const errors = Object.entries(st.sync.running ? st.sync.errors : (st.lastSync?.errors ?? {}));
  const bad = Boolean(needsLogin || sameAccountAs || errors.length > 0);
  const Icon = !connected ? CloudOff : bad ? CloudAlert : CloudCheck;
  const days = daysLeft === null ? null : Math.floor(daysLeft);
  return (
    <Group
      id="google"
      title={`Google Health for ${name}`}
      summary={connected ? "Connected" : needsLogin ? "Sign in again" : "Not connected"}
      alert={bad || !connected}
    >
      <div className={s.state} data-state={!connected ? "off" : bad ? "bad" : "on"}>
        <span aria-hidden="true">
          <Icon size={30} strokeWidth={1.75} />
        </span>
        <div>
          <b>{connected ? "Connected" : needsLogin ? "The login has ended" : "Not connected"}</b>
          <p>
            {running && step
              ? `Reading ${kindName(step.name)}${step.upTo ? `, up to ${dayMonth(step.upTo)}` : ""}. Part ${step.n} of ${step.of}.`
              : connected
                ? `${st.lastSync?.finishedAt ? `Synced ${relativeTime(st.lastSync.finishedAt, st.profile.offset)}` : "Not synced yet"}. Dincharya syncs every 15 minutes.`
                : needsLogin
                  ? `Nothing new is read until you sign in again with ${name}'s own Google account.`
                  : `Sign in with ${name}'s own Google account, the one the tracker is linked to. Dincharya can read the data and never change it.`}
          </p>
          {running && step && (
            <i className={s.bar} style={{ ["--v" as string]: step.share }} aria-hidden="true" />
          )}
        </div>
      </div>
      {result === "ok" && <p className={s.ok}>Connected. A sync has started.</p>}
      {other && (
        <p className={s.said}>
          A Google sign-in just finished for another person. Show that person to see how it went.
        </p>
      )}
      {sameAccountAs && (
        <p className={s.bad} role="alert">
          This is the same Google account as {sameAccountAs}'s, so these pages show {sameAccountAs}'s data.
          Sign in again and pick {name}'s own Google account. Dincharya then clears this copy and reads the
          right history.
        </p>
      )}
      {result === "no_account" && (
        <p className={s.bad} role="alert">
          Google did not say which account this is, so nothing was saved. Connect again and allow every item
          Google asks for.
        </p>
      )}
      {result === "account_in_use" && (
        <p className={s.bad} role="alert">
          That Google account already belongs to another person here, so nothing was changed. Sign in with{" "}
          {name}'s own Google account.
        </p>
      )}
      {result && !["ok", "no_account", "account_in_use"].includes(result) && (
        <p className={s.bad} role="alert">
          Google did not complete the login ({result}). Try again.
        </p>
      )}
      {!connected && (
        <p className={s.said}>
          If Google says that it has not verified the app, choose Advanced, then continue.
        </p>
      )}
      {(days !== null || needsLogin) && (
        <p className={s.said}>
          {days !== null &&
            `Google ends this login ${days < 1 ? "today" : `in ${count(days, "day")}`}, because the Google app is in Testing status. `}
          {/* Only the person who runs this copy can publish it. */}
          Whoever runs Dincharya can end that for good: choose Publish app on{" "}
          <a href={GOOGLE_AUDIENCE} target="_blank" rel="noopener noreferrer">
            Google's Audience page
          </a>
          , then sign in here once more.
        </p>
      )}
      {errors.length > 0 && (
        <div className={s.errors} role="alert">
          <h3>{count(errors.length, "kind")} of data did not sync</h3>
          <ul>
            {reasons(errors).map((r) => (
              <li key={r.why}>
                <p>{r.why}</p>
                <small>{r.kinds.join(", ")}</small>
              </li>
            ))}
          </ul>
        </div>
      )}
      {asking ? (
        <Ask
          act={`Disconnect ${name}`}
          busy={disconnect.isPending}
          onAct={() => {
            disconnect.mutate();
            setAsking(false);
          }}
          onCancel={() => setAsking(false)}
        >
          Disconnect Google from {name}? The synced data of {name} is removed from Dincharya. The profile and
          what was typed in stay, and the Google account can then be connected to the person it belongs to.
        </Ask>
      ) : (
        <div className={s.actions}>
          {/* One main button: what the person most likely came for. */}
          {connected ? (
            <>
              <SaveButton
                type="button"
                busy={running}
                busyText="Syncing"
                done={sync.isSuccess ? sync.submittedAt : 0}
                doneText="Started"
                onClick={() => sync.mutate()}
              >
                Sync now
              </SaveButton>
              <button
                type="button"
                className={s.quiet}
                onClick={() => login.mutate()}
                disabled={login.isPending}
              >
                Sign in again
              </button>
            </>
          ) : (
            <SaveButton
              type="button"
              busy={login.isPending}
              busyText="Opening Google"
              done={0}
              onClick={() => login.mutate()}
            >
              Connect Google
            </SaveButton>
          )}
          {(connected || needsLogin) && (
            <button type="button" className={s.textDanger} onClick={() => setAsking(true)}>
              Disconnect Google
            </button>
          )}
        </div>
      )}
      {login.isError && <p className={s.bad}>{login.error.message}</p>}
      {sync.isError && <p className={s.bad}>{sync.error.message}</p>}
      {disconnect.isError && <p className={s.bad}>{disconnect.error.message}</p>}
    </Group>
  );
}
