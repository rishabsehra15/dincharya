import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { arc, clockText, SleepDial } from "./SleepDial.tsx";

const at = (time: string) => {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return h * 60 + m;
};
const target = { bed: at("23:00"), wake: at("07:00") };

/** A page that keeps the window, as Settings does. */
function Page({ start, onMove }: { start: typeof target; onMove: (t: typeof target) => void }) {
  const [t, setT] = useState(start);
  return (
    <SleepDial
      target={t}
      label="Your sleep window"
      onChange={(next) => {
        onMove(next);
        setT(next);
      }}
    >
      -
    </SleepDial>
  );
}

/** The numbers of an arc: where it starts, whether it is the long way round, and where it ends. */
function read(d: string) {
  const m = /^M([\d.-]+),([\d.-]+)A([\d.]+),[\d.]+ 0 ([01]) 1 ([\d.-]+),([\d.-]+)$/.exec(d);
  if (!m) throw new Error(`not an arc: ${d}`);
  const [x0, y0, r, long, x1, y1] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return { from: [x0, y0], r, long: long === 1, to: [x1, y1] };
}
/** The length of an arc in minutes of the 24-hour dial, from its two ends and its flag. */
function minutes(d: string): number {
  const { from, to, long } = read(d);
  const deg = ([x, y]: number[]) => (Math.atan2((y as number) - 130, (x as number) - 130) * 180) / Math.PI;
  const turn = (((deg(to) - deg(from)) % 360) + 360) % 360;
  expect(long).toBe(turn > 180);
  return Math.round(turn * 4);
}

describe("the clock of the dial", () => {
  it("has midnight at the top, and runs with the clock", () => {
    // The middle of the dial is at 130, 130.
    expect(read(arc(0, at("06:00"), 100))).toEqual({ from: [130, 30], r: 100, long: false, to: [230, 130] });
    expect(read(arc(at("12:00"), at("18:00"), 100))).toMatchObject({ from: [130, 230], to: [30, 130] });
  });

  it("draws a night across midnight as the part between its ends, not the rest of the day", () => {
    expect(minutes(arc(at("23:00"), at("07:00"), 96))).toBe(8 * 60);
    expect(minutes(arc(at("01:30"), at("09:00"), 96))).toBe(7.5 * 60);
    // Longer than half a day: the long way round.
    expect(minutes(arc(at("20:00"), at("10:00"), 96))).toBe(14 * 60);
  });

  it("writes any minute as a time of the day", () => {
    expect(clockText(0)).toBe("00:00");
    expect(clockText(at("23:05"))).toBe("23:05");
    expect(clockText(1440 + 65)).toBe("01:05");
    expect(clockText(-30)).toBe("23:30");
    // Half a minute before midnight rounds to midnight, never to 24:00.
    expect(clockText(1439.7)).toBe("00:00");
  });
});

describe("SleepDial: a night against the target", () => {
  const paths = (container: HTMLElement, kind: string) =>
    [...container.querySelectorAll(`path[class*='${kind}']`)].map((p) => minutes(p.getAttribute("d") ?? ""));

  it("is one picture with a sentence, and the number in its middle", () => {
    render(
      <SleepDial target={target} label="Your target window, 23:00 to 07:00">
        <b>7 h 10</b>
      </SleepDial>,
    );
    expect(screen.getByRole("img", { name: "Your target window, 23:00 to 07:00" })).toBeInTheDocument();
    expect(screen.getByText("7 h 10")).toBeInTheDocument();
    // Nothing on it can be moved.
    expect(screen.queryByRole("slider")).toBeNull();
  });

  it("draws the target alone as the sleep, and beside a night as a thin arc of its own", () => {
    const { container, rerender } = render(
      <SleepDial target={target} label="Target">
        -
      </SleepDial>,
    );
    expect(paths(container, "sleep")).toEqual([480]);
    expect(paths(container, "target")).toEqual([]);
    rerender(
      <SleepDial target={target} night={{ start: at("23:40"), end: at("06:10"), awake: [] }} label="Night">
        -
      </SleepDial>,
    );
    expect(paths(container, "sleep")).toEqual([390]);
    expect(paths(container, "target")).toEqual([480]);
  });

  it("draws every stretch awake at its own length, also across midnight, and a short one so that it can be seen", () => {
    const night = {
      start: at("22:30"),
      end: at("06:30"),
      awake: [
        [at("03:00"), at("03:20")],
        [at("23:50"), at("00:20")],
        [at("05:00"), at("05:01")],
      ] as Array<readonly [number, number]>,
    };
    const { container } = render(
      <SleepDial target={target} night={night} label="Night">
        -
      </SleepDial>,
    );
    expect(paths(container, "awake")).toEqual([20, 30, 3]);
  });
});

