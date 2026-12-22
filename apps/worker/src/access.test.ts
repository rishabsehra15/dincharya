import type { webcrypto } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AccessError, forgetAccessKeys, issuerOf, verifyAccessJwt } from "./access.ts";

const TEAM = "team.cloudflareaccess.com";
const AUD = "aud-of-the-health-app";
const NOW = Date.parse("2026-12-01T10:00:00Z");

const b64url = (data: Uint8Array | string) =>
  Buffer.from(typeof data === "string" ? new TextEncoder().encode(data) : data).toString("base64url");

type Keys = { privateKey: webcrypto.CryptoKey; jwk: Record<string, unknown> };

async function makeKeys(kid: string): Promise<Keys> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid, alg: "RS256" };
  return { privateKey: pair.privateKey, jwk };
}

async function sign(keys: Keys, claims: Record<string, unknown>, header: Record<string, unknown> = {}) {
  const h = b64url(JSON.stringify({ alg: "RS256", kid: keys.jwk.kid, typ: "JWT", ...header }));
  const p = b64url(JSON.stringify(claims));
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    keys.privateKey,
    new TextEncoder().encode(`${h}.${p}`),
  );
  return `${h}.${p}.${b64url(new Uint8Array(sig))}`;
}

const good = (over: Record<string, unknown> = {}) => ({
  iss: `https://${TEAM}`,
  aud: [AUD],
  email: "Alex@Example.com",
  sub: "user-1",
  iat: NOW / 1000 - 60,
  nbf: NOW / 1000 - 60,
  exp: NOW / 1000 + 3600,
  ...over,
});

describe("access token", () => {
  let keys: Keys;
  let other: Keys;
  let fetches = 0;
  let served: Array<Record<string, unknown>> = [];
  const fetcher = (async (url: string) => {
    fetches++;
    expect(url).toBe(`https://${TEAM}/cdn-cgi/access/certs`);
    return Response.json({ keys: served });
  }) as unknown as typeof fetch;
  const verify = (token: string, now = NOW, aud = AUD) =>
    verifyAccessJwt(token, { teamDomain: TEAM, aud }, { now, fetch: fetcher });

  beforeAll(async () => {
    keys = await makeKeys("key-1");
    other = await makeKeys("key-2");
  });
  beforeEach(() => {
    forgetAccessKeys();
    fetches = 0;
    served = [keys.jwk];
  });

  it("accepts a token signed by the team for this application, and reads the team's keys once", async () => {
    const token = await sign(keys, good());
    expect(await verify(token)).toEqual({ email: "alex@example.com", sub: "user-1" });
    expect(await verify(await sign(keys, good({ aud: AUD, email: "s@example.com" })))).toMatchObject({
      email: "s@example.com",
    });
    expect(fetches).toBe(1);
    expect(issuerOf(`https://${TEAM}/`)).toBe(`https://${TEAM}`);
  });

  it("refuses a token for another application, another team, or one outside its dates", async () => {
    await expect(verify(await sign(keys, good({ aud: ["another-app"] })))).rejects.toThrow(
      "another application",
    );
    await expect(verify(await sign(keys, good()), NOW, "")).rejects.toThrow("another application");
    await expect(
      verify(await sign(keys, good({ iss: "https://evil.cloudflareaccess.com" }))),
    ).rejects.toThrow("another team");
    await expect(verify(await sign(keys, good({ exp: NOW / 1000 - 1 })))).rejects.toThrow("has ended");
    await expect(verify(await sign(keys, good({ exp: undefined })))).rejects.toThrow("has ended");
    await expect(verify(await sign(keys, good({ nbf: NOW / 1000 + 600 })))).rejects.toThrow("not valid yet");
    // A service token names no person: the portal is for people.
    await expect(verify(await sign(keys, good({ email: undefined, common_name: "bot" })))).rejects.toThrow(
      "names no person",
    );
  });

  it("refuses a changed token, a token signed by someone else, and anything that is not a signed token", async () => {
    const token = await sign(keys, good());
    const [h, , s] = token.split(".");
    const forged = `${h}.${b64url(JSON.stringify(good({ email: "attacker@example.com" })))}.${s}`;
    await expect(verify(forged)).rejects.toThrow("signature is wrong");
    // Same key id, another key pair.
    const impostor = await sign(
      { privateKey: other.privateKey, jwk: { ...other.jwk, kid: "key-1" } },
      good(),
    );
    await expect(verify(impostor)).rejects.toThrow("signature is wrong");
    await expect(verify(await sign(keys, good(), { alg: "none" }))).rejects.toThrow("does not accept");
    await expect(verify(await sign(keys, good(), { alg: "HS256" }))).rejects.toThrow("does not accept");
    await expect(verify("not-a-token")).rejects.toThrow("not a signed token");
    await expect(verify("a.b.c")).rejects.toBeInstanceOf(AccessError);
  });

  it("asks for the keys again for a key it has not seen, but not on every such token", async () => {
    // Arrange: the team has one key; a token comes signed with a newer one.
    await verify(await sign(keys, good()));
    const newer = await sign(other, good());

    // Act and assert: an unknown key is refused, without a second read inside a minute.
    await expect(verify(newer)).rejects.toThrow("a key the team does not have");
    await expect(verify(newer)).rejects.toThrow("a key the team does not have");
    expect(fetches).toBe(1);
    // After the team has rotated its keys and a minute has passed, the new key is found.
    served = [keys.jwk, other.jwk];
    expect(await verify(newer, NOW + 61_000)).toMatchObject({ email: "alex@example.com" });
    expect(fetches).toBe(2);
  });

  it("fails closed when the team's keys cannot be read", async () => {
    const down = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    await expect(
      verifyAccessJwt(await sign(keys, good()), { teamDomain: TEAM, aud: AUD }, { now: NOW, fetch: down }),
    ).rejects.toThrow("could not be read");
  });
});
