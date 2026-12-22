import { createHash } from "node:crypto";
import type { PeopleList } from "@dincharya/portal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DurableState, Env } from "./env.ts";
import worker, { PersonDO, PortalDO } from "./index.ts";
import { fakeNamespace } from "./testing/fakes.ts";

const A = "a@example.com";
const B = "b@example.com";
/** The word of a login, worked out here on its own: 16 hex characters of a SHA-256. */
const wordOf = (email: string) =>
  createHash("sha256").update(`login\n${email.toLowerCase()}`).digest("hex").slice(0, 16);

/**
 * The Worker with its two kinds of object on Node stand-ins. One person, "me", whose address is
 * nobody's login here: A and B are both users that are linked to no person. `as` says who is
 * signed in for the requests that follow.
 */
function setup() {
  const env = {
    DEV_USER: A,
    OWNER_EMAILS: `${A}, ${B}`,
    ORIGINS: "http://localhost:8787",
    BASE_PATH: "",
  } as Env;
  const person = fakeNamespace((state: DurableState) => new PersonDO(state, env));
  const portal = fakeNamespace((state: DurableState) => new PortalDO(state, env));
  env.PERSON = person.namespace;
  env.PORTAL = portal.namespace;
  /** A request as the browser sends it; `login` is the word the tab holds, undefined for a tab that sends none. */
  const call = (method: string, path: string, opts: { login?: string; body?: unknown } = {}) =>
    worker.fetch(
      new Request(`http://localhost:8787${path}`, {
        method,
        redirect: "manual",
        headers: {
          "x-dincharya-request": "1",
          "content-type": "application/json",
          ...(opts.login === undefined ? {} : { "x-dincharya-login": opts.login }),
        },
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
      }),
      env,
    );
  const people = async () => (await (await call("GET", "/api/people")).json()) as PeopleList;
  const goal = async () =>
    ((await (await call("GET", "/api/profile")).json()) as { stepGoal: number }).stepGoal;
  return {
    call,
    people,
    goal,
    as: (user: string) => {
      env.DEV_USER = user;
    },
  };
}

beforeEach(() =>
  vi.stubGlobal("fetch", async (input: unknown) => {
    throw new Error(`unexpected network request to ${String(input).split("?")[0]}`);
  }),
);
afterEach(() => vi.unstubAllGlobals());

const CHANGED = {
  error: "Another person is signed in now. The page is loading again.",
  kind: "SignedInChanged",
};

describe("the login a tab was opened under", () => {
  it("has a word of its own for each user, also for two users who are no person of the portal", async () => {
    // Arrange and act: the list of people as A sees it, and as B sees it.
    const { people, as } = setup();
    const first = await people();
    as(B);
    const second = await people();

    // Assert: neither is a person, and each has another word: the one worked out from the address.
    expect([first.you, second.you]).toEqual([null, null]);
    expect(first.login).toBe(wordOf(A));
    expect(second.login).toBe(wordOf(B));
    expect(first.login).toMatch(/^[0-9a-f]{16}$/);
    expect(first.login).not.toBe(second.login);
    // Each answer names the address of its own login and no other.
    expect(JSON.stringify(first)).not.toContain(B);
    expect(JSON.stringify(second)).not.toContain(A);
    // The same address in other letters is the same login.
    as("A@Example.COM");
    expect((await people()).login).toBe(first.login);
  });

  it("refuses a tab that holds the word of another login, on a read and on a write, and nothing is written", async () => {
    // Arrange: the tab was opened under A's login. Now B is signed in.
    const { call, goal, as } = setup();
    const tab = wordOf(A);
    as(B);
    const before = await goal();

    // Act
    const answers = [
      await call("GET", "/api/status", { login: tab }),
      await call("PUT", "/api/profile", { login: tab, body: { stepGoal: 12_345 } }),
      await call("GET", "/api/people", { login: tab }),
      await call("GET", "/api/together", { login: tab }),
    ];

    // Assert
    for (const res of answers) {
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual(CHANGED);
    }
    expect(await goal()).toBe(before);
    expect(before).not.toBe(12_345);
  });

  it("lets through the word of the login that is signed in, and a request that sends none", async () => {
    const { call, goal, as } = setup();
    as(B);
    expect((await call("GET", "/api/status", { login: wordOf(B) })).status).toBe(200);
    expect((await call("PUT", "/api/profile", { login: wordOf(B), body: { stepGoal: 9_000 } })).status).toBe(
      200,
    );
    expect(await goal()).toBe(9_000);
    // No header at all (an old tab, a tool): handled as before.
    expect((await call("GET", "/api/status")).status).toBe(200);
    expect((await call("PUT", "/api/profile", { body: { stepGoal: 7_000 } })).status).toBe(200);
    expect(await goal()).toBe(7_000);
  });

  it("does not take an empty word where a user is signed in", async () => {
    // In the cloud every request has a verified user: "no login" is never right.
    const { call } = setup();
    const res = await call("GET", "/api/status", { login: "" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(CHANGED);
  });
});
