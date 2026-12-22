import { describe, expect, it } from "vitest";
import {
  addDays,
  count,
  dataAge,
  failedTypes,
  fixed,
  GOOGLE_NOT_CONNECTED,
  googleNotice,
  hm,
  isWeekend,
  kindName,
  noScore,
  pubmedUrl,
  relativeTime,
  shortDate,
  signed,
  syncFailed,
  weekdayLetter,
  whole,
} from "./format.ts";

const epoch = (iso: string) => Date.parse(iso) / 1000;
const HOUR = 3600;

describe("numbers in text", () => {
  it("never writes a zero with a minus sign", () => {
    expect(fixed(-0.04, 1)).toBe("0.0");
    expect(fixed(-0.004, 2)).toBe("0.00");
    expect(fixed(-0.4, 0)).toBe("0");
    expect(fixed(-0.06, 1)).toBe("-0.1");
    expect(fixed(1234.5, 1)).toBe("1,234.5");
  });

  it("gives a difference of zero no sign", () => {
    expect(signed(0.04, 1)).toBe("0.0");
    expect(signed(-0.04, 1)).toBe("0.0");
    expect(signed(0.06, 1)).toBe("+0.1");
    expect(signed(-0.06, 1)).toBe("-0.1");
  });

  it("counts one thing in the singular", () => {
    expect(count(1, "step")).toBe("1 step");
    expect(count(0, "step")).toBe("0 steps");
    expect(count(1234, "step")).toBe("1,234 steps");
    expect(count(1, "day")).toBe("1 day");
    expect(count(2, "person", "people")).toBe("2 people");
  });

  it("keeps a number with its unit on one line", () => {
    const shown = (text: string) => whole(text).replaceAll("\u00a0", "_");
    expect(shown("You slept 7 h 01 of the 8 h you need.")).toBe("You slept 7_h_01 of the 8_h you need.");
    expect(shown("4.5 bpm above, for 5 nights, 40 min")).toBe("4.5_bpm above, for 5 nights, 40_min");
  });
});

describe("days", () => {
  it("counts over the end of a month, a leap day and a change of the clock", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    // The clocks change in London on 25 October 2026.
    expect(addDays("2026-10-24", 1)).toBe("2026-10-25");
    expect(addDays("2026-10-25", 1)).toBe("2026-10-26");
  });

  it("names a day the same wherever the browser is", () => {
    expect(shortDate("2026-11-27")).toBe("Fri 27 Nov");
    expect(weekdayLetter("2026-11-27")).toBe("Fr");
    expect(["2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"].map(isWeekend)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it("carries minutes that round up to a full hour", () => {
    expect(hm(59.6)).toBe("1 h 00");
    expect(hm(0)).toBe("0 min");
    expect(hm(125)).toBe("2 h 05");
  });
});

describe("a moment on the person's own clock", () => {
  const now = Date.parse("2026-12-02T20:30:00Z");

  it("writes the time of a sync on the clock of the person, not of the browser", () => {
    const synced = epoch("2026-12-02T18:10:00Z");
    expect(relativeTime(synced, 0, now)).toBe("at 18:10");
    // Five and a half hours ahead of UTC.
    expect(relativeTime(synced, 5.5 * HOUR, now)).toBe("at 23:40");
    expect(relativeTime(synced, -5 * HOUR, now)).toBe("at 13:10");
  });

  it("writes the day of an older sync as it was for the person", () => {
    // 20:00 in London is already the next day in India.
    const synced = epoch("2026-11-29T20:00:00Z");
    expect(relativeTime(synced, 0, now)).toBe("29 Nov 20:00");
    expect(relativeTime(synced, 5.5 * HOUR, now)).toBe("30 Nov 01:30");
  });

  it("says how fresh the data is by the person's own day", () => {
    const synced = epoch("2026-12-01T23:30:00Z");
    expect(dataAge(synced, "2026-12-02", 5.5 * HOUR)).toBe("Data to 05:00");
    expect(dataAge(synced, "2026-12-02")).toBe("Data to Tue 1 Dec, 23:30");
    expect(dataAge(epoch("2025-12-31T23:30:00Z"), "2026-01-01")).toBe("Data to 31 Dec 2025");
    // The same moment is in the new year there.
    expect(dataAge(epoch("2025-12-31T23:30:00Z"), "2026-01-01", HOUR)).toBe("Data to 00:30");
    expect(dataAge(null, "2026-12-02")).toBeNull();
    expect(dataAge(undefined, "2026-12-02")).toBeNull();
  });
});

describe("the state of the Google login", () => {
  const now = epoch("2026-12-02T09:00:00Z");
  const notice = (left: number | null, connected = true) =>
    googleNotice({ connected, endsAt: left === null ? null : now + left }, now);

  it("says that Google is not connected before anything else", () => {
    expect(notice(100 * HOUR, false)).toBe(GOOGLE_NOT_CONNECTED);
  });

  it("announces the end of a login two days before it, and not earlier", () => {
    expect(notice(48 * HOUR + 1)).toBeNull();
    expect(notice(48 * HOUR)).toBe("Google login ends in 2 days");
    expect(notice(30 * HOUR)).toBe("Google login ends in 1 day");
    expect(notice(23.5 * HOUR)).toBe("Google login ends in 23 h");
    expect(notice(HOUR)).toBe("Google login ends in 1 h");
    expect(notice(HOUR - 1)).toBe("Google login ends within the hour");
  });

  it("gives no notice for a login without an end", () => {
    expect(notice(null)).toBeNull();
    expect(googleNotice({ connected: true, endsAt: undefined }, now)).toBeNull();
  });
});

describe("words for the data", () => {
  it("calls each kind of data by its plain name, and takes the dashes out of one it does not know", () => {
    expect(kindName("daily-vo2-max")).toBe("cardio fitness");
    expect(kindName("exercise")).toBe("workouts");
    expect(kindName("active-zone-minutes totals")).toBe("zone minutes");
    expect(kindName("sleep")).toBe("sleep");
    expect(kindName("blood-glucose")).toBe("blood glucose");
  });

  it("counts a type of data and its totals as one failure", () => {
    expect(failedTypes({ steps: "refused", "steps totals": "refused", sleep: "refused" })).toBe(2);
    expect(failedTypes(undefined)).toBe(0);
    expect(syncFailed(1)).toBe("Sync failed: 1 data type");
    expect(syncFailed(2)).toBe("Sync failed: 2 data types");
  });

  it("promises a score only for the day that is not over", () => {
    expect(noScore(true)).toBe("Not yet");
    expect(noScore(false)).toBe("No score");
  });

  it("makes a link only of a reference that is an address", () => {
    expect(pubmedUrl("PMID 123")).toBe("https://pubmed.ncbi.nlm.nih.gov/123/");
    expect(pubmedUrl("DOI 10.1/x")).toBe("https://doi.org/10.1/x");
    expect(pubmedUrl("javascript:alert(1)")).toBeNull();
    expect(pubmedUrl("http://example.com")).toBeNull();
  });
});
