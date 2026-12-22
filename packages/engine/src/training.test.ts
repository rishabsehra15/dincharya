import { describe, expect, it } from "vitest";
import { type Session, weekPlan } from "./training.ts";
import { DEFAULT_PROFILE } from "./types.ts";

// The week of Monday 2 November 2026.
const profile = {
  ...DEFAULT_PROFILE,
  weekly: { 0: "rest", 1: "gym", 2: "optional-run", 3: "gym", 4: "rest", 5: "gym", 6: "run" } as const,
};
const session = (date: string, cls: Session["cls"], minutes = 30): Session => ({
  id: `${date}-${cls}-${minutes}`,
  date,
  startMin: 600,
  minutes,
  type: "X",
  label: "x",
  cls,
  distanceKm: null,
  meanHr: null,
  peakHr: null,
  load: null,
  zones: null,
  efficiency: null,
  source: "x",
  vigorousMin: null,
  trackerMeanHr: null,
  trackerVigorousMin: null,
});

describe("the status of a planned day", () => {
  it("is done only when a session of the planned kind is among the day's sessions", () => {
    // Arrange: three walks on Tuesday's gym day, a run on the optional Wednesday, gym and a walk on Thursday.
    const all = [
      session("2026-11-02", "walk"),
      session("2026-11-03", "walk", 20),
      session("2026-11-03", "walk", 30),
      session("2026-11-03", "walk", 40),
      session("2026-11-04", "run"),
      session("2026-11-05", "walk"),
      session("2026-11-05", "strength"),
    ];

    // Act: the week as it stood on Saturday.
    const wp = weekPlan(profile, all, "2026-11-07");

    // Assert: a walk never stands in for the gym session; a passed gym day without one is missed.
    expect(wp.days.map((d) => d.status)).toEqual([
      "rest",
      "missed",
      "rest",
      "done",
      "rest",
      "due",
      "planned",
    ]);
    expect(wp.days[1]).toMatchObject({ planned: "gym", status: "missed", extra: [{ cls: "walk", n: 3 }] });
    expect(wp.days[3]).toMatchObject({ status: "done", extra: [{ cls: "walk", n: 1 }] });
    // A run on an optional day is not due: it is an extra session, neither done nor missed, and
    // it does not stand in for the run planned on Sunday.
    expect(wp.days[2]).toMatchObject({
      planned: "optional-run",
      status: "rest",
      extra: [{ cls: "run", n: 1 }],
    });
    expect(wp.done).toMatchObject({ gym: 1, run: 0 });
    expect(wp.missed).toEqual({ gym: 1, run: 0 });
  });

  it("counts a session of the planned kind that was done on another day of the week", () => {
    // Arrange: the gym session of Tuesday was done on Wednesday, a day with no gym in the plan.
    const moved = [session("2026-11-04", "strength")];

    // Act
    const wp = weekPlan(profile, moved, "2026-11-06");

    // Assert: Tuesday is done, and says on which day; the session still shows on its own day.
    expect(wp.days[1]).toMatchObject({ status: "done", word: "Done on Wed", doneOn: "2026-11-04" });
    expect(wp.days[2]).toMatchObject({ status: "rest", extra: [{ cls: "strength", n: 1 }] });
    // One session covers one planned day, the earliest that has none: Thursday stays missed.
    expect(wp.days[3]?.status).toBe("missed");
    expect(wp.done.gym).toBe(1);
    expect(wp.missed.gym).toBe(1);
  });

  it("uses a day's own session for that day before any other", () => {
    // Arrange: gym on Tuesday (planned) and a second gym session on Wednesday.
    const two = [session("2026-11-03", "strength"), session("2026-11-04", "strength")];

    // Act
    const wp = weekPlan(profile, two, "2026-11-04");

    // Assert: Tuesday is done on its own day; the spare session covers Thursday, which has not come yet.
    expect(wp.days[1]).toMatchObject({ status: "done", word: "Done" });
    expect(wp.days[1]?.doneOn).toBeUndefined();
    expect(wp.days[3]).toMatchObject({ status: "done", word: "Done on Wed" });
    expect(wp.days[5]?.status).toBe("planned");
    expect(wp.done.gym).toBe(2);
    expect(wp.missed.gym).toBe(0);
  });
});
