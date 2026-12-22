import { useQueryClient } from "@tanstack/react-query";
import { Download, Upload } from "lucide-react";
import { useState } from "react";
import { call, HttpError, importExport, type PersonExport, readExport, useStatus } from "../api.ts";
import { count } from "../format.ts";
import { Ask, Group } from "./Group.tsx";
import s from "./Settings.module.css";

/** Everything this person typed in, as one file: to keep, or to carry to another copy of Dincharya. */
export function Backup() {
  const status = useStatus();
  // One panel per person: its state (a question that is open, a note, a load on its way) belongs
  // to the person it was started for and is gone when another person is on screen.
  return <BackupFor key={status.data?.person ?? ""} />;
}

function BackupFor() {
  const status = useStatus();
  const qc = useQueryClient();
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const person = status.data?.person;

  const download = async () => {
    setBusy(true);
    try {
      const data = await call<PersonExport>("/api/export", {}, person);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `dincharya-${data.person}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNote({ text: `Saved ${count(data.records.length, "record")} and the profile.` });
    } catch (e) {
      setNote({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  // A file made from another person is not loaded without a second, explicit step. The person a
  // file goes to is fixed when the file is picked: switching person while it is read does not send
  // it somewhere else.
  const [other, setOther] = useState<{ file: PersonExport; into: string; name: string } | null>(null);
  const send = async (file: PersonExport, into: string, name: string, sure: boolean) => {
    setBusy(true);
    try {
      const done = await importExport(file, into, sure);
      await qc.invalidateQueries();
      setOther(null);
      setNote({
        text: `Loaded ${count(done.records, "record")} and ${count(done.profileFields, "profile setting")} for ${name}.`,
      });
    } catch (e) {
      if (e instanceof HttpError && e.kind === "WrongPerson" && !sure) {
        setOther({ file, into, name });
        setNote(null);
      } else setNote({ text: (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  const upload = async (picked: File | undefined) => {
    const into = person;
    const name = status.data?.profile.name;
    if (!picked || !into || !name) return;
    try {
      await send(readExport(await picked.text()), into, name, false);
    } catch (e) {
      setNote({ text: (e as Error).message, bad: true });
    }
  };

  return (
    <Group id="records" summary="One file to keep or to move">
      <p className={s.said}>
        The profile, targets, blood tests, body scans and measurements {status.data?.profile.name ?? "you"}{" "}
        typed in, as one file. The synced data is not in it: Dincharya reads that from Google again.
      </p>
      <div className={s.tiles}>
        <button type="button" onClick={() => void download()} disabled={busy || !person}>
          <Download size={24} strokeWidth={1.75} aria-hidden />
          <b>Download the file</b>
          <small>To keep, or to move to another Dincharya</small>
        </button>
        <label data-disabled={busy || undefined}>
          <Upload size={24} strokeWidth={1.75} aria-hidden />
          <b>Load a file</b>
          <small>Made by Dincharya, here or elsewhere</small>
          <input
            type="file"
            accept="application/json,.json"
            aria-label="Load a file"
            disabled={busy}
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {other && (
        <Ask
          act={`Load it into ${other.name}`}
          busy={busy}
          onAct={() => void send(other.file, other.into, other.name, true)}
          onCancel={() => setOther(null)}
        >
          This file was made from another person ({other.file.profile?.name ?? other.file.person}). Loading it
          puts their profile and records into {other.name}.
        </Ask>
      )}
      {note && (
        <p className={note.bad ? s.bad : s.ok} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      )}
    </Group>
  );
}
