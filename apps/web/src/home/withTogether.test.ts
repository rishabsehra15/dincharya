import type { Home, TogetherView } from "@dincharya/engine";
import { describe, expect, it } from "vitest";
import { withTogether } from "./withTogether.ts";

const home = { date: "2026-11-30", together: null } as unknown as Home;
const together = {
  date: "2026-11-29",
  people: [
    { id: "me", name: "Alex", tone: "p1", today: { action: "Go.", score: 43, provisional: null } },
    {
      id: "maya",
      name: "Maya",
      tone: "p2",
      today: { action: "Rest.", score: 87, provisional: { nights: 9, needed: 5 } },
    },
    { id: "third", name: "Third", tone: "p3", today: { action: "Rest.", score: null, provisional: null } },
  ],
} as unknown as TogetherView;

describe("withTogether", () => {
  it("adds everyone's score, and whether it is provisional, when there are two people or more", () => {
    expect(withTogether(home, together).together).toEqual([
      {
        id: "me",
        name: "Alex",
        tone: "p1",
        action: "Go.",
        score: 43,
        provisional: false,
        date: "2026-11-29",
      },
      {
        id: "maya",
        name: "Maya",
        tone: "p2",
        action: "Rest.",
        score: 87,
        provisional: true,
        date: "2026-11-29",
      },
      {
        id: "third",
        name: "Third",
        tone: "p3",
        action: "Rest.",
        score: null,
        provisional: false,
        date: "2026-11-29",
      },
    ]);
  });

  it("leaves the Home as it is for one person, or before the others have loaded", () => {
    const one = { people: [together.people[0]] } as unknown as TogetherView;
    expect(withTogether(home, one)).toBe(home);
    expect(withTogether(home, undefined)).toBe(home);
  });
});
