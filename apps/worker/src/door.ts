/**
 * The addresses of invited people in Cloudflare Access: a policy of its own that lets them through
 * to the login. With it an invitation is one step. Without it the person who runs the portal adds
 * each address in Cloudflare by hand.
 *
 * The policy opens the login and nothing more. Who has an account is decided by `Accounts` alone.
 */

import type { Env } from "./env.ts";

const API = "https://api.cloudflare.com/client/v4/accounts";
const TIMEOUT_MS = 10_000;
/** What Cloudflare tells about a policy and does not take back when the policy is written. */
const READ_ONLY = ["id", "uid", "account_id", "app_count", "created_at", "updated_at", "reusable"];

export class DoorError extends Error {
  override name = "DoorError";
}

/** Which addresses must be let through, and which must not be any more. */
export interface Guests {
  let: readonly string[];
  stop: readonly string[];
}

export interface Door {
  /**
   * Brings the policy in line. `guests` is asked after the policy was read and in the same moment
   * as it is decided, so that of two changes at the same time the later one knows of the earlier.
   */
  settle(guests: () => Guests): Promise<void>;
}

/** One rule of a policy; only those that name an address are of interest here. */
interface Rule {
  email?: { email?: string };
}
interface Policy {
  decision?: string;
  /** How many applications use this policy. */
  app_count?: number;
  include?: Rule[];
}

const addressOf = (r: Rule): string | undefined => r.email?.email?.toLowerCase();

/** The door of this deployment, or null where one of its three settings is missing. */
export function doorOf(env: Env): Door | null {
  const { GUEST_POLICY_ACCOUNT: account, GUEST_POLICY_ID: policy, GUEST_POLICY_TOKEN: token } = env;
  if (!account || !policy || !token) return null;
  const url = `${API}/${encodeURIComponent(account)}/access/policies/${encodeURIComponent(policy)}`;

  /** The policy as Cloudflare gives it. Anything but a plain yes is a DoorError, which never holds the token. */
  const call = async (init: RequestInit = {}): Promise<Policy> => {
    let status = 0;
    try {
      const res = await fetch(url, {
        ...init,
        headers: { authorization: `Bearer ${token.trim()}`, "content-type": "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      const body = (await res.json()) as { success?: boolean; result?: Policy };
      if (res.ok && body.success && body.result) return body.result;
    } catch {
      // No answer, or one that is not JSON: told below.
    }
    throw new DoorError(status ? `Cloudflare said no (HTTP ${status}).` : "Cloudflare did not answer.");
  };

  const settle = async (guests: () => Guests): Promise<void> => {
    const now = await call();
    // A policy that refuses or skips the login is not the one for guests: a wrong id changes nothing.
    if (now.decision !== "allow") throw new DoorError("The policy for guests in Cloudflare does not allow.");
    const before = now.include ?? [];
    const { let: wanted, stop } = guests();
    const there = new Set(before.map(addressOf));
    const missing = [...new Set(wanted)].filter((x) => !there.has(x));
    // A guest of the portal is no guest of whatever else the policy guards.
    if (missing.length && (now.app_count ?? 1) > 1)
      throw new DoorError("The policy for guests in Cloudflare is used by another application too.");
    const include = [
      ...before.filter((r) => !stop.includes(addressOf(r) ?? "")),
      ...missing.map((email) => ({ email: { email } })),
    ];
    if (!missing.length && include.length === before.length) return;
    // All else in the policy stays as it was set up.
    const rest = Object.fromEntries(Object.entries(now).filter(([k]) => !READ_ONLY.includes(k)));
    await call({ method: "PUT", body: JSON.stringify({ ...rest, include }) });
  };

  // One change at a time: each reads the policy before it writes it.
  let last: Promise<void> = Promise.resolve();
  return {
    settle: (guests) => {
      const mine = last.then(() => settle(guests));
      // A change that failed does not stop the next one.
      last = mine.catch(() => {});
      return mine;
    },
  };
}
