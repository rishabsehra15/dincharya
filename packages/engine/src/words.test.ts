import { describe, expect, it } from "vitest";
import { weighInsText } from "./body.ts";
import { hm, hoursText, plural, waitText } from "./words.ts";

describe("the words every page shares", () => {
  it("states a wait as what there is against what is needed", () => {
    expect(waitText(5, 14, "nights")).toBe("5 of 14 nights so far");
    expect(waitText(1, 14, "nights")).toBe("1 of 14 nights so far");
    // Never more than is needed, and never a negative count.
    expect(waitText(20, 14, "nights")).toBe("14 of 14 nights so far");
    expect(waitText(-2, 7, "days")).toBe("0 of 7 days so far");
    // The weigh-in count is the same wording.
    expect(weighInsText(7)).toBe(waitText(7, 14, "weigh-ins"));
  });

  it("counts things in the singular and the plural", () => {
    expect(plural(1, "night")).toBe("1 night");
    expect(plural(2, "night")).toBe("2 nights");
    expect(plural(0, "night")).toBe("0 nights");
    expect(plural(1, "finished day", "finished days")).toBe("1 finished day");
    expect(plural(3, "person", "people")).toBe("3 people");
  });

  it("writes a length of time as hours and minutes, never as decimal hours", () => {
    expect(hm(402)).toBe("6 h 42");
    expect(hm(43)).toBe("43 min");
    expect(hm(60)).toBe("1 h 00");
    expect(hm(59.6)).toBe("1 h 00");
    expect(hm(0)).toBe("0 min");
    expect(hoursText(6.3)).toBe("6 h 18");
    expect(hoursText(20.8)).toBe("20 h 48");
    expect(hoursText(0.75)).toBe("45 min");
  });
});
