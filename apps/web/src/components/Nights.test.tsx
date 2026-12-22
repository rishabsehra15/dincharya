import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays } from "../format.ts";
import { type NightBar, Nights } from "./Nights.tsx";

/** Minutes after 18:00, as the engine counts a night. */
const after18 = (time: string) => {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return (h * 60 + m - 18 * 60 + 1440) % 1440;
};
const slept = (from: string, to: string, more: Partial<NightBar> = {}): NightBar => ({
  start: after18(from),
  end: after18(to),
  ...more,
});
const dates = Array.from({ length: 4 }, (_, i) => addDays("2026-11-24", i));
type Night = Parameters<typeof Nights>[0]["nights"][number];
const night = (i: number, ...bars: Array<NightBar | null>): Night => ({ date: dates[i] as string, bars });

const four = [
  night(0, slept("23:10", "07:00")),
  night(1, slept("22:40", "06:20")),
  night(2, null),
  night(3, slept("23:40", "08:00")),
];
const window8 = { bed: after18("23:00"), wake: after18("07:00"), bedText: "23:00", wakeText: "07:00" };

/** Every element's observer, so that a test can say how wide the picture is. */
let observed: Array<{ el: Element; tell: (width: number) => void }> = [];
beforeEach(() => {
  observed = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe(el: Element) {
        observed.push({
          el,
          tell: (width) => this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as never),
        });
      }
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const chart = (nights: Night[], more: Partial<Parameters<typeof Nights>[0]> = {}) => (
  <Nights
    nights={nights}
    height={300}
    label="Your last nights"
    read={(i) => <span>night {i}</span>}
    {...more}
  />
);
const picture = () => screen.getByRole("img", { name: "Your last nights" });
/** The day that is read, or undefined while none is. */
const read = () => screen.queryByRole("status")?.textContent;
const num = (el: Element | undefined, name: string) => Number(el?.getAttribute(name));
/** The capsules of sleep: every other rectangle has a class of its own. */
const capsules = (container: HTMLElement) => [...container.querySelectorAll("svg g > g > rect[fill]")];

// Without a measured width the picture is 600 px wide: 40 px of clock, then 554 px for the nights.
const middleOf = (i: number, n = 4) => 40 + ((i + 0.5) * 554) / n;

describe("Nights: the picture", () => {
  it("draws a capsule for each night that was slept, the evening above the morning", () => {
    // Arrange and act
    const { container } = render(chart(four));

    // Assert: three nights, each from the time asleep down to the time awake.
    const [first, second, last] = capsules(container);
    expect(capsules(container)).toHaveLength(3);
    // The second night began earlier, so its capsule starts higher; the last one ended latest.
    expect(num(second, "y")).toBeLessThan(num(first, "y"));
    expect(num(last, "y") + num(last, "height")).toBeGreaterThan(num(first, "y") + num(first, "height"));
    // Lengths compare as the nights do: 7 h 50 against 7 h 40.
    expect(num(first, "height") / num(second, "height")).toBeCloseTo(470 / 460, 5);
    // The night without sleep leaves its place empty.
    expect(num(last, "x") - num(second, "x")).toBeCloseTo((2 * 554) / 4, 5);
  });

  it("marks the clock every three hours, across midnight", () => {
    const { container } = render(chart(four));
    const hours = [...container.querySelectorAll("text[class*='tick']")].map((t) => t.textContent);
    expect(hours).toEqual(["00:00", "03:00", "06:00"]);
  });

  it("draws the target window behind the nights, as long as it is", () => {
    const { container } = render(chart([night(0, slept("23:00", "07:00"))], { target: window8 }));
    const target = container.querySelector("rect[class*='target']") as Element;
    const [bar] = capsules(container);
    expect(num(target, "y")).toBeCloseTo(num(bar, "y"), 5);
    expect(num(target, "height")).toBeCloseTo(num(bar, "height"), 5);
  });

  it("keeps a target that lies outside the nights in the picture", () => {
    const { container } = render(chart([night(0, slept("02:00", "05:00"))], { target: window8 }));
    const target = container.querySelector("rect[class*='target']") as Element;
    expect(num(target, "y")).toBeGreaterThanOrEqual(8);
    expect(num(target, "y") + num(target, "height")).toBeLessThanOrEqual(300 - 34);
  });

  it("follows a target that ends after 18:00 of the next day, for someone who sleeps by day", () => {
    // Bed at 10:00 and awake at 18:30: on this clock the end is a smaller number than the start.
    const byDay = { bed: after18("10:00"), wake: after18("18:30"), bedText: "10:00", wakeText: "18:30" };
    const { container } = render(chart([night(0, slept("10:00", "17:30"))], { target: byDay }));
    const target = container.querySelector("rect[class*='target']") as Element;
    const [bar] = capsules(container);
    expect(num(target, "height") / num(bar, "height")).toBeCloseTo(510 / 450, 5);
  });

  it("draws the stretches awake in a night, a short one so that it can be seen", () => {
    const awake: Array<readonly [number, number]> = [
      [after18("02:00"), after18("02:40")],
      [after18("04:00"), after18("04:01")],
    ];
    const { container } = render(chart([night(0, slept("23:00", "07:00", { awake }))]));
    const gaps = [...container.querySelectorAll("rect[class*='awake']")];
    const [bar] = capsules(container);
    expect(num(gaps[0], "height") / num(bar, "height")).toBeCloseTo(40 / 480, 5);
    expect(num(gaps[1], "height")).toBe(1.5);
  });

  it("draws a nap that fits the clock of the nights, and does not stretch the clock for one that does not", () => {
    // Arrange: a nap before the night, and one in the afternoon after it.
    const naps: Array<readonly [number, number]> = [
      [after18("22:50"), after18("22:55")],
      [after18("14:00"), after18("14:40")],
    ];
    const plain = render(chart([night(0, slept("23:00", "07:00"))]));
    const height = num(capsules(plain.container)[0], "height");
    plain.unmount();

    // Act
    const { container } = render(chart([night(0, slept("23:00", "07:00", { naps }))]));

    // Assert
    expect(container.querySelectorAll("rect[class*='nap']")).toHaveLength(1);
    expect(num(capsules(container)[0], "height")).toBe(height);
  });

  it("puts one capsule a person side by side, each in the person's colour", () => {
    const colors = ["var(--p1)", "var(--p2)"];
    const both = [
      night(0, slept("23:00", "07:00"), slept("23:30", "07:20")),
      night(1, null, slept("23:10", "06:50")),
    ];
    const { container } = render(chart(both, { colors }));
    const bars = capsules(container);
    expect(bars.map((b) => b.getAttribute("fill"))).toEqual(["var(--p1)", "var(--p2)", "var(--p2)"]);
    // Side by side, with room between them.
    expect(num(bars[1], "x")).toBeGreaterThanOrEqual(num(bars[0], "x") + num(bars[0], "width") + 2);
    // A person keeps the same place in a night, also when the other one has no sleep in it.
    expect(num(bars[2], "x") - num(bars[1], "x")).toBeCloseTo(554 / 2, 5);
  });

  it("writes as many days under the nights as there is room for, always the newest", () => {
    // Arrange: 28 nights on a narrow phone, 10 px each.
    const many = Array.from({ length: 28 }, (_, i) => ({
      date: addDays("2026-11-01", i),
      bars: [slept("23:00", "07:00")],
      free: i === 27,
    }));
    const { container } = render(chart(many));
    act(() => observed[0]?.tell(326));

    // Assert
    const days = [...container.querySelectorAll("text[class*='day']")];
    expect(days.length).toBeLessThan(28);
    expect(days.at(-1)?.textContent).toBe("S28");
    for (let i = 1; i < days.length; i++) {
      expect(num(days[i], "x") - num(days[i - 1], "x")).toBeGreaterThanOrEqual(26);
    }
    // A free day is marked at its number.
    expect(days.at(-1)?.querySelector("[data-free]")?.textContent).toBe("28");
    expect(container.querySelectorAll("[data-free]")).toHaveLength(1);
  });

  it("is as wide as its place on the page", () => {
    render(chart(four));
    act(() => observed[0]?.tell(326));
    expect(picture()).toHaveAttribute("width", "326");
    // It never gets narrower than its labels need.
    act(() => observed[0]?.tell(100));
    expect(picture()).toHaveAttribute("width", "240");
  });
});

describe("Nights: nothing to show", () => {
  it("draws nothing without a night", () => {
    expect(render(chart([])).container).toBeEmptyDOMElement();
    expect(render(chart([night(0, null), night(1, null, null)])).container).toBeEmptyDOMElement();
  });

  it("takes the width of its place when the first night arrives later", () => {
    // Arrange: a page that opens on days without sleep.
    const { rerender } = render(chart([night(0, null)]));

    // Act: another day has nights.
    rerender(chart(four));
    act(() => observed.at(-1)?.tell(326));

    // Assert
    expect(picture()).toHaveAttribute("width", "326");
  });
});

describe("Nights: reading a night", () => {
  it("reads the night under the pointer, and stops when a mouse leaves", () => {
    render(chart(four));
    expect(read()).toBeUndefined();
    fireEvent.pointerMove(picture(), { clientX: middleOf(1), pointerType: "mouse" });
    expect(read()).toBe("Wed 25 Novnight 1");
    // Past either end the last night on that side is read.
    fireEvent.pointerMove(picture(), { clientX: 5, pointerType: "mouse" });
    expect(read()).toBe("Tue 24 Novnight 0");
    fireEvent.pointerMove(picture(), { clientX: 2000, pointerType: "mouse" });
    expect(read()).toBe("Fri 27 Novnight 3");
    fireEvent.pointerLeave(picture(), { pointerType: "mouse" });
    expect(read()).toBeUndefined();
  });

  it("keeps the night that a finger read, until a tap somewhere else", () => {
    render(chart(four));
    fireEvent.pointerDown(picture(), { clientX: middleOf(2), pointerType: "touch" });
    fireEvent.pointerLeave(picture(), { pointerType: "touch" });
    expect(read()).toBe("Thu 26 Novnight 2");
    // Another tap on the picture reads another night.
    fireEvent.pointerDown(picture(), { clientX: middleOf(0), pointerType: "touch" });
    expect(read()).toBe("Tue 24 Novnight 0");
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(read()).toBeUndefined();
  });

  it("walks the nights with the arrow keys from the newest, and stops at both ends", () => {
    render(chart(four));
    expect(picture()).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(picture(), { key: "ArrowLeft" });
    expect(read()).toBe("Fri 27 Novnight 3");
    fireEvent.keyDown(picture(), { key: "ArrowRight" });
    expect(read()).toBe("Fri 27 Novnight 3");
    fireEvent.keyDown(picture(), { key: "ArrowLeft" });
    expect(read()).toBe("Thu 26 Novnight 2");
    fireEvent.keyDown(picture(), { key: "Home" });
    fireEvent.keyDown(picture(), { key: "ArrowLeft" });
    expect(read()).toBe("Tue 24 Novnight 0");
    fireEvent.keyDown(picture(), { key: "End" });
    expect(read()).toBe("Fri 27 Novnight 3");
  });

  it("closes on Escape, and when the focus goes elsewhere", () => {
    render(chart(four));
    fireEvent.keyDown(picture(), { key: "End" });
    fireEvent.keyDown(picture(), { key: "Escape" });
    expect(read()).toBeUndefined();
    fireEvent.keyDown(picture(), { key: "End" });
    fireEvent.blur(picture());
    expect(read()).toBeUndefined();
  });

  it("keeps the arrow keys from the page around it, and leaves it the other keys", () => {
    // Arrange: the page turns its day with the same arrow keys.
    const onPage = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the page around the picture
      <div onKeyDown={(e) => onPage(e.key)}>{chart(four)}</div>,
    );

    // Act: fireEvent gives false for an event whose default was prevented.
    const arrow = fireEvent.keyDown(picture(), { key: "ArrowLeft" });
    const tab = fireEvent.keyDown(picture(), { key: "Tab" });

    // Assert
    expect([arrow, tab]).toEqual([false, true]);
    expect(onPage.mock.calls).toEqual([["Tab"]]);
  });

  it("shows the reading beside the night, on the side with more room, and dims the other nights", () => {
    const { container } = render(chart(four));
    const tip = () => screen.getByRole("status");
    fireEvent.keyDown(picture(), { key: "Home" });
    expect(tip().style.left).not.toBe("");
    expect(tip().style.right).toBe("");
    const shades = () =>
      [...container.querySelectorAll("svg > g[opacity]")].map((g) => g.getAttribute("opacity"));
    expect(shades()).toEqual(["1", "0.5", "0.5", "0.5"]);
    fireEvent.keyDown(picture(), { key: "End" });
    expect(tip().style.right).not.toBe("");
    expect(tip().style.left).toBe("");
  });

  it("stops reading when the night that was read leaves the picture", () => {
    const { rerender } = render(chart(four));
    fireEvent.keyDown(picture(), { key: "End" });
    rerender(chart(four.slice(0, 2)));
    expect(read()).toBeUndefined();
  });
});
