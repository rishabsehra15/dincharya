import type { TokenSet } from "@dincharya/google-health";
import { describe, expect, it, vi } from "vitest";
import { accountOf } from "./account.ts";
import { dailyKey, deviceOf, toDaily, toSleep, toTrackerZones, toWorkout } from "./parse.ts";
import { createPersonApp, type PersonContext, type PersonExport } from "./person.ts";
import { DAY, FakeApi, idToken, memoryStore, memoryTokens, NO_CLIENT, OAUTH, taken } from "./testing.ts";
import { LoginFlow, personOfState, Tokens } from "./tokens.ts";

const NOW = Date.parse("2026-11-27T12:00:00Z") / 1000;

describe("parse", () => {
  it("reads a sleep session with stages", () => {
    const s = toSleep("k", {
      sleep: {
        interval: {
          startTime: "2026-11-27T00:42:00Z",
          endTime: "2026-11-27T08:14:00.5Z",
          startUtcOffset: "0s",
          endUtcOffset: "3600s",
        },
        summary: { minutesAsleep: "446" },
        metadata: { mainSleep: true },
        stages: [
          { startTime: "2026-11-27T03:00:00Z", endTime: "2026-11-27T03:05:00Z", type: "AWAKE" },
          { startTime: "2026-11-27T03:05:00Z", endTime: "2026-11-27T04:00:00Z", type: "MYSTERY" },
        ],
      },
    });
    expect(s).toMatchObject({ id: "k", asleepMin: 446, main: true, nap: false, endOff: 3600 });
    expect(s?.stages.map((x) => x.type)).toEqual(["AWAKE", "OTHER"]);
    expect(toSleep("k", {})).toBeNull();
  });

  it("reads a workout, with distance in metres and the device as source", () => {
    const p = {
      dataSource: { platform: "HEALTH_KIT", device: { displayName: "Woodway" } },
      exercise: {
        interval: {
          startTime: "2026-11-22T17:22:52Z",
          endTime: "2026-11-22T17:42:30Z",
          startUtcOffset: "0s",
        },
        exerciseType: "RUNNING",
        displayName: "Run",
        activeDuration: "1178.1s",
        metricsSummary: { distanceMillimeters: 3_000_000 },
      },
    };
    expect(toWorkout("w", p)).toMatchObject({
      type: "RUNNING",
      distanceM: 3000,
      activeSec: 1178.1,
      source: "Woodway",
    });
    expect(
      toWorkout("w", {
        exercise: {
          interval: { startTime: "2026-11-22T17:22:52Z", endTime: "2026-11-22T17:42:30Z" },
          metricsSummary: {},
        },
      })?.distanceM,
    ).toBeNull();
    expect(deviceOf({ dataSource: { application: { packageName: "com.apple.health" } } })).toBe(
      "com.apple.health",
    );
    expect(deviceOf({})).toBe("unknown");
  });

  it("keeps the tracker's own workout numbers and zone thresholds", () => {
    const w = toWorkout("w", {
      exercise: {
        interval: { startTime: "2026-11-22T17:22:52Z", endTime: "2026-11-22T17:42:30Z" },
        metricsSummary: {
          averageHeartRateBeatsPerMinute: "148",
          caloriesKcal: 210.5,
          heartRateZoneDurations: { moderateTime: "300s", vigorousTime: "720s" },
        },
      },
    });
    expect(w?.tracker).toEqual({ meanHr: 148, moderateMin: 5, vigorousMin: 12, peakMin: 0, kcal: 210.5 });
    const bare = toWorkout("w", {
      exercise: { interval: { startTime: "2026-11-22T17:22:52Z", endTime: "2026-11-22T17:42:30Z" } },
    });
    expect(bare?.tracker).toEqual({
      meanHr: null,
      moderateMin: null,
      vigorousMin: null,
      peakMin: null,
      kcal: null,
    });

    const zones = toTrackerZones({
      dailyHeartRateZones: {
        date: { year: 2026, month: 11, day: 27 },
        heartRateZones: [
          { heartRateZoneType: "MODERATE", minBeatsPerMinute: "108" },
          { heartRateZoneType: "VIGOROUS", minBeatsPerMinute: 134 },
        ],
      },
    });
    expect(zones).toEqual({ date: "2026-11-27", moderate: 108, vigorous: 134, peak: null });
    expect(toTrackerZones({})).toBeNull();
  });

  it("reads daily points, skips NaN strings, and keys them by date and platform", () => {
    const d = { year: 2026, month: 11, day: 27 };
    const temp = {
      dataSource: { platform: "FITBIT" },
      dailySleepTemperatureDerivations: {
        date: d,
        nightlyTemperatureCelsius: 34.3,
        baselineTemperatureCelsius: "NaN",
      },
    };
    expect(toDaily("daily-sleep-temperature-derivations", temp)).toMatchObject({
      date: "2026-11-27",
      v: 34.3,
      src: "FITBIT",
      meta: { baselineTemperatureCelsius: "NaN" },
    });
    expect(
      toDaily("daily-resting-heart-rate", {
        dailyRestingHeartRate: {
          date: d,
          beatsPerMinute: "63",
          dailyRestingHeartRateMetadata: { calculationMethod: "WITH_SLEEP" },
        },
      }),
    ).toMatchObject({ v: 63, src: "OTHER", meta: { calculationMethod: "WITH_SLEEP" } });
    expect(
      toDaily("daily-heart-rate-variability", {
        dailyHeartRateVariability: { date: d, averageHeartRateVariabilityMilliseconds: "NaN" },
      }),
    ).toBeNull();
    expect(
      toDaily("daily-vo2-max", { dailyVo2Max: { date: d, vo2Max: 41.3, estimated: true } })?.meta?.estimated,
    ).toBe(true);
    expect(toDaily("nope", {})).toBeNull();
    expect(
      dailyKey("daily-vo2-max", { dataSource: { platform: "FITBIT" }, dailyVo2Max: { date: d } }),
    ).toEqual({ key: "2026-11-27|FITBIT", date: "2026-11-27" });
    expect(dailyKey("daily-vo2-max", {})).toBeNull();
  });
});

