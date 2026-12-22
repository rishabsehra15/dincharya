import { useNavigate } from "@tanstack/react-router";
import { BookOpen, Stethoscope } from "lucide-react";
import { useEffect } from "react";
import { useSaveProfile } from "../api.ts";
import { withBase } from "../base.ts";
import { SITE } from "../route.tsx";
import { FactsForm, Told } from "./FactsForm.tsx";
import s from "./SignUp.module.css";

/**
 * The first page of a person whose date of birth, sex and height were never given: the first
 * person of a new installation. Nothing is worked out from a guess, so no other page is shown yet.
 */
export function Welcome({ connected }: { connected: boolean }) {
  const save = useSaveProfile();
  const navigate = useNavigate();
  const saved = save.isSuccess;
  // Connecting Google is the next thing to do, and Settings opens on it.
  useEffect(() => {
    if (saved) void navigate({ to: connected ? "/" : "/settings", replace: true });
  }, [saved, connected, navigate]);
  return (
    <main className={s.door}>
      <div className={`${s.pane} card`}>
        <img src={withBase("/favicon.svg")} alt="" width={60} height={60} />
        <h1>Set up {SITE}</h1>
        <p className={s.intro}>
          Four facts set your heart-rate zones and reference ranges.{" "}
          {!connected && "Next you connect Google."}
        </p>
        <FactsForm
          act="Continue"
          busyText="Saving"
          busy={save.isPending}
          error={save.isError ? save.error.message : null}
          onFacts={(facts) => save.mutate(facts)}
        />
        <Told
          title="Before you start"
          points={[
            [
              BookOpen,
              "It reads, it never writes",
              `${SITE} reads your activity, sleep, heart and body data from Google Health and cannot change it.`,
            ],
            [
              Stethoscope,
              "Not a medical device",
              `${SITE} does not diagnose, and it does not replace a doctor. If you feel unwell, see a doctor whatever the numbers say.`,
            ],
          ]}
        />
      </div>
    </main>
  );
}
