import { BookOpen, Eye, type LucideIcon, Server, Stethoscope, Trash2 } from "lucide-react";
import { type HttpError, useSignUp } from "../api.ts";
import { withBase } from "../base.ts";
import { SITE } from "../route.tsx";
import { FactsForm, Told } from "./FactsForm.tsx";
import s from "./SignUp.module.css";

/** Ends the website's login, so that another address can be used. */
export const SIGN_OUT = "/cdn-cgi/access/logout";

/** The answers with which the portal refuses a login as a whole: the app then shows a door, not a page. */
export const isDoor = (e: unknown): e is HttpError => {
  const kind = (e as HttpError | null)?.kind;
  return kind === "Invited" || kind === "NotInvited";
};

/** What a login without an account sees: the sign-up when it was invited, else that it was not. */
export function Door({ error }: { error: HttpError }) {
  const email = error.email ?? "";
  return (
    <main className={s.door}>
      <div className={`${s.pane} card`}>
        <img src={withBase("/favicon.svg")} alt="" width={60} height={60} />
        {error.kind === "Invited" ? (
          <SignUp email={email} />
        ) : (
          <>
            <h1>No invitation yet</h1>
            <p className={s.intro}>
              {email} has no invitation to {SITE}. Ask the person who sent you the link to invite this
              address.
            </p>
          </>
        )}
        <p className={s.other}>
          Not {email}? <a href={SIGN_OUT}>Use another account</a>
        </p>
      </div>
    </main>
  );
}

/** What a new person is told before anything is stored. */
const TOLD: Array<[LucideIcon, string, string]> = [
  [
    Eye,
    "Only you see your pages",
    "Nobody else in Dincharya sees them, not even the person who invited you.",
  ],
  [
    BookOpen,
    "It reads, it never writes",
    "Dincharya reads your activity, sleep, heart and body data from Google Health and cannot change it.",
  ],
  [
    Server,
    "Where it is stored",
    "Your data is stored in the Cloudflare account of the person who runs this site. They could reach it there, so sign up only if you trust them with it.",
  ],
  [Trash2, "Yours to delete", "You can delete your account and all of its data in Settings."],
  [
    Stethoscope,
    "Not a medical device",
    "Dincharya does not diagnose, and it does not replace a doctor. If you feel unwell, see a doctor whatever the numbers say.",
  ],
];

function SignUp({ email }: { email: string }) {
  const signUp = useSignUp();
  return (
    <>
      <h1>Set up {SITE}</h1>
      <p className={s.intro}>
        Dincharya turns what your tracker sends to Google Health into one clear picture of your day. Four
        facts set your heart-rate zones and reference ranges. Next you connect Google.
      </p>
      <FactsForm
        act="Create my account"
        busyText="Setting up"
        busy={signUp.isPending}
        error={signUp.error?.message}
        onFacts={(facts) => signUp.mutate({ ...facts, email })}
      />
      <Told title="Before you start" points={TOLD} />
    </>
  );
}
