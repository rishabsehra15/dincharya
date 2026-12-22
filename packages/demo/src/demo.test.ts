import { analyse, type Home, type TogetherView } from "@dincharya/engine";
import { VIEWS } from "@dincharya/portal";
import { describe, expect, it } from "vitest";
import { demoClock, demoData, demoPortal } from "./index.ts";

const app = demoPortal(["http://127.0.0.1:8485"]);
const ask = (path: string, init: RequestInit = {}) =>
  app.fetch(
    new Request(`http://127.0.0.1:8485${path}`, { headers: { "x-dincharya-request": "1" }, ...init }),
  );

const yesterday = new Date((demoClock(Date.now() / 1000) - 86_400) * 1000).toISOString().slice(0, 10);

describe("the demo", () => {
  it("answers every page for both invented people, and Together", async () => {
    for (const id of ["me", "maya"])
      for (const view of ["status", "methods", "profile", ...Object.keys(VIEWS)]) {
        const res = await ask(`/api/${view}`, { headers: { "x-dincharya-person": id } });
        expect([id, view, res.status]).toEqual([id, view, 200]);
      }
    const v = (await (await ask(`/api/together?date=${yesterday}`)).json()) as TogetherView;
    expect(v.people.map((p) => p.name)).toEqual(["Alex", "Maya"]);
    expect(v.people.every((p) => p.today.score !== null)).toBe(true);
  });

  it("saves nothing", async () => {
    for (const path of ["/api/login", "/api/sync", "/api/records/measurement", "/api/import"])
      expect((await ask(path, { method: "POST" })).status).toBe(403);
    expect((await ask("/api/people", { method: "POST", body: "{}" })).status).toBe(400);
  });

  it("answers 400 to a date that is no date, as the real portal does", async () => {
    for (const date of ["2026-02-30", "x"]) expect((await ask(`/api/home?date=${date}`)).status).toBe(400);
  });

  it("shows a day that is over as one, with the same numbers whenever it is opened", async () => {
    const home = async () => (await (await ask(`/api/home?date=${yesterday}`)).json()) as Home;
    const first = await home();
    expect(first.isToday).toBe(false);
    expect(await home()).toEqual(first);
  });

  it("always stands at an evening that has been, in summer and in winter", () => {
    for (const real of [
      "2026-12-22T03:00:00Z",
      "2026-12-22T19:39:00Z",
      "2026-12-22T19:41:00Z",
      "2026-07-01T18:41:00Z",
    ]) {
      const at = demoClock(Date.parse(real) / 1000);
      expect(at * 1000).toBeLessThanOrEqual(Date.parse(real));
      expect(new Date(at * 1000).toLocaleTimeString("en-GB", { timeZone: "Europe/London" })).toBe("19:40:00");
    }
  });

  it("invents believable people: no reading from the future, and values a body can have", () => {
    const now = Date.parse("2026-12-22T15:20:00Z") / 1000;
    for (const id of ["me", "maya"]) {
      const ds = demoData(id, now);
      // A quarter of a million minutes: too many to hand to a function one by one.
      expect(ds.hr.t.every((t) => t <= now)).toBe(true);
      expect(ds.hr.bpm.every((v) => v > 40 && v < 185)).toBe(true);
      const a = analyse(ds);
      const nights = [...a.nights.values()].map((n) => n.asleepMin);
      expect(Math.min(...nights)).toBeGreaterThan(4 * 60);
      expect(Math.max(...nights)).toBeLessThan(10.5 * 60);
      const steps = [...ds.stepsDaily.values()].slice(0, -1);
      expect(steps.reduce((x, y) => x + y, 0) / steps.length).toBeGreaterThan(5000);
      // The same person on the same morning, an hour later: the past did not change.
      const later = demoData(id, now + 3600);
      expect(later.sleeps).toEqual(ds.sleeps);
    }
  });
});
