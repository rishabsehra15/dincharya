import { useStatus } from "../api.ts";
import { dayMonth, kindName } from "../format.ts";
import s from "./SyncBanner.module.css";

/** A sync that has run for this long is said on the page; a short one only in the sidebar. */
const LONG_S = 60;

/**
 * Says that a long sync is on its way, what it reads and how far it is. The first one takes some
 * minutes: until it is done the pages hold only a part of the history, and look wrong without it.
 */
export function SyncBanner() {
  const st = useStatus().data;
  const step = st?.sync.step;
  if (!st?.sync.running || !step) return null;
  const first = !st.lastSync;
  if (!first && Date.now() / 1000 - (st.sync.startedAt ?? 0) < LONG_S) return null;
  const at = `${kindName(step.name)}${step.upTo ? `, up to ${dayMonth(step.upTo)}` : ""}`;
  return (
    <div className={`${s.banner} card`} role="status">
      <i className={s.ring} style={{ ["--p" as string]: step.share }} aria-hidden="true" />
      <p>
        <b>{first ? "Reading your history from Google" : "Syncing with Google"}</b>
        <span>
          Part {step.n} of {step.of}: {at}.{first ? " The pages fill in as it comes." : ""}
        </span>
      </p>
      <strong className="num" aria-hidden="true">
        {Math.round(step.share * 100)}%
      </strong>
    </div>
  );
}
