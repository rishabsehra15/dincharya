import { afterEach, describe, expect, it, vi } from "vitest";
import { DoorError, doorOf } from "./door.ts";
import type { Env } from "./env.ts";
import { fakePolicy, GUEST_POLICY } from "./testing/guests.ts";

const door = (vars: Partial<Env> = {}) => {
  const d = doorOf({ ...GUEST_POLICY, ...vars } as Env);
  if (!d) throw new Error("no door");
  return d;
};
const add = (...let_: string[]) => door().settle(() => ({ let: let_, stop: [] }));
const stub = (...args: Parameters<typeof fakePolicy>) => {
  const cf = fakePolicy(...args);
  vi.stubGlobal("fetch", cf.fetch);
  return cf;
};
afterEach(() => vi.unstubAllGlobals());

describe("the guests' policy of the login", () => {
  it.each(Object.keys(GUEST_POLICY))("is not there without %s", (name) => {
    expect(doorOf({ ...GUEST_POLICY, [name]: "" } as Env)).toBeNull();
  });

  it("adds the addresses that are missing, each once, and keeps all else that was set up", async () => {
    // Arrange: the policy holds an address in other letters, and a rule that is no address.
    const cf = stub(["A@example.com"]);
    const rule = { email_domain: { domain: "example.org" } };
    cf.policy.include.push(rule);

    // Act
    await add("a@example.com", "b@example.com", "b@example.com");

    // Assert
    expect(cf.asked.map((x) => [x.method, x.url])).toEqual([
      ["GET", "https://api.cloudflare.com/client/v4/accounts/acc/access/policies/pol"],
      ["PUT", "https://api.cloudflare.com/client/v4/accounts/acc/access/policies/pol"],
    ]);
    expect(cf.asked[1]?.body).toEqual({
      name: "Guests",
      decision: "allow",
      session_duration: "720h",
      exclude: [],
      include: [{ email: { email: "A@example.com" } }, rule, { email: { email: "b@example.com" } }],
    });
    expect(cf.asked[0]?.headers).toMatchObject({ authorization: "Bearer secret-token" });
  });

  it("writes nothing when nothing is to change", async () => {
    const cf = stub(["a@example.com"]);
    await door().settle(() => ({ let: ["a@example.com"], stop: ["nobody@example.com"] }));
    expect(cf.asked.map((x) => x.method)).toEqual(["GET"]);
  });

  it("takes out one address and no other, also while it adds one", async () => {
    const cf = stub(["Ab@example.com", "b@example.com"]);
    await door().settle(() => ({ let: ["c@example.com"], stop: ["ab@example.com"] }));
    expect(cf.emails()).toEqual(["b@example.com", "c@example.com"]);
  });

  it("lets nobody new into a policy that guards another application too, and still takes out", async () => {
    // Arrange
    const cf = stub(["a@example.com", "b@example.com"]);
    cf.policy.app_count = 2;

    // Act and assert
    await expect(add("c@example.com")).rejects.toThrow("used by another application too");
    await door().settle(() => ({ let: ["b@example.com"], stop: ["a@example.com"] }));
    expect(cf.emails()).toEqual(["b@example.com"]);
  });

  it("does one change after the other, also after one that failed", async () => {
    // Arrange: the first read fails.
    let first = true;
    const cf = stub([], () => {
      if (!first) return null;
      first = false;
      return Response.json({ success: false }, { status: 500 });
    });
    const d = door();

    // Act
    const all = await Promise.allSettled([
      d.settle(() => ({ let: ["a@example.com"], stop: [] })),
      d.settle(() => ({ let: ["b@example.com"], stop: [] })),
      d.settle(() => ({ let: [], stop: ["b@example.com"] })),
      d.settle(() => ({ let: ["c@example.com"], stop: [] })),
    ]);

    // Assert
    expect(all.map((x) => x.status)).toEqual(["rejected", "fulfilled", "fulfilled", "fulfilled"]);
    expect(cf.emails()).toEqual(["c@example.com"]);
    expect(cf.asked.map((x) => x.method).join(" ")).toBe("GET GET PUT GET PUT GET PUT");
  });

  it("reads a policy without rules as an empty one", async () => {
    const cf = stub([]);
    Object.assign(cf.policy, { include: undefined, app_count: undefined });
    await add("a@example.com");
    expect(cf.emails()).toEqual(["a@example.com"]);
  });

  it.each(["deny", "bypass", "non_identity"])("never writes a policy that says %s", async (decision) => {
    const cf = stub(["a@example.com"]);
    cf.policy.decision = decision;
    await expect(add("b@example.com")).rejects.toThrow("does not allow");
    expect(cf.asked.map((x) => x.method)).toEqual(["GET"]);
  });

  it.each([
    ["a refusal", () => Response.json({ success: false }, { status: 403 }), "Cloudflare said no (HTTP 403)."],
    [
      "a no with a friendly status",
      () => Response.json({ success: false }),
      "Cloudflare said no (HTTP 200).",
    ],
    [
      "an answer that is no JSON",
      () => new Response("<html>", { status: 502 }),
      "Cloudflare said no (HTTP 502).",
    ],
  ])("tells of %s without the token", async (_, answer, says) => {
    stub([], answer);
    const e = await add("a@example.com").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DoorError);
    expect((e as Error).message).toBe(says);
  });

  it("tells when Cloudflare does not answer", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("secret-token");
    });
    await expect(add("a@example.com")).rejects.toThrow(/^Cloudflare did not answer\.$/);
  });
});
