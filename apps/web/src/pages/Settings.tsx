import { useLocation, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useKnownPerson, usePeople, useProfile, useStatus } from "../api.ts";
import { Failed, Loading, Page } from "../components/Page.tsx";
import { Backup } from "../settings/Backup.tsx";
import { Connection } from "../settings/Connection.tsx";
import { GROUPS, type GroupId, Groups } from "../settings/Group.tsx";
import { Account, Invites, People, SignedIn } from "../settings/People.tsx";
import { ProfileForm } from "../settings/ProfileForm.tsx";
import s from "../settings/Settings.module.css";
import { useWide } from "../useWide.ts";

export function SettingsPage() {
  const profile = useProfile();
  const who = useKnownPerson();
  const status = useStatus();
  const people = usePeople().data;
  const account = people?.signedIn;
  const wide = useWide();
  const search = useSearch({ strict: false }) as { login?: string };
  const hash = useLocation({ select: (l) => l.hash });
  const [savedAt, setSavedAt] = useState(0);
  // The group that is open. A link to a group, or the way back from Google, opens it.
  const [open, setOpen] = useState<GroupId | null>(
    hash === "people" ? "people" : search.login ? "google" : null,
  );
  // Once the person, a link or a sign-in has opened a group, nothing else opens one by itself.
  const chosen = useRef(open !== null);
  useEffect(() => {
    if (hash !== "people") return;
    chosen.current = true;
    setOpen("people");
  }, [hash]);
  // A Google account that is not connected, or is the wrong one, is the first thing to settle.
  const login = status.data?.login;
  const attention = login ? !login.connected || Boolean(login.sameAccountAs) : false;
  useEffect(() => {
    if (!attention || chosen.current) return;
    chosen.current = true;
    setOpen("google");
  }, [attention]);
  // Every group here shows or changes one person. While the app does not know whose pages it
  // shows, none of them is drawn, also not from what was loaded before.
  if (!who.known)
    return (
      <Page title="Settings">
        <Failed error={who.error} retry={who.retry} />
      </Page>
    );
  // The website always has one group open beside the list; a phone starts with all of them closed.
  const shown = open ?? (wide ? "targets" : null);
  const groups = {
    open: shown,
    toggle: (id: GroupId) => {
      chosen.current = true;
      setOpen((now) => (now === id && !wide ? null : id));
    },
    show: (id: GroupId) => {
      chosen.current = true;
      setOpen(id);
    },
  };
  // An account for one person has nobody to list and nobody to add.
  const alone = people?.canAdd === false && people.people.length === 1;
  const list: GroupId[] = [
    "targets",
    "week",
    "goal",
    "you",
    "google",
    ...(alone ? [] : (["people"] as const)),
    "records",
    ...(account?.owner ? (["invites"] as const) : []),
    ...(account ? (["account"] as const) : []),
  ];
  return (
    <Page title="Settings">
      <Groups.Provider value={groups}>
        <div className={s.frame}>
          {wide && (
            <nav className={`${s.nav} card`} aria-label="Settings">
              {list.map((id) => {
                const { name, icon: Icon } = GROUPS[id];
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={shown === id || undefined}
                    onClick={() => groups.show(id)}
                  >
                    <Icon size={18} strokeWidth={2} aria-hidden />
                    {name}
                    {id === "google" && attention && <i role="img" aria-label="Needs you" />}
                  </button>
                );
              })}
            </nav>
          )}
          <div className={s.groups}>
            {profile.isError && <Failed error={profile.error} retry={() => void profile.refetch()} />}
            {profile.isPending && <Loading />}
            {profile.data && (
              <ProfileForm
                key={JSON.stringify(profile.data)}
                profile={profile.data}
                savedAt={savedAt}
                onSaved={() => setSavedAt(Date.now())}
              />
            )}
            <Connection />
            {!alone && <People />}
            <Backup />
            {account?.owner && <Invites />}
            {account &&
              (account.owner ? <SignedIn email={account.email} /> : <Account email={account.email} />)}
          </div>
        </div>
      </Groups.Provider>
    </Page>
  );
}
