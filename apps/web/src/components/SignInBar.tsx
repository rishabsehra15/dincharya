import { withBase } from "../base.ts";
import { useSignedOut } from "../session.ts";
import s from "./SignInBar.module.css";

/**
 * Shown when the website's sign-in ended while something was typed on the page. The sign-in opens
 * in a new tab, so the page and what was typed stay; the next request then goes through.
 */
export function SignInBar() {
  if (!useSignedOut()) return null;
  return (
    <div className={`${s.bar} glass`} role="alert">
      <span>Your sign-in has ended. What you typed is still here.</span>
      <a href={withBase("/")} target="_blank" rel="noopener">
        Sign in again
      </a>
    </div>
  );
}