const TOKEN: TokenSet = {
  access_token: "A",
  refresh_token: "R",
  expires_at: NOW + 3600,
  refresh_expires_at: NOW + 3 * DAY,
};

describe("tokens and login", () => {
  it("reports the connection and refreshes a token that is about to end, once for all callers", async () => {
    // Arrange
    const kept = memoryTokens();
    let refreshes = 0;
    const tokens = new Tokens(
      kept,
      OAUTH,
      () => "first",
      async (_url, form) => {
        refreshes++;
        expect(form).toMatchObject({ grant_type: "refresh_token", refresh_token: "R", client_id: "cid" });
        return { access_token: "B", expires_in: 3600 };
      },
    );

    // Act and assert: no login, then a good token, then one that needs a refresh.
    expect(tokens.status()).toEqual({
      connected: false,
      refreshExpiresAt: null,
      daysLeft: null,
      needsLogin: false,
      account: null,
    });
    await expect(tokens.accessToken()).rejects.toThrow("No Google login saved");
    kept.write(TOKEN);
    expect(await tokens.accessToken(() => NOW)).toBe("A");
    expect(tokens.status(NOW)).toMatchObject({ connected: true, daysLeft: 3 });
    // After its last day it asks for a new sign-in, as one that Google refused does.
    expect(tokens.status(NOW + 4 * DAY)).toMatchObject({ connected: false, needsLogin: true, daysLeft: 0 });
    expect(tokens.status(NOW + 4 * DAY).connected).toBe(false);
    const late = () => NOW + 3590;
    expect(await Promise.all([tokens.accessToken(late), tokens.accessToken(late)])).toEqual(["B", "B"]);
    expect(refreshes).toBe(1);
    // The refresh token is kept when Google sends none.
    expect(kept.token).toMatchObject({ access_token: "B", refresh_token: "R" });
  });

  it("starts a login with PKCE, names the person in the state, and refuses a redirect it did not start", async () => {
    const store = memoryStore();
    const flow = new LoginFlow("maya", store, memoryTokens(), OAUTH);
    const url = new URL(await flow.start());
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:8484/oauth/callback");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const state = url.searchParams.get("state") ?? "";
    expect(personOfState(state)).toBe("maya");
    expect(flow.matches(state)).toBe(true);
    expect(flow.matches("other")).toBe(false);
    expect(flow.matches(undefined)).toBe(false);
    await expect(flow.finish("code", "other")).rejects.toThrow("expired or does not belong");
    // A sign-in belongs to the portal user who started it (nobody, on a host with no login).
    expect(flow.startedBy(null)).toBe(true);
    expect(flow.startedBy("someone@example.com")).toBe(false);
    await expect(flow.finish("code", state, "someone@example.com")).rejects.toThrow(
      "started by another user",
    );
    expect(flow.matches(state)).toBe(true);
  });

  it("reads the person from a state only when it has the portal's shape", () => {
    expect(personOfState("me.abcdefghijklmnopqrstuvwxyzABCDEF")).toBe("me");
    expect(personOfState("unknown")).toBeNull();
    expect(personOfState("Me.abcdefghijklmnopqrstuvwxyz")).toBeNull();
    expect(personOfState("me.short")).toBeNull();
    expect(personOfState("../x.abcdefghijklmnopqrstuvwxyz")).toBeNull();
    expect(personOfState(undefined)).toBeNull();
  });

  it("finishes a login in another process than the one that started it, within ten minutes", async () => {
    // Arrange: the login is started, then the process is gone; only the store is left.
    const store = memoryStore();
    const kept = memoryTokens();
    let t = NOW * 1000;
    const url = new URL(await new LoginFlow("me", store, kept, OAUTH, undefined, () => t).start());
    const state = url.searchParams.get("state") ?? "";
    const post = async (_url: string, form: Record<string, string>) => {
      expect(form).toMatchObject({ grant_type: "authorization_code", code: "the-code" });
      expect(form.code_verifier?.length).toBeGreaterThan(40);
      return { access_token: "A", refresh_token: "R", expires_in: 3600, id_token: idToken("sub-1") };
    };

    // Act: nine minutes later a new flow on the same store gets Google's redirect.
    t += 9 * 60_000;
    const later = new LoginFlow("me", store, kept, OAUTH, post, () => t);
    expect(later.matches(state)).toBe(true);
    await later.finish("the-code", state);

    // Assert: the token is saved under the store's new sign-in, and the same redirect cannot
    // be used twice.
    expect(kept.token).toMatchObject({ access_token: "A", refresh_token: "R", gen: accountOf(store).gen });
    expect(accountOf(store).sub).toBe("sub-1");
    expect(later.matches(state)).toBe(false);
    await expect(later.finish("the-code", state)).rejects.toThrow("expired or does not belong");
    // A login that waited too long is refused.
    const old = new URL(await later.start()).searchParams.get("state");
    t += 11 * 60_000;
    expect(later.matches(old)).toBe(false);
  });
});

