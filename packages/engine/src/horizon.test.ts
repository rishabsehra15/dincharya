import { describe, expect, it } from "vitest";
import { analyse } from "./analysis.ts";
import { fixture } from "./fixture.ts";
import { dateEpoch } from "./time.ts";
import { moveView } from "./views/move.ts";
import { todayView } from "./views/today.ts";

const DATE = "2026-11-27";
const at = (h: number, m = 0) => dateEpoch(DATE) + h * 3600 + m * 60;

/** The last minute of the live day that has a reading, counted by hand from the day's minutes. */
function lastReading(a: ReturnType<typeof analyse>): number {
  const dm = a.minutes.get(DATE);
  let last = 0;
  if (dm)
    for (let i = 0; i < 1440; i++)
      if (!Number.isNaN(dm.hr[i] as number) || (dm.steps[i] as number) > 0 || dm.asleep[i]) last = i + 1;
  return last;
}

describe("the day runs to the last reading, not to the clock", () => {
  it("counts the live day up to the clock while readings are newer than it", () => {
    // Arrange: the clock stands at 08:00 and the day has readings after it.
    const ds = fixture({ date: DATE });
    ds.now = at(8);

    // Act
    const a = analyse(ds);

    // Assert
    expect(lastReading(a)).toBeGreaterThan(480);
    expect(a.liveMinute).toBe(480);
  });

  it("counts the live day up to its last reading when the clock has moved on", () => {
    // Arrange: the same day, read at 22:00 and at 23:50. The readings are the same.
    const early = analyse({ ...fixture({ date: DATE }), now: at(22) });
    const late = analyse({ ...fixture({ date: DATE }), now: at(23, 50) });
    const last = lastReading(late);

    // Assert: time after the last reading is not known yet, so it is not counted.
    expect(last).toBeLessThan(23 * 60 + 50);
    expect(late.liveMinute).toBe(last);
    expect(early.liveMinute).toBe(Math.min(last, 22 * 60));
    // What the day says of itself does not change while no new reading arrives.
    const b1 = todayView(early).day.budget;
    const b2 = todayView(late).day.budget;
    if (early.liveMinute === late.liveMinute) expect(b2).toEqual(b1);
  });

  it("does not call the time after the last reading not worn", () => {
    // Arrange: the readings of the day end before the clock.
    const a = analyse({ ...fixture({ date: DATE }), now: at(23, 50) });

    // Act
    const day = todayView(a).day;
    const b = day.budget;

    // Assert: the budget holds the minutes up to the last reading and no more.
    expect(day.upTo).toBe(a.liveMinute);
    expect(b).not.toBeNull();
    const sum = b ? b.asleep + b.workout + b.brisk + b.light + b.still + b.unknown : 0;
    expect(sum).toBe(a.liveMinute);
  });

  it("says up to which time the day is counted when the readings are behind the clock", () => {
    // Arrange: readings to their last minute, the clock 30 minutes or more after it.
    const late = analyse({ ...fixture({ date: DATE }), now: at(23, 50) });
    const last = late.liveMinute;
    const hh = String(Math.floor(last / 60)).padStart(2, "0");
    const mm = String(last % 60).padStart(2, "0");

    // Assert: the view names the time; a day that is up to date names none.
    expect(todayView(late).day.to).toBe(`${hh}:${mm}`);
    const fresh = fixture({ date: DATE });
    fresh.now = at(8);
    expect(todayView(analyse(fresh)).day.to).toBeNull();
    // A past day is whole and names no time.
    expect(todayView(analyse(fixture({ date: DATE })), undefined).isToday).toBe(true);
    const past = analyse({ ...fixture({ date: DATE }), date: "2026-11-26" });
    expect(todayView(past).day).toMatchObject({ upTo: 1440, to: null });
  });

  it("stops today's line on Move at the hour of the last reading", () => {
    // Arrange
    const a = analyse({ ...fixture({ date: DATE }), now: at(23, 50) });

    // Act
    const shape = moveView(a).shape;
    const drawn = shape.today.filter((v) => v !== null).length;

    // Assert
    expect(drawn).toBe(Math.floor(a.liveMinute / 60));
  });
});
