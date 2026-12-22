import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as grown from "./grown.ts";

const tile = () => document.createElement("a");
const nameOf = (el: HTMLElement) => el.style.viewTransitionName;
/** Lets a tile that was opened in one test land, so that the next test starts with none. */
const settle = () => {
  for (const key of ["sleep", "steps"]) grown.landing(key)(tile());
  vi.runAllTimers();
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  settle();
  vi.useRealTimers();
});

describe("a tile that grows into the card of its page", () => {
  it("takes the name that it shares with that card when it is tapped", () => {
    const sleep = tile();

    grown.from("sleep", sleep);

    expect(nameOf(sleep)).toBe("hero");
  });

  it("has the name again when Today comes back, and gives it up once it has landed", () => {
    // Arrange: the tile was tapped. Today comes back with a new element for it.
    grown.from("sleep", tile());
    const back = tile();

    // Act
    grown.landing("sleep")(back);

    // Assert
    expect(nameOf(back)).toBe("hero");
    vi.advanceTimersByTime(699);
    expect(nameOf(back)).toBe("hero");
    vi.advanceTimersByTime(1);
    expect(nameOf(back)).toBe("");
  });

  it("lands once: Today drawn again later moves nothing", () => {
    grown.from("sleep", tile());
    grown.landing("sleep")(tile());
    const later = tile();

    grown.landing("sleep")(later);

    expect(nameOf(later)).toBe("");
  });

  it("gives the name to no other tile", () => {
    grown.from("sleep", tile());
    const steps = tile();

    grown.landing("steps")(steps);

    expect(nameOf(steps)).toBe("");
  });

  it("waits for the tile itself: a tile that leaves the page does not use up the way back", () => {
    grown.from("sleep", tile());
    const back = tile();

    grown.landing("sleep")(null);
    grown.landing("sleep")(back);

    expect(nameOf(back)).toBe("hero");
  });

  it("is the only one with the name, also after a tap that opened its page in another tab", () => {
    // Arrange: a tap with a key held leaves Today on screen, with the tapped tile on it.
    const sleep = tile();
    const steps = tile();
    grown.from("sleep", sleep);

    // Act
    grown.from("steps", steps);

    // Assert: two elements with one name would stop the browser's move.
    expect([nameOf(sleep), nameOf(steps)]).toEqual(["", "hero"]);
  });
});
