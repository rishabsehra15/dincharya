import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TokenSet } from "@dincharya/google-health";
import { createPortal, type PeopleList } from "@dincharya/portal";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileTokenStore, loadClient, readSeed } from "./files.ts";
import { LOCK_FILE, ServerRunning, takeLock } from "./lock.ts";
import { People } from "./people.ts";
import { seedRecords } from "./seed.ts";

const ORIGINS = ["http://127.0.0.1:8484"];
const NOW = Date.parse("2026-11-30T12:00:00Z") / 1000;
const MAYA = { name: "Maya", birthDate: "1996-01-02", sex: "female" as const, heightCm: 160 };

function setup(withClient = true) {
  const dir = mkdtempSync(join(tmpdir(), "hp-people-"));
  const clientFile = join(dir, "client.json");
  if (withClient)
    writeFileSync(
      clientFile,
      JSON.stringify({
        installed: { client_id: "cid", client_secret: "sec", redirect_uris: ["http://localhost"] },
      }),
    );
  const make = () =>
    new People({
      dataDir: dir,
      defaultId: "me",
      clientFile,
      tokenFile: (id) => join(dir, `token-${id}.json`),
      redirectUri: "http://127.0.0.1:8484/oauth/callback",
    });
  const people = make();
  const app = createPortal(people, { origins: ORIGINS });
  const call = (method: string, path: string, person?: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        host: "127.0.0.1:8484",
        "x-dincharya-request": "1",
        "content-type": "application/json",
        ...(person ? { "x-dincharya-person": person } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { dir, make, people, app, call, clientFile };
}

describe("one server for one folder", () => {
  const folder = () => mkdtempSync(join(tmpdir(), "hp-lock-"));

  it("gives the folder to the first server and refuses a second one while the first runs", () => {
    // Arrange
    const dir = folder();

    // Act
    const release = takeLock(dir);

    // Assert: a second server is refused and told which folder is taken.
    expect(() => takeLock(dir)).toThrow(ServerRunning);
    expect(() => takeLock(dir)).toThrow(dir);
    expect(statSync(join(dir, LOCK_FILE)).mode & 0o777).toBe(0o600);
    // When the first one ends, the folder is free again. Giving the lock back twice does no harm.
    release();
    release();
    const again = takeLock(dir);
    expect(() => takeLock(dir)).toThrow(ServerRunning);
    again();
  });

  it("is free after a server that was killed, with nothing to clean up", async () => {
    // Arrange: another process takes the folder and is then killed without a chance to tidy up.
    const dir = folder();
    const script = `import("${join(import.meta.dirname, "lock.ts")}").then((m) => { m.takeLock(${JSON.stringify(dir)}); console.log("held"); setInterval(() => {}, 1000); });`;
    const child = spawn(process.execPath, ["--import", "tsx", "-e", script], {
      cwd: join(import.meta.dirname, "../../.."),
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((done, fail) => {
      child.stdout.on("data", (d: Buffer) => String(d).includes("held") && done());
      child.on("exit", (code) => fail(new Error(`the other server ended early (${code})`)));
    });

    // Act and assert: while it runs the folder is taken; once it is killed the folder is free.
    expect(() => takeLock(dir)).toThrow(ServerRunning);
    child.removeAllListeners("exit");
    const gone = new Promise<void>((done) => child.on("exit", () => done()));
    child.kill("SIGKILL");
    await gone;
    expect(readdirSync(dir)).toContain(LOCK_FILE);
    takeLock(dir)();
  });
});

describe("files", () => {
  it("stores a token owner-only and reads it back", () => {
    const dir = mkdtempSync(join(tmpdir(), "hp-token-"));
    const path = join(dir, "sub", "token-t1.json");
    const tokens = new FileTokenStore(path);
    expect(tokens.read()).toBeNull();
    const token: TokenSet = { access_token: "A", refresh_token: "R", expires_at: NOW + 3600 };
    tokens.write(token);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(tokens.read()).toEqual(token);
  });

  it("removes a token file, and has nothing to remove when there is none", () => {
    const dir = mkdtempSync(join(tmpdir(), "hp-token-"));
    const path = join(dir, "token-t1.json");
    const tokens = new FileTokenStore(path);
    tokens.remove();
    tokens.write({ access_token: "A", refresh_token: "R", expires_at: NOW + 3600 });
    expect(readdirSync(dir)).toEqual(["token-t1.json"]);

    tokens.remove();

    expect(readdirSync(dir)).toEqual([]);
    expect(tokens.read()).toBeNull();
  });

  it("replaces a token file whole: through a file beside it, never by writing into it", () => {
    // Arrange: a saved token.
    const dir = mkdtempSync(join(tmpdir(), "hp-token-"));
    const path = join(dir, "token-t1.json");
    const tokens = new FileTokenStore(path);
    const first: TokenSet = { access_token: "A", refresh_token: "R", expires_at: NOW + 3600 };
    tokens.write(first);
    const before = statSync(path).ino;

    // Act
    tokens.write({ ...first, access_token: "B" });

    // Assert: the name now leads to a new file, complete and owner-only, and nothing else is
    // left in the folder. A reader sees the old token or the new one, never a part of one.
    expect(statSync(path).ino).not.toBe(before);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(tokens.read()).toEqual({ ...first, access_token: "B" });
    expect(readdirSync(dir)).toEqual(["token-t1.json"]);
  });

  it("leaves nothing behind when a token cannot be saved", () => {
    // Arrange: the name of the token file is taken by a folder with something in it.
    const dir = mkdtempSync(join(tmpdir(), "hp-token-"));
    const path = join(dir, "token-t1.json");
    mkdirSync(path);
    writeFileSync(join(path, "x"), "");

    // Act and assert: the failure is told, and no half-made file stays beside it.
    expect(() =>
      new FileTokenStore(path).write({ access_token: "A", refresh_token: "R", expires_at: NOW + 3600 }),
    ).toThrow();
    expect(readdirSync(dir)).toEqual(["token-t1.json"]);
  });

  it("takes a token file that cannot be read as a token for no login, and does not fail", async () => {
    // Arrange: token files as a crash in the middle of a write, or a hand, can leave them.
    const dir = mkdtempSync(join(tmpdir(), "hp-token-"));
    const path = join(dir, "token-t1.json");
    const tokens = new FileTokenStore(path);
    for (const text of [
      '{"access_token":"A","refresh_tok',
      "",
      "null",
      "[]",
      '"token"',
      '{"access_token":"A"}',
    ]) {
      writeFileSync(path, text);
      // Act and assert
      expect(tokens.read(), text).toBeNull();
    }

    // The portal shows such a person as not connected; Settings still loads, and a new
    // sign-in replaces the file.
    const { call, dir: home } = setup();
    writeFileSync(join(home, "token-me.json"), '{"access_token":"A","refresh_tok');
    const res = await call("GET", "/api/status");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { login: object }).login).toMatchObject({
      connected: false,
      needsLogin: false,
    });
    expect(((await (await call("GET", "/api/people")).json()) as PeopleList).people[0]?.connected).toBe(
      false,
    );
  });

  it("reads the OAuth client file, and asks for a login when there is none", () => {
    const { clientFile, dir } = setup();
    expect(loadClient(clientFile)).toMatchObject({ clientId: "cid", clientSecret: "sec" });
    expect(() => loadClient(join(dir, "missing.json"))).toThrow("OAuth client file not found");
    expect(readFileSync(clientFile, "utf8")).toContain("cid");
  });

  it("leaves out a seed record that is not valid, says so, and loads the others", () => {
    // Arrange: a seed with a tape on a day that does not exist, a lab report with no results, a
    // scan file with one bad day, and one good record of each kind.
    const { dir, people } = setup();
    const inbody = join(dir, "inbody.txt");
    writeFileSync(
      inbody,
      "Date\tMeasurement device.\tWeight(kg)\n20261121081500\t380\t81.6\n20261340120000\t380\t80.9\n",
    );
    const lab = {
      id: "lab-1",
      date: "2026-09-10",
      source: "GP",
      results: [],
      comments: {},
      notTested: [],
      questions: [],
    };
    writeFileSync(
      join(dir, "seed-me.json"),
      JSON.stringify({
        records: {
          inbodyFiles: [inbody],
          labs: [lab, { id: "lab-2", date: "2026-10-01" }],
          measurements: [
            { id: "m1", date: "2026-11-20", site: "waist-mid", cm: 88, source: "seed" },
            { id: "m2", date: "2026-13-40", site: "waist-mid", cm: 88, source: "seed" },
          ],
        },
      }),
    );
    const me = people.person("me");
    if (!me) throw new Error("no default person");
    const said: string[] = [];
    const log = console.error;
    console.error = (line: string) => void said.push(line);

    // Act
    const loaded = seedRecords(me.store, people.seedFile("me"));
    console.error = log;

    // Assert: the server is not stopped by a bad record; it is named and left out.
    expect(loaded).toEqual({ scans: 1, labs: 1, measurements: 1 });
    expect(
      me.store
        .allRecords()
        .map((r) => r.id)
        .sort(),
    ).toEqual(["inbody-20261121081500", "lab-1", "m1"]);
    expect(said).toHaveLength(3);
    expect(said.join(" ")).toContain("m2");
    expect(said.join(" ")).toContain("lab-2");
    expect(said.join(" ")).toContain("inbody-20261340120000");
  });

  it("loads the records and the profile of a seed file, once however often it runs", () => {
    // Arrange: a seed with a profile, a measurement, a lab report, one InBody export and one that
    // does not exist.
    const { dir, people } = setup();
    const seed = join(dir, "seed-me.json");
    const inbody = join(dir, "inbody.txt");
    writeFileSync(
      inbody,
      "Date\tMeasurement device.\tWeight(kg)\tBody Fat Mass(kg)\tPercent Body Fat(%)\n20261118081500\t380\t81.6\t18.7\t22.9\n",
    );
    writeFileSync(
      seed,
      JSON.stringify({
        profile: { name: "Alex", stepGoal: 9000 },
        records: {
          inbodyFiles: [inbody, join(dir, "gone.txt")],
          labs: [
            {
              id: "lab-1",
              date: "2026-09-10",
              source: "GP",
              results: [],
              comments: {},
              notTested: [],
              questions: [],
            },
          ],
          measurements: [{ id: "m1", date: "2026-11-20", site: "waist-mid", cm: 88, source: "seed" }],
        },
      }),
    );
    const me = people.person("me");
    if (!me) throw new Error("no default person");

    // Act
    const first = seedRecords(me.store, people.seedFile("me"));
    seedRecords(me.store, people.seedFile("me"));

    // Assert
    expect(first).toEqual({ scans: 1, labs: 1, measurements: 1 });
    expect(me.store.records("measurement")).toHaveLength(1);
    expect(me.store.records("scan")).toHaveLength(1);
    expect(me.store.records("lab")).toHaveLength(1);
    // One that was deleted in the app stays deleted, until the file says something else about it.
    me.store.deleteRecord("m1");
    seedRecords(me.store, people.seedFile("me"));
    expect(me.store.records("measurement")).toHaveLength(0);
    writeFileSync(seed, readFileSync(seed, "utf8").replace('"cm":88', '"cm":87'));
    seedRecords(me.store, people.seedFile("me"));
    expect(me.store.records("measurement")).toMatchObject([{ cm: 87 }]);
    expect(me.profile()).toMatchObject({ name: "Alex", stepGoal: 9000 });
    expect(readSeed(join(dir, "seed-nobody.json"))).toBeNull();
    expect(seedRecords(me.store, join(dir, "seed-nobody.json"))).toEqual({
      scans: 0,
      labs: 0,
      measurements: 0,
    });
  });
});

describe("one Google account for one person, on the Mac", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("refuses a sign-in with the account of another person and leaves both people as they were", async () => {
    // Arrange: two people in files of their own; Google's token endpoint answers for one account.
    const { call, app, dir } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    const idToken = (sub: string) =>
      `e30.${Buffer.from(JSON.stringify({ iss: "https://accounts.google.com", aud: "cid", exp: 4_000_000_000, sub })).toString("base64url")}.c2ln`;
    const signIn = async (person: string, sub: string, headers: Record<string, string> = {}) => {
      const { url } = (await (await call("POST", "/api/login", person)).json()) as { url: string };
      vi.stubGlobal("fetch", async () =>
        Response.json({
          access_token: `A-${sub}`,
          refresh_token: "R",
          expires_in: 3600,
          id_token: idToken(sub),
        }),
      );
      const res = await app.request(
        `/oauth/callback?code=c&state=${new URL(url).searchParams.get("state")}`,
        {
          headers: { host: "127.0.0.1:8484", ...headers },
        },
      );
      return res.headers.get("location");
    };
    const tokenOf = (id: string) => new FileTokenStore(join(dir, `token-${id}.json`)).read();
    expect(await signIn("me", "X")).toBe("/settings?person=me&login=ok");
    const mine = tokenOf("me");

    // Act: Maya's sign-in comes back with X, with a header from the browser that says no
    // account is taken.
    const refused = await signIn("maya", "X", { "x-dincharya-taken-accounts": encodeURIComponent("[]") });

    // Assert
    expect(refused).toBe("/settings?person=maya&login=account_in_use");
    expect(tokenOf("maya")).toBeNull();
    expect(tokenOf("me")).toEqual(mine);
    const list = (await (await call("GET", "/api/people")).json()) as PeopleList;
    expect(list.people.map((p) => [p.id, p.connected])).toEqual([
      ["me", true],
      ["maya", false],
    ]);
    // Her own account works, and Me may sign in with X again.
    expect(await signIn("maya", "Y")).toBe("/settings?person=maya&login=ok");
    expect(tokenOf("maya")?.access_token).toBe("A-Y");
    expect(await signIn("me", "X")).toBe("/settings?person=me&login=ok");
    expect(tokenOf("me")?.gen).not.toBe(mine?.gen);
    // Me is disconnected: the token file is gone, and X is free for Maya.
    expect(await (await call("POST", "/api/disconnect", "me")).json()).toEqual({ disconnected: true });
    expect(readdirSync(dir).filter((f) => f.startsWith("token-"))).toEqual(["token-maya.json"]);
    expect(((await (await call("GET", "/api/people")).json()) as PeopleList).people[0]?.connected).toBe(
      false,
    );
    expect(await signIn("maya", "X")).toBe("/settings?person=maya&login=ok");
  });
});

describe("people on the Mac", () => {
  it("starts with the default person and keeps each person in a file of their own", async () => {
    const { call, dir } = setup();
    expect((await (await call("GET", "/api/people")).json()) as PeopleList).toEqual({
      people: [
        {
          id: "me",
          name: "Me",
          factsKnown: false,
          connected: false,
          tone: "p1",
          account: null,
          loginEndsAt: null,
          syncedAt: null,
        },
      ],
      defaultId: "me",
      you: null,
      login: null,
      canAdd: true,
      signedIn: null,
    });
    expect(await (await call("POST", "/api/people", undefined, MAYA)).json()).toEqual({ id: "maya" });
    expect(statSync(join(dir, "portal-me.db")).isFile()).toBe(true);
    expect(statSync(join(dir, "portal-maya.db")).isFile()).toBe(true);
  });

  it("deletes the files of a person who is removed, and those of nobody else", async () => {
    // Arrange
    const { call, dir } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    const token = join(dir, "token-maya.json");
    new FileTokenStore(token).write({ access_token: "A", refresh_token: "R", expires_at: NOW + 3600 });
    writeFileSync(join(dir, "seed-maya.json"), "{}");

    // Act
    expect((await call("DELETE", "/api/people/maya")).status).toBe(200);

    // Assert
    expect(readdirSync(dir).filter((f) => f.includes("maya"))).toEqual([]);
    expect(existsSync(join(dir, "portal-me.db"))).toBe(true);
  });

  it("finds everyone again after a restart, the default person first", async () => {
    const { call, people, make, dir } = setup();
    await call("POST", "/api/people", undefined, { ...MAYA, name: "Aa" });
    await call("POST", "/api/people", undefined, MAYA);
    // A file that is not a person's database is left alone.
    writeFileSync(join(dir, "portal-Not A Person.db"), "");
    people.close();

    const again = make();

    expect(again.all().map((p) => [p.id, p.profile().name])).toEqual([
      ["me", "Me"],
      ["aa", "Aa"],
      ["maya", "Maya"],
    ]);
    again.close();
  });

  it("signs a person in through the client file and keeps the token in their own file", async () => {
    const { call, people, dir } = setup();
    await call("POST", "/api/people", undefined, MAYA);
    const { url } = (await (await call("POST", "/api/login", "maya")).json()) as { url: string };
    const q = new URL(url).searchParams;
    expect(q.get("client_id")).toBe("cid");
    expect(q.get("redirect_uri")).toBe("http://127.0.0.1:8484/oauth/callback");
    expect(q.get("state")).toMatch(/^maya\./);

    people.person("maya")?.tokens.status();
    new FileTokenStore(join(dir, "token-maya.json")).write({
      access_token: "A",
      refresh_token: "R",
      expires_at: NOW + 3600,
    });

    const list = (await (await call("GET", "/api/people")).json()) as PeopleList;
    expect(list.people.map((p) => [p.id, p.connected])).toEqual([
      ["me", false],
      ["maya", true],
    ]);
  });

  it("answers 401 with a kind when the Mac has no OAuth client file", async () => {
    const { call } = setup(false);
    const res = await call("POST", "/api/login");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ kind: "LoginRequired" });
  });
});
