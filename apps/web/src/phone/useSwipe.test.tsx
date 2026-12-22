import { fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Sheet } from "./Sheet.tsx";
import { rubber, useSwipe } from "./useSwipe.ts";

type Days = -1 | 1;
type Point = [x: number, y: number];

/** A page of one day under a finger. On the last day there is no day after it. */
function Page({
  turn,
  last = false,
  children,
}: {
  turn: (days: Days) => void;
  last?: boolean;
  children?: ReactNode;
}) {
  const swipe = useSwipe(turn, (days) => !(last && days === 1));
  return (
    <div data-testid="page" {...swipe}>
      <p>The day</p>
      {children}
    </div>
  );
}

/** A page that arrives at the last day with the first swipe. */
function Diary({ turn }: { turn: (days: Days) => void }) {
  const [last, setLast] = useState(false);
  return (
    <Page
      last={last}
      turn={(days) => {
        turn(days);
        setLast(true);
      }}
    />
  );
}

const page = () => screen.getByTestId("page");
const touches = (...points: Point[]) => points.map(([clientX, clientY]) => ({ clientX, clientY }));
const down = (el: Element, ...points: Point[]) => fireEvent.touchStart(el, { touches: touches(...points) });
const move = (el: Element, at: Point) => fireEvent.touchMove(el, { touches: touches(at) });
const up = (el: Element, at: Point) => fireEvent.touchEnd(el, { changedTouches: touches(at) });
/** How far the page stands from its place, in px; 0 when it is in it. */
const shift = () => Number.parseFloat(page().style.translate || "0");

/** The page of a day with a finger on its middle, and what turns it. */
function touched(last = false) {
  const turn = vi.fn<(days: Days) => void>();
  render(<Page turn={turn} last={last} />);
  down(screen.getByText("The day"), [200, 300]);
  return turn;
}

describe("a band that is pulled", () => {
  it("gives way less and less, and never as far as its room", () => {
    const steps = [0, 50, 100, 200, 400, 4000].map((dx) => rubber(dx, 90));

    expect(steps[0]).toBe(0);
    steps.slice(1).forEach((at, i) => {
      expect(at).toBeGreaterThan(steps[i] as number);
      expect(at).toBeLessThan(90);
    });
    // The second 50 px of the finger move it less than the first 50 px.
    expect((steps[2] as number) - (steps[1] as number)).toBeLessThan(steps[1] as number);
  });

  it("gives way the same to both sides", () => {
    expect(rubber(-120, 90)).toBeCloseTo(-rubber(120, 90));
  });
});

describe("a page under a finger", () => {
  it("follows the finger by half of its way, to both sides", () => {
    touched();

    move(page(), [260, 302]);
    expect(shift()).toBe(30);
    // While the finger is down the page is where the finger puts it, with no run of its own.
    expect(page().style.transition).toBe("none");
    move(page(), [120, 302]);
    expect(shift()).toBe(-40);
  });

  it("turns to the day before on a swipe to the right, and goes back to its place", () => {
    const turn = touched();

    move(page(), [300, 305]);
    expect(turn).not.toHaveBeenCalled();
    up(page(), [300, 305]);

    expect(turn.mock.calls).toEqual([[-1]]);
    expect(shift()).toBe(0);
    expect(page().style.transition).toContain("translate");
  });

  it("turns to the day after on a swipe to the left", () => {
    const turn = touched();

    move(page(), [100, 305]);
    up(page(), [100, 305]);

    expect(turn.mock.calls).toEqual([[1]]);
  });

  it("pulls back like a band on the last day, and turns to no day after it", () => {
    const turn = touched(true);

    move(page(), [80, 300]);
    expect(shift()).toBeCloseTo(rubber(-120, 90), 1);
    expect(Math.abs(shift())).toBeLessThan(60);
    up(page(), [80, 300]);

    expect(turn).not.toHaveBeenCalled();
    expect(shift()).toBe(0);
  });

  it("still turns to the day before on the last day", () => {
    const turn = touched(true);

    move(page(), [300, 300]);
    expect(shift()).toBe(50);
    up(page(), [300, 300]);

    expect(turn.mock.calls).toEqual([[-1]]);
  });

  it("goes back to its place after a move that is too short to be a swipe", () => {
    const turn = touched();

    move(page(), [250, 300]);
    expect(shift()).toBe(25);
    up(page(), [250, 300]);

    expect(turn).not.toHaveBeenCalled();
    expect(shift()).toBe(0);
  });

  it("stands still while the finger scrolls up or down", () => {
    const turn = touched();

    move(page(), [208, 340]);
    // The first pixels were a scroll: what the finger does after them does not move the page.
    move(page(), [290, 345]);
    expect(shift()).toBe(0);
    up(page(), [260, 420]);

    expect(turn).not.toHaveBeenCalled();
  });

  it("goes back to its place when the browser takes the finger over", () => {
    const turn = touched();

    move(page(), [300, 300]);
    fireEvent.touchCancel(page());
    expect(shift()).toBe(0);
    up(page(), [300, 300]);

    expect(turn).not.toHaveBeenCalled();
  });

  it("goes back to its place when a second finger comes down, and turns no day", () => {
    const turn = touched();

    move(page(), [300, 300]);
    down(page(), [300, 300], [100, 400]);
    expect(shift()).toBe(0);
    move(page(), [340, 300]);
    up(page(), [340, 300]);

    expect(shift()).toBe(0);
    expect(turn).not.toHaveBeenCalled();
  });

  it("leaves the edges of the screen to the browser's own way back", () => {
    const turn = vi.fn();
    render(<Page turn={turn} />);

    for (const [from, to] of [
      [10, 200],
      [window.innerWidth - 10, 300],
    ] as const) {
      down(page(), [from, 300]);
      move(page(), [to, 300]);
      expect(shift()).toBe(0);
      up(page(), [to, 300]);
    }

    expect(turn).not.toHaveBeenCalled();
  });

  it.each([
    ["the line of the day", <div key="a" role="slider" aria-valuenow={0} tabIndex={0} data-testid="own" />],
    ["the strip of days", <nav key="b" data-testid="own" />],
    ["a field", <input key="c" data-testid="own" />],
  ])("leaves a finger on %s to it", (_name, own) => {
    const turn = vi.fn();
    render(<Page turn={turn}>{own}</Page>);

    down(screen.getByTestId("own"), [200, 300]);
    move(page(), [320, 300]);
    expect(shift()).toBe(0);
    up(page(), [320, 300]);

    expect(turn).not.toHaveBeenCalled();
  });

  it("stands still while a finger moves in a sheet that lies over it", () => {
    // Arrange: the sheet is opened from the page, so what happens in it reaches the page too.
    const turn = vi.fn();
    render(
      <Page turn={turn}>
        <Sheet title="How the score is made" onClose={() => {}}>
          <p>Three signals.</p>
        </Sheet>
      </Page>,
    );
    const text = screen.getByText("Three signals.");

    // Act
    down(text, [200, 300]);
    move(text, [320, 300]);
    const moved = shift();
    up(text, [320, 300]);

    // Assert
    expect(moved).toBe(0);
    expect(turn).not.toHaveBeenCalled();
  });

  it("asks what the page can do at the time of the swipe, not when it was first drawn", () => {
    // Arrange
    const turn = vi.fn();
    render(<Diary turn={turn} />);
    const swipeLeft = () => {
      down(page(), [300, 300]);
      move(page(), [150, 300]);
      up(page(), [150, 300]);
    };

    // Act
    swipeLeft();
    swipeLeft();

    // Assert
    expect(turn).toHaveBeenCalledTimes(1);
  });
});