describe("SleepDial: setting the window", () => {
  /** The dial on a page, and every window it gave. */
  function open(start = target) {
    const given: string[] = [];
    const { container } = render(
      <Page start={start} onMove={(t) => given.push(`${clockText(t.bed)} to ${clockText(t.wake)}`)} />,
    );
    const svg = container.querySelector("svg") as SVGSVGElement;
    // The dial is 260 px wide from the corner of the screen, so its middle is at 130, 130.
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 260,
      height: 260,
    } as DOMRect);
    return given;
  }
  const bed = () => screen.getByRole("slider", { name: "Bedtime" });
  const wake = () => screen.getByRole("slider", { name: "Wake time" });
  /** The point of the ring that stands for a time. */
  const place = (time: string) => {
    const a = (at(time) / 1440) * 2 * Math.PI - Math.PI / 2;
    return { clientX: 130 + 96 * Math.cos(a), clientY: 130 + 96 * Math.sin(a) };
  };

  it("has two sliders that say their time as a time", () => {
    open();
    expect(screen.getByRole("group", { name: "Your sleep window" })).toBeInTheDocument();
    expect(bed()).toHaveAttribute("aria-valuetext", "23:00");
    expect(wake()).toHaveAttribute("aria-valuetext", "07:00");
    expect(wake()).toHaveAttribute("aria-valuenow", "420");
    expect(bed()).toHaveAttribute("tabindex", "0");
  });

  it("keeps the value of a slider inside its limits for a time that is not on a step", () => {
    // A time can be typed to the minute in the field beside the dial.
    open({ bed: at("23:58"), wake: at("07:00") });
    expect(Number(bed().getAttribute("aria-valuenow"))).toBeLessThanOrEqual(
      Number(bed().getAttribute("aria-valuemax")),
    );
  });

  it("moves a time by five minutes with an arrow key, and by half an hour with Shift", () => {
    const given = open();
    fireEvent.keyDown(bed(), { key: "ArrowRight" });
    fireEvent.keyDown(bed(), { key: "ArrowDown" });
    fireEvent.keyDown(wake(), { key: "ArrowUp", shiftKey: true });
    fireEvent.keyDown(wake(), { key: "ArrowLeft", shiftKey: true });
    expect(given).toEqual(["23:05 to 07:00", "23:00 to 07:00", "23:00 to 07:30", "23:00 to 07:00"]);
  });

  it("goes over midnight with the arrow keys", () => {
    const given = open({ bed: at("23:55"), wake: at("07:00") });
    fireEvent.keyDown(bed(), { key: "ArrowRight" });
    fireEvent.keyDown(bed(), { key: "ArrowLeft" });
    expect(given).toEqual(["00:00 to 07:00", "23:55 to 07:00"]);
  });

  it("takes only the arrow keys from the page", () => {
    const given = open();
    // fireEvent gives false for an event whose default was prevented.
    expect(fireEvent.keyDown(bed(), { key: "ArrowRight" })).toBe(false);
    expect(fireEvent.keyDown(bed(), { key: "Tab" })).toBe(true);
    expect(given).toHaveLength(1);
  });

  it("follows a drag round the ring to the nearest five minutes, also over midnight", () => {
    const given = open();
    fireEvent.pointerDown(bed(), { ...place("23:00"), pointerId: 1 });
    fireEvent.pointerMove(bed(), { ...place("23:31"), pointerId: 1 });
    fireEvent.pointerMove(bed(), { ...place("00:18"), pointerId: 1 });
    expect(given).toEqual(["23:30 to 07:00", "00:20 to 07:00"]);
    expect(bed()).toHaveAttribute("aria-valuetext", "00:20");
  });

  it("moves only while it is held, and only the end that is held", () => {
    const given = open();
    fireEvent.pointerMove(bed(), { ...place("22:00"), pointerId: 1 });
    expect(given).toEqual([]);
    fireEvent.pointerDown(bed(), { ...place("23:00"), pointerId: 1 });
    fireEvent.pointerMove(wake(), { ...place("08:00"), pointerId: 1 });
    expect(given).toEqual([]);
    fireEvent.pointerUp(bed(), { pointerId: 1 });
    fireEvent.pointerMove(bed(), { ...place("22:00"), pointerId: 1 });
    fireEvent.pointerDown(wake(), { ...place("07:00"), pointerId: 1 });
    fireEvent.pointerCancel(wake(), { pointerId: 1 });
    fireEvent.pointerMove(wake(), { ...place("08:00"), pointerId: 1 });
    expect(given).toEqual([]);
  });

  it("never lets the two ends pass each other: a window is one to eighteen hours", () => {
    const given = open({ bed: at("23:00"), wake: at("00:05") });
    // One hour is the least.
    fireEvent.keyDown(wake(), { key: "ArrowLeft" });
    fireEvent.keyDown(wake(), { key: "ArrowLeft" });
    expect(given).toEqual(["23:00 to 00:00"]);
    // Dragged past the other end, or on to it: the window stays as it is.
    fireEvent.pointerDown(wake(), { ...place("00:00"), pointerId: 1 });
    fireEvent.pointerMove(wake(), { ...place("22:30"), pointerId: 1 });
    fireEvent.pointerMove(wake(), { ...place("23:00"), pointerId: 1 });
    expect(given).toHaveLength(1);
    // Eighteen hours is the most.
    fireEvent.pointerMove(wake(), { ...place("17:00"), pointerId: 1 });
    fireEvent.pointerMove(wake(), { ...place("17:05"), pointerId: 1 });
    expect(given).toEqual(["23:00 to 00:00", "23:00 to 17:00"]);
  });
});
