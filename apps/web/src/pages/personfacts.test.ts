import { describe, expect, it } from "vitest";
import { isAdult, readFacts } from "./PersonFacts.tsx";

describe("isAdult", () => {
  const now = new Date("2026-12-02T09:00:00Z");

  it("is true from the 18th birthday on, and not a day before", () => {
    expect(isAdult("2008-12-01", now)).toBe(true);
    expect(isAdult("2008-12-02", now)).toBe(true);
    expect(isAdult("2008-12-03", now)).toBe(false);
  });

  it("counts a birthday on 29 February from 1 March in a year without one", () => {
    expect(isAdult("2008-02-29", new Date("2026-02-28T12:00:00Z"))).toBe(false);
    expect(isAdult("2008-02-29", new Date("2026-03-01T00:00:00Z"))).toBe(true);
  });

  it("is false for a date that is not there or not whole", () => {
    expect(isAdult("", now)).toBe(false);
    expect(isAdult("1990", now)).toBe(false);
  });
});

describe("readFacts", () => {
  const form = (over: Record<string, string> = {}) => {
    const f = new FormData();
    const typed = { name: " Dev ", birthDate: "1995-02-03", sex: "male", heightCm: "178.5", ...over };
    for (const [k, v] of Object.entries(typed)) f.set(k, v);
    return f;
  };

  it("reads the four facts, the name without the spaces round it", () => {
    expect(readFacts(form())).toEqual({
      facts: { name: "Dev", birthDate: "1995-02-03", sex: "male", heightCm: 178.5 },
      bad: null,
    });
  });

  it.each([
    [{ name: "  " }, "Enter a name."],
    [{ birthDate: "" }, "Enter a date of birth."],
    [{ birthDate: "2020-01-01" }, "Dincharya is for adults: its ranges do not hold under 18."],
    [{ sex: "" }, "Choose a sex for the reference ranges."],
    [{ heightCm: "" }, "Height must be between 100 and 230 cm."],
    [{ heightCm: "99" }, "Height must be between 100 and 230 cm."],
    [{ heightCm: "231" }, "Height must be between 100 and 230 cm."],
  ])("says what is wrong with %o", (over, bad) => {
    expect(readFacts(form(over)).bad).toBe(bad);
  });

  it("names the first thing that is wrong, in the order of the fields", () => {
    expect(readFacts(form({ name: "", heightCm: "" })).bad).toBe("Enter a name.");
  });
});