function make(over: Partial<PersonContext> = {}) {
  const store = over.store ?? memoryStore();
  const tokens = memoryTokens();
  const person = createPersonApp({ id: "me", store, tokens, oauth: NO_CLIENT, basePath: "", ...over });
  const get = (path: string, headers: Record<string, string> = {}) => person.app.request(path, { headers });
  const send = (method: string, path: string, body?: unknown) =>
    person.app.request(path, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { store, tokens, person, get, send };
}

describe("a person's api", () => {
  it("serves every view on an empty store", async () => {
    const { get } = make();
    for (const v of [
      "today",
      "home",
      "week",
      "sleep",
      "heart",
      "training",
      "body",
      "move",
      "patterns",
      "record",
      "methods",
      "profile",
    ]) {
      const res = await get(`/api/${v}`);
      expect(res.status, v).toBe(200);
    }
    expect((await get("/api/today?date=2026-11-01")).status).toBe(200);
    expect((await get("/api/today?date=yesterday")).status).toBe(400);
    const ok = await get("/api/status");
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    const status = (await ok.json()) as { person: string; login: { connected: boolean } };
    expect(status).toMatchObject({ person: "me", login: { connected: false, sameAccountAs: null } });
  });

  it("says who shares the Google account when the portal tells it", async () => {
    const { get } = make();
    const res = await get("/api/status", { "x-dincharya-same-account": encodeURIComponent("Maya S.") });
    expect(((await res.json()) as { login: { sameAccountAs: string } }).login.sameAccountAs).toBe("Maya S.");
  });

  it("saves only known profile fields, with the sign-in address in lower case", async () => {
    const { send, store, person } = make();
    const res = await send("PUT", "/api/profile", { sleepNeedH: 7.5, evil: "x", email: "  Me@Example.COM " });
    expect((await res.json()) as object).toMatchObject({ sleepNeedH: 7.5, email: "me@example.com" });
    expect(store.get("profile")).toEqual({ sleepNeedH: 7.5, email: "me@example.com" });
    expect(person.summary()).toEqual({
      name: "Me",
      factsKnown: false,
      connected: false,
      sub: null,
      account: null,
      loginEndsAt: null,
      syncedAt: null,
      email: "me@example.com",
    });
    await send("PUT", "/api/profile", { email: "" });
    expect(person.summary().email).toBe("");
  });

  it("refuses a goal, a pace and an age that it must not steer by, from the form and from a file", async () => {
    const { send } = make();
    const file = (profile: object) => ({
      format: "dincharya-export",
      version: 1,
      person: "me",
      profile,
    });
    const unsafe: Array<[object, string]> = [
      [{ heightCm: 180, goal: { weightLowKg: 55, weightHighKg: 65, label: "" } }, "A goal under 60 kg"],
      [{ lossRatePct: { min: 0.5, max: 1.5 } }, "too fast"],
      [{ birthDate: `${new Date().getUTCFullYear() - 17}-01-01` }, "for adults"],
    ];
    for (const [profile, why] of unsafe)
      for (const res of [
        await send("PUT", "/api/profile", profile),
        await send("POST", "/api/import?into=me", file(profile)),
      ]) {
        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: string }).error).toContain(why);
      }
    const ok = { heightCm: 180, goal: { weightLowKg: 60, weightHighKg: 65, label: "" } };
    expect((await send("PUT", "/api/profile", ok)).status).toBe(200);
  });

  it("lays the seed under what was saved in the portal", async () => {
    const { get, send } = make({ seed: () => ({ name: "Alex", stepGoal: 9000 }) });
    await send("PUT", "/api/profile", { stepGoal: 10_000 });
    expect((await (await get("/api/profile")).json()) as object).toMatchObject({
      name: "Alex",
      stepGoal: 10_000,
    });
  });

  it("imports scans, adds and removes a measurement, and rejects bad input", async () => {
    const { get, send, store } = make();
    const tsv =
      "Date\tMeasurement device.\tWeight(kg)\tBody Fat Mass(kg)\tPercent Body Fat(%)\n20261121081500\t380\t81.6\t18.3\t22.4\n";
    expect(await (await send("POST", "/api/records/inbody", { text: tsv })).json()).toEqual({ imported: 1 });
    expect((await send("POST", "/api/records/inbody", { text: "not an export, just text" })).status).toBe(
      400,
    );
    const m = await send("POST", "/api/records/measurement", {
      date: "2026-11-27",
      site: "stomach",
      cm: 92.5,
    });
    expect(((await m.json()) as { id: string }).id).toBe("m-2026-11-27-stomach");
    expect(
      (await send("POST", "/api/records/measurement", { date: "2026-11-27", site: "elbow", cm: 30 })).status,
    ).toBe(400);
    expect(
      (await send("POST", "/api/records/measurement", { date: "2026-11-27", site: "waist", cm: 3 })).status,
    ).toBe(400);
    type Body = {
      waist: { cm: number; band: string } | null;
      waistOther: Array<{ site: string; cm: number }>;
      scans: unknown[];
    };
    const body = (await (await get("/api/body")).json()) as Body;
    // A tape at the navel is kept as a reading, but gets no reference band.
    expect(body.waist).toBeNull();
    expect(body.waistOther).toEqual([expect.objectContaining({ site: "stomach", cm: 92.5 })]);
    expect(body.scans).toHaveLength(1);
    const mid = await send("POST", "/api/records/measurement", {
      date: "2026-11-27",
      site: "waist-mid",
      cm: 88,
    });
    expect(mid.status).toBe(200);
    expect(((await (await get("/api/body")).json()) as Body).waist).toMatchObject({
      cm: 88,
      band: "increased",
    });
    await send("DELETE", "/api/records/m-2026-11-27-waist-mid");
    expect(await (await send("DELETE", "/api/records/m-2026-11-27-stomach")).json()).toEqual({
      deleted: true,
    });
    expect(store.records("measurement")).toEqual([]);
  });

  it("keeps a blood test typed in, adds later results of the same day, and replaces a repeated one", async () => {
    // Arrange
    const { get, send, store } = make();
    const result = (test: string, value: number, low: number | null = 10, high: number | null = 20) => ({
      test,
      value,
      unit: "g/L",
      low,
      high,
    });
    const add = (body: object) =>
      send("POST", "/api/records/lab", { date: "2026-11-20", source: "", ...body });

    // Act
    const first = await add({ source: " My lab ", results: [result("Ferritin", 5), result("Iron", 12)] });
    const second = await add({ results: [result("ferritin", 15), result("Zinc", 3, null, null)] });

    // Assert
    expect(await first.json()).toEqual({ id: "lab-2026-11-20-typed", results: 2 });
    expect(await second.json()).toEqual({ id: "lab-2026-11-20-typed", results: 3 });
    const view = (await (await get("/api/record")).json()) as { labs: Array<Record<string, unknown>> };
    expect(view.labs).toEqual([
      expect.objectContaining({ date: "2026-11-20", source: "My lab", total: 3, outside: 0 }),
    ]);
    expect(store.records<{ results: Array<{ test: string }> }>("lab")[0]?.results.map((r) => r.test)).toEqual(
      ["Iron", "ferritin", "Zinc"],
    );
    // It goes with the person's own file, as every record does, and it can be taken away.
    expect((await add({ results: [] })).status).toBe(400);
    expect((await add({ results: [result("Iron", 12, 20, 10)] })).status).toBe(400);
    await send("DELETE", "/api/records/lab-2026-11-20-typed");
    expect(store.records("lab")).toEqual([]);
  });

  it("names a blood test without a source as typed in", async () => {
    const { send, store } = make();
    await send("POST", "/api/records/lab", {
      date: "2026-11-20",
      source: "",
      results: [{ test: "Iron", value: 12, unit: "", low: null, high: null }],
    });
    expect(store.records<{ source: string }>("lab")[0]?.source).toBe("entered by hand");
  });

  it("says today by the tracker's clock on a trip, and by the profile's zone without readings", async () => {
    // Arrange: 20:00 in London is half past one the next day in India.
    const now = Date.parse("2026-11-27T20:00:00Z");
    const store = memoryStore();
    const { get, send } = make({ store, clock: () => now });
    type Status = { profile: { today: string; offset: number } };
    const status = async () => ((await (await get("/api/status")).json()) as Status).profile;
    expect(await status()).toMatchObject({ today: "2026-11-27", offset: 0 });

    // Act: the last readings come from a tracker on India's clock.
    store.putMinutes(now / 1000 - 7200, now / 1000, [{ t: now / 1000 - 3600, off: 19_800, bpm: 60, n: 1 }]);
    await send("PUT", "/api/profile", { timeZone: "Europe/Paris" });

    // Assert
    expect(await status()).toMatchObject({ today: "2026-11-28", offset: 19_800 });
  });

  it("exports what the person typed in, and another portal takes it, twice with the same result", async () => {
    // Arrange: a person with a profile, a scan and a measurement, and some synced data.
    const a = make({ id: "maya", clock: () => NOW * 1000 });
    await a.send("PUT", "/api/profile", {
      name: "Maya",
      sex: "female",
      stepGoal: 7000,
      email: "s@example.com",
    });
    await a.send("POST", "/api/records/measurement", { date: "2026-11-27", site: "waist-mid", cm: 70 });
    a.store.putRecord("lab-1", "lab", "2026-09-10", {
      id: "lab-1",
      date: "2026-09-10",
      source: "GP",
      results: [],
      comments: {},
      notTested: [],
      questions: [],
    });
    a.store.putSamples("weight", [{ t: NOW, off: 0, v: 60, src: "FITBIT" }]);

    // Act
    const res = await a.get("/api/export");
    const file = (await res.json()) as PersonExport;

    // Assert: the profile and the records, not the synced data.
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="dincharya-maya.json"');
    expect(file).toMatchObject({
      format: "dincharya-export",
      version: 1,
      person: "maya",
      exportedAt: "2026-11-27T12:00:00.000Z",
      profile: { name: "Maya", sex: "female", stepGoal: 7000, email: "s@example.com" },
    });
    expect(file.records.map((r) => [r.kind, r.id])).toEqual([
      ["lab", "lab-1"],
      ["measurement", "m-2026-11-27-waist-mid"],
    ]);
    expect(JSON.stringify(file)).not.toContain("FITBIT");

    // Act: the same person, new and empty in another portal, takes the file, twice.
    const b = make({ id: "maya" });
    const first = await b.send("POST", "/api/import", file);
    const second = await b.send("POST", "/api/import", file);

    // Assert
    expect(await first.json()).toMatchObject({ records: 2 });
    expect(second.status).toBe(200);
    expect(b.store.allRecords()).toEqual(a.store.allRecords());
    expect((await (await b.get("/api/profile")).json()) as object).toEqual(
      (await (await a.get("/api/profile")).json()) as object,
    );
    expect(
      ((await (await b.get("/api/record")).json()) as { measurements: unknown[] }).measurements,
    ).toHaveLength(1);
  });

  it("refuses an import that is not an export file, and takes nothing from it", async () => {
    const { send, store } = make();
    const good = { format: "dincharya-export", version: 1, person: "me" };
    for (const bad of [
      { format: "something else", version: 1 },
      { ...good, version: 2 },
      { ...good, records: [{ id: "x", kind: "note", date: "2026-11-27", json: {} }] },
      { ...good, records: [{ id: "x", kind: "lab", date: "27/11/2026", json: {} }] },
      {
        ...good,
        records: [
          { id: "ok", kind: "lab", date: "2026-11-27", json: {} },
          { id: "", kind: "lab", date: "2026-11-27", json: {} },
        ],
      },
    ])
      expect((await send("POST", "/api/import", bad)).status).toBe(400);
    expect(store.allRecords()).toEqual([]);
    // Unknown profile fields are dropped, known ones kept.
    await send("POST", "/api/import", { ...good, profile: { stepGoal: 6000, admin: true } });
    expect(store.get("profile")).toEqual({ stepGoal: 6000 });
  });

  const LAB = {
    id: "lab-1",
    date: "2026-09-10",
    source: "GP",
    results: [{ test: "Ferritin", value: 20, unit: "ug/L", low: 30, high: 400, panel: "Blood" }],
    comments: { Blood: "GP: normal." },
    notTested: [],
    questions: [],
  };
  const SCAN = {
    id: "inbody-20261118081500",
    date: "2026-11-18",
    device: "380",
    weightKg: 81.6,
    fatPct: 22.9,
    fatKg: 18.7,
    muscleKg: null,
    visceral: null,
    bmrKcal: null,
    ecwRatio: null,
    phaseAngle: null,
  };
  const TAPE = {
    id: "m-2026-11-27-waist-mid",
    date: "2026-11-27",
    site: "waist-mid",
    cm: 88,
    source: "entered by hand",
  };
  const fileOf = (person: string, records: object[], profile?: object) => ({
    format: "dincharya-export",
    version: 1,
    person,
    ...(profile ? { profile } : {}),
    records: records.map((json) => {
      const r = json as { id: string; date: string; site?: string; results?: unknown };
      return { id: r.id, kind: r.site ? "measurement" : r.results ? "lab" : "scan", date: r.date, json };
    }),
  });

  it("asks before it loads a file of somebody else who has the same id in another copy", async () => {
    // Arrange: both copies call their first person "me". This one has given their own facts.
    const { send, store, get } = make();
    const name = async () => ((await (await get("/api/profile")).json()) as { name: string }).name;
    await send("PUT", "/api/profile", { name: "Alex", birthDate: "1990-04-05", sex: "male", heightCm: 181 });
    const file = (who: string) => fileOf("me", [TAPE], { name: who });

    // Act and assert: another name is asked about, whatever its case; the own name is not.
    const other = await send("POST", "/api/import", file("Sam"));
    expect([other.status, await other.json()]).toMatchObject([400, { kind: "WrongPerson" }]);
    expect([store.allRecords().length, await name()]).toEqual([0, "Alex"]);
    expect((await send("POST", "/api/import", file(" alex "))).status).toBe(200);
    expect((await send("POST", "/api/import?into=me", file("Sam"))).status).toBe(200);
    expect(await name()).toBe("Sam");
    // A new copy has nothing that could be overwritten.
    const fresh = make();
    expect((await fresh.send("POST", "/api/import", file("Sam"))).status).toBe(200);
  });

  it("does not put one person's file into another person, unless the request names where it goes", async () => {
    // Arrange: a file of Maya, and the default person "me" as the destination.
    const { send, store, get } = make();
    const file = fileOf("maya", [TAPE], { name: "Maya", sex: "female" });

    // Act: with no word on where it goes, and with the wrong one.
    const plain = await send("POST", "/api/import", file);
    const wrong = await send("POST", "/api/import?into=maya", file);

    // Assert: refused with a reason, and nothing of it is stored.
    expect(plain.status).toBe(400);
    expect(await plain.json()).toMatchObject({ kind: "WrongPerson" });
    expect(wrong.status).toBe(400);
    expect(store.allRecords()).toEqual([]);
    expect(((await (await get("/api/profile")).json()) as { name: string }).name).toBe("Me");

    // Act: the request says that this person is meant.
    const meant = await send("POST", "/api/import?into=me", file);

    // Assert
    expect(meant.status).toBe(200);
    expect(store.allRecords()).toHaveLength(1);
    // A file that names no person is not taken either.
    const { person: _none, ...nameless } = fileOf("me", [TAPE]);
    expect((await send("POST", "/api/import", nameless)).status).toBe(400);
  });

  it("checks every record and the profile before it stores anything: one bad part refuses the whole file", async () => {
    // Arrange
    const { send, store, get } = make();
    const bad: Array<[string, object]> = [
      ["an empty lab report", fileOf("me", [TAPE, { id: "lab-2", date: "2026-10-01", results: undefined }])],
      ["a lab result without a test name", fileOf("me", [TAPE, { ...LAB, results: [{ value: 1 }] }])],
      ["a scan without a weight", fileOf("me", [TAPE, { ...SCAN, weightKg: undefined }])],
      [
        "a lab result whose normal range runs backwards",
        fileOf("me", [TAPE, { ...LAB, results: [{ ...LAB.results[0], low: 10, high: 1 }] }]),
      ],
      ["a tape at an unknown place", fileOf("me", [TAPE, { ...TAPE, id: "m2", site: "elbow" }])],
      ["a tape that is too short", fileOf("me", [TAPE, { ...TAPE, id: "m3", cm: 3 }])],
      [
        "a record under another id than its own",
        {
          ...fileOf("me", [TAPE]),
          records: [{ id: "other", kind: "measurement", date: TAPE.date, json: TAPE }],
        },
      ],
      [
        "a record under another date than its own",
        {
          ...fileOf("me", [TAPE]),
          records: [{ id: TAPE.id, kind: "measurement", date: "2026-01-01", json: TAPE }],
        },
      ],
      [
        "a record under another kind",
        { ...fileOf("me", [TAPE]), records: [{ id: TAPE.id, kind: "lab", date: TAPE.date, json: TAPE }] },
      ],
      ["a height that is not a number", fileOf("me", [TAPE], { heightCm: "tall" })],
      ["a sex the calculations do not know", fileOf("me", [TAPE], { sex: "other" })],
      ["a weekly plan with an unknown session", fileOf("me", [TAPE], { weekly: { 0: "swim" } })],
      ["a time zone that does not exist", fileOf("me", [TAPE], { timeZone: "Mars/Olympus" })],
    ];

    // Act and assert: each is refused as a whole.
    for (const [what, file] of bad) {
      const res = await send("POST", "/api/import", file);
      expect(res.status, what).toBe(400);
      expect(store.allRecords(), what).toEqual([]);
      expect(store.get("profile"), what).toBeNull();
    }
    // A file with one of each kind, as the portal itself makes them, is taken whole.
    const good = await send(
      "POST",
      "/api/import",
      fileOf("me", [LAB, SCAN, TAPE], { name: "Alex", stepGoal: 9000 }),
    );
    expect(await good.json()).toEqual({ profileFields: 2, records: 3 });
    // And the pages that read the records still work.
    expect((await get("/api/record")).status).toBe(200);
    expect((await get("/api/body")).status).toBe(200);
  });

  it("refuses a profile value the calculations cannot use, and keeps what was saved", async () => {
    const { send, store } = make();
    await send("PUT", "/api/profile", { stepGoal: 9000 });
    for (const bad of [
      { heightCm: "tall" },
      { sex: "other" },
      { bedtime: "late" },
      { lossRatePct: { min: null, max: 1 } },
      { workdays: [9] },
      { goal: { weightLowKg: 64 } },
      { email: 42 },
    ])
      expect((await send("PUT", "/api/profile", bad)).status, JSON.stringify(bad)).toBe(400);
    expect(store.get("profile")).toEqual({ stepGoal: 9000 });
    // A whole profile as the Settings page sends it is taken.
    const whole = (await (await send("PUT", "/api/profile", { goal: null })).json()) as object;
    expect(
      (
        await send("PUT", "/api/profile", {
          ...whole,
          phases: [{ start: "2026-11-16", end: "2026-12-20", kind: "cut", label: "First block" }],
          weekly: { 0: "rest", 1: "gym", 2: "optional-run", 3: "gym", 4: "run", 5: "rest", 6: "rest" },
          hrMaxOverride: 190,
          plannedIntakeKcal: null,
        })
      ).status,
    ).toBe(200);
  });

  it("takes only dates that are in the calendar, and ranges that run from low to high", async () => {
    const { send, get, store } = make();
    // A day that does not exist, wherever a date is taken.
    for (const bad of [
      { birthDate: "2026-13-40" },
      { birthDate: "1995-02-29" },
      { phases: [{ start: "2026-02-30", end: "2026-03-10", kind: "cut", label: "x" }] },
      // A range that runs backwards.
      { phases: [{ start: "2026-03-10", end: "2026-03-01", kind: "cut", label: "x" }] },
      { lossRatePct: { min: 1, max: 0.5 } },
      { goal: { weightLowKg: 70, weightHighKg: 60, label: "" } },
    ])
      expect((await send("PUT", "/api/profile", bad)).status, JSON.stringify(bad)).toBe(400);
    expect(store.get("profile")).toBeNull();
    expect(
      (await send("POST", "/api/records/measurement", { date: "2026-02-30", site: "waist-mid", cm: 88 }))
        .status,
    ).toBe(400);
    expect(
      (await send("POST", "/api/import", fileOf("me", [{ ...TAPE, id: "m9", date: "2026-13-40" }]))).status,
    ).toBe(400);
    expect(store.allRecords()).toEqual([]);
    // A body-scan file with a day that does not exist: the whole file is refused.
    const scans =
      "Date\tMeasurement device.\tWeight(kg)\n20261121081500\t380\t81.6\n20261340120000\t380\t80.9\n";
    expect((await send("POST", "/api/records/inbody", { text: scans })).status).toBe(400);
    expect(store.allRecords()).toEqual([]);
    expect((await get("/api/today?date=2026-13-40")).status).toBe(400);
    expect((await get("/api/week?date=2026-02-30")).status).toBe(400);
    // Real dates and ordered ranges are taken, a leap day among them.
    expect(
      (
        await send("PUT", "/api/profile", {
          birthDate: "1996-02-29",
          lossRatePct: { min: 0.5, max: 0.5 },
          goal: { weightLowKg: 71, weightHighKg: 72, label: "" },
          phases: [{ start: "2026-03-01", end: "2026-03-01", kind: "cut", label: "x" }],
        })
      ).status,
    ).toBe(200);
    expect((await get("/api/today?date=2024-02-29")).status).toBe(200);
  });

  it("builds a new analysis with at most one other in memory, so that never more than two are alive", async () => {
    // Arrange: two analyses are kept; the store tells how many are held while a third is built.
    const { get, person, store } = make();
    await get("/api/today?date=2026-11-01");
    await get("/api/today?date=2026-11-02");
    expect(person.cached()).toBe(2);
    const points = store.points.bind(store);
    const held: number[] = [];
    store.points = ((...args: Parameters<typeof points>) => {
      held.push(person.cached());
      return points(...args);
    }) as typeof store.points;

    // Act
    await get("/api/today?date=2026-11-03");

    // Assert: one was let go before the data of the third was loaded.
    expect(held.length).toBeGreaterThan(0);
    expect(Math.max(...held)).toBe(1);
    expect(person.cached()).toBe(2);
  });

  it("keeps at most two analyses in memory, the two used last", async () => {
    const { get, person } = make();
    for (const d of ["2026-11-01", "2026-11-02", "2026-11-03"]) await get(`/api/today?date=${d}`);
    expect(person.cached()).toBe(2);
    const second = person.analysisFor("2026-11-02");
    const third = person.analysisFor("2026-11-03");
    // Using the older one again keeps it; the next new date drops the other.
    expect(person.analysisFor("2026-11-02")).toBe(second);
    person.analysisFor("2026-11-04");
    expect(person.analysisFor("2026-11-02")).toBe(second);
    expect(person.analysisFor("2026-11-03")).not.toBe(third);
    expect(person.cached()).toBe(2);
  });

  it("asks the host for a sync, and runs the round itself when the host gives no way", async () => {
    // Arrange: a host with its own way to sync, and one without.
    let asked = 0;
    const hosted = make({ requestSync: () => void asked++ });
    const api = new FakeApi();
    const plain = make({ api, clock: () => NOW * 1000, tokens: memoryTokens(TOKEN) });

    // Act
    expect(await (await hosted.send("POST", "/api/sync")).json()).toEqual({ started: true });
    await plain.send("POST", "/api/sync");
    await vi.waitFor(() => expect(plain.store.get("lastSync")).not.toBeNull());

    // Assert
    expect(asked).toBe(1);
    expect(api.requests).toBeGreaterThan(0);
    expect(plain.store.syncState("steps")?.synced_to).toBe(NOW);
    const status = (await (await plain.get("/api/status")).json()) as { sync: { running: boolean } };
    expect(status.sync.running).toBe(false);
  });

  it("answers 401 with a kind when a login is needed", async () => {
    const { get, send } = make();
    const res = await send("POST", "/api/login");
    expect(res.status).toBe(401);
    expect(((await res.json()) as { kind: string }).kind).toBe("LoginRequired");
    expect((await get("/oauth/callback?code=x&state=y")).status).toBe(400);
  });

  it("signs in, sends the browser back under the base path, and asks for a sync", async () => {
    // Arrange: a portal served under /health with a working OAuth client.
    let asked = 0;
    const { get, send, store, tokens } = make({
      id: "maya",
      oauth: OAUTH,
      basePath: "/health",
      requestSync: () => void asked++,
      post: async () => ({
        access_token: "A",
        refresh_token: "R",
        expires_in: 3600,
        id_token: idToken("sub-7"),
      }),
    });
    const { url } = (await (await send("POST", "/api/login")).json()) as { url: string };
    const state = new URL(url).searchParams.get("state") ?? "";

    // Act
    const denied = await get(`/oauth/callback?error=access_denied&state=${state}`);
    const back = await get(`/oauth/callback?code=c&state=${state}`, taken());

    // Assert
    expect(denied.headers.get("location")).toBe("/health/settings?person=maya&login=access_denied");
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe("/health/settings?person=maya&login=ok");
    expect(tokens.token?.refresh_token).toBe("R");
    // The sign-in has a name of its own, which the store and the credentials share, and the
    // store knows the Google account. The sign-in under way is over.
    expect(tokens.token?.gen).toMatch(/^[A-Za-z0-9_-]{12,}$/);
    expect(accountOf(store)).toEqual({ sub: "sub-7", gen: tokens.token?.gen, recordId: null });
    expect(store.get("pendingLogin")).toBeNull();
    expect(asked).toBe(1);
  });
});
