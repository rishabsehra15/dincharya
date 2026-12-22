import { describe, expect, it } from "vitest";
import { analyse } from "./analysis.ts";
import { trackerClock } from "./clock.ts";
import { fixture } from "./fixture.ts";
import { localDate } from "./time.ts";
import { hrMinutes } from "./types.ts";

const H = 3600;
const DAY = 86_400;
const at = (iso: string) => Date.parse(iso) / 1000;
/** A reading every hour from one moment to another, on one clock. */
const readings = (from: string, to: string, off: number) => {
  const out: Array<{ t: number; off: number; bpm: number; n: number }> = [];
  for (let t = at(from); t <= at(to); t += H) out.push({ t, off, bpm: 60, n: 1 });
  return out;
};
const clock = (...rows: Array<ReturnType<typeof readings>>) =>
  trackerClock(hrMinutes(rows.flat()), "Europe/London");

describe("trackerClock", () => {
  it("is the clock of the readings, on a trip as well as at home", () => {
    const off = clock(
      readings("2026-12-10T00:00:00Z", "2026-12-18T06:00:00Z", 0),
      readings("2026-12-18T07:00:00Z", "2026-12-22T06:00:00Z", 5.5 * H),
    );
    expect(off(at("2026-12-15T12:00:00Z"))).toBe(0);
    expect(off(at("2026-12-20T12:00:00Z"))).toBe(5.5 * H);
  });

  it("holds the last clock for the hours after the last reading, and for no more than a week", () => {
    const off = clock(
      readings("2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z", 0),
      readings("2026-12-12T00:00:00Z", "2026-12-13T00:00:00Z", 5.5 * H),
    );
    const last = at("2026-12-13T00:00:00Z");
    expect(off(last + 6 * H)).toBe(5.5 * H);
    expect(off(last + 8 * DAY)).toBe(0);
  });

  it("takes the nearer of two clocks for the hours of the flight between them", () => {
    const off = clock(
      readings("2026-12-10T00:00:00Z", "2026-12-18T00:00:00Z", 0),
      readings("2026-12-18T10:00:00Z", "2026-12-19T00:00:00Z", 5.5 * H),
    );
    expect(off(at("2026-12-18T03:00:00Z"))).toBe(0);
    expect(off(at("2026-12-18T08:00:00Z"))).toBe(5.5 * H);
  });

  it("follows the zone's own summer time at home, also after the last reading", () => {
    const off = clock(readings("2026-10-20T00:00:00Z", "2026-10-24T12:00:00Z", H));
    expect(off(at("2026-10-24T20:00:00Z"))).toBe(H);
    expect(off(at("2026-10-25T12:00:00Z"))).toBe(0);
  });

  it("is the zone's clock without a reading, and before the first one", () => {
    expect(clock()(at("2026-07-01T12:00:00Z"))).toBe(H);
    const off = clock(readings("2026-07-01T00:00:00Z", "2026-07-02T00:00:00Z", H));
    expect(off(at("2026-01-01T00:00:00Z"))).toBe(0);
    // A person who starts on a trip: the hours just before the first reading are of that trip.
    const away = clock(readings("2026-12-10T00:00:00Z", "2026-12-11T00:00:00Z", 5.5 * H));
    expect(away(at("2026-12-09T20:00:00Z"))).toBe(5.5 * H);
  });

  it("does not take a source that gives no offset for a person who lives on UTC", () => {
    const rows = readings("2026-12-10T00:00:00Z", "2026-12-12T00:00:00Z", 0);
    expect(trackerClock(hrMinutes(rows), "America/New_York")(at("2026-12-11T00:00:00Z"))).toBe(-5 * H);
    expect(trackerClock(hrMinutes(rows), "Europe/London")(at("2026-12-11T00:00:00Z"))).toBe(0);
  });
});

describe("a day on a trip", () => {
  it("runs from midnight to midnight where the person was", () => {
    // Arrange: the same days, lived five and a half hours further east by every record.
    const home = fixture({});
    const ds = fixture({});
    const E = 5.5 * H;
    const t = Float64Array.from(ds.hr.t, (x) => x - E);
    ds.hr = { ...ds.hr, t, off: Int32Array.from(ds.hr.off, () => E) };
    ds.steps = ds.steps.map((s) => ({ ...s, start: s.start - E, end: s.end - E, off: E }));
    ds.sleeps = ds.sleeps.map((s) => ({ ...s, start: s.start - E, end: s.end - E, startOff: E, endOff: E }));
    ds.now -= E;

    // Act
    const a = analyse(ds);
    const b = analyse(home);

    // Assert: every day has the minutes it had at home.
    expect(localDate(ds.now, E)).toBe(ds.date);
    expect(a.today).toBe(b.today);
    const day = [...b.minutes.keys()].at(-3) as string;
    expect(Array.from(a.minutes.get(day)?.asleep ?? [])).toEqual(
      Array.from(b.minutes.get(day)?.asleep ?? []),
    );
    expect(Array.from(a.minutes.get(day)?.steps ?? [])).toEqual(Array.from(b.minutes.get(day)?.steps ?? []));
  });
});
