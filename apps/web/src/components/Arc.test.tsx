import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Arc } from "./Arc.tsx";

const arc = (props: Partial<Parameters<typeof Arc>[0]>) =>
  render(
    <Arc lo={0} hi={10_000} value={5000} label="5,000 steps of a goal of 10,000" {...props}>
      <b>5,000</b>
    </Arc>,
  ).container;

/** Where a point of the ring lies, in degrees from its open start at the lower left: 0 to 240. */
const along = (x: number, y: number) => {
  const deg = (Math.atan2(y - 130, x - 130) * 180) / Math.PI;
  return Math.round((((deg - 150) % 360) + 360) % 360);
};
/** The two ends of an arc on the ring, and whether its flag asks for the long way round. */
function ends(container: HTMLElement, kind: string) {
  const d = container.querySelector(`path[class*='${kind}']`)?.getAttribute("d");
  if (!d) return null;
  const n = (d.match(/-?[\d.]+/g) ?? []).map(Number) as number[];
  const [x0, y0, , , , long, , x1, y1] = n as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return { from: along(x0, y0), to: along(x1, y1), long: long === 1 };
}
const knob = (container: HTMLElement) => {
  const c = container.querySelector("circle");
  return c ? along(Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))) : null;
};

describe("Arc", () => {
  it("is one picture with a sentence, and the number in its middle", () => {
    arc({});
    expect(screen.getByRole("img", { name: "5,000 steps of a goal of 10,000" })).toBeInTheDocument();
    expect(screen.getByText("5,000")).toBeInTheDocument();
  });

  it("fills the ring from its start up to the number, over the whole of its track", () => {
    expect(ends(arc({}), "track")).toEqual({ from: 0, to: 240, long: true });
    expect(ends(arc({ value: 5000 }), "fill")).toEqual({ from: 0, to: 120, long: false });
    expect(ends(arc({ value: 9000 }), "fill")).toEqual({ from: 0, to: 216, long: true });
  });

  it("is full at its end and beyond it, and never runs past the track", () => {
    expect(ends(arc({ value: 10_000 }), "fill")?.to).toBe(240);
    expect(ends(arc({ value: 14_000 }), "fill")?.to).toBe(240);
  });

  it("fills nothing without a number, or with one at the start of the ring", () => {
    expect(ends(arc({ value: null }), "fill")).toBeNull();
    expect(ends(arc({ value: 0 }), "fill")).toBeNull();
    // The empty track stays, so that the page keeps its shape.
    expect(ends(arc({ value: null }), "track")).not.toBeNull();
  });

  it("puts a knob on the ring where the number stands against the range", () => {
    // Arrange and act: a heart rate of 60 on a ring from 40 to 80, against a range of 50 to 55.
    const container = arc({ lo: 40, hi: 80, value: 60, band: [50, 55], tone: "out" });

    // Assert: the range is a part of the ring, the number a knob in the colour of its state.
    expect(ends(container, "band")).toEqual({ from: 60, to: 90, long: false });
    expect(knob(container)).toBe(120);
    expect(container.querySelector("circle")).toHaveAttribute("data-tone", "out");
    // A number that is read against a range does not fill the ring.
    expect(ends(container, "fill")).toBeNull();
  });

  it("keeps the knob on the ring for a number outside its ends", () => {
    expect(knob(arc({ lo: 40, hi: 80, value: 30, band: [50, 55] }))).toBe(0);
    expect(knob(arc({ lo: 40, hi: 80, value: 95, band: [50, 55] }))).toBe(240);
  });

  it("shows the knob while the range is still forming, and none without a number", () => {
    const forming = arc({ lo: 40, hi: 80, value: 60, band: null });
    expect(knob(forming)).toBe(120);
    expect(ends(forming, "band")).toBeNull();
    expect(knob(arc({ lo: 40, hi: 80, value: null, band: [50, 55] }))).toBeNull();
  });

  it("writes each mark at its place, outside the ring on the side where it stands", () => {
    // Arrange: one mark at each side and one at the top.
    const container = arc({
      marks: [
        { at: 1000, text: "Low" },
        { at: 5000, text: "Usual" },
        { at: 9000, text: "Goal" },
      ],
    });

    // Assert
    const text = (t: string) => screen.getByText(t);
    expect(text("Low")).toHaveAttribute("text-anchor", "end");
    expect(text("Usual")).toHaveAttribute("text-anchor", "middle");
    expect(text("Goal")).toHaveAttribute("text-anchor", "start");
    const lines = [...container.querySelectorAll("line")];
    expect(lines.map((l) => along(Number(l.getAttribute("x1")), Number(l.getAttribute("y1"))))).toEqual([
      24, 120, 216,
    ]);
  });

  it("draws a ring whose two ends are the same number", () => {
    const container = arc({ lo: 5, hi: 5, value: 5 });
    expect(container.innerHTML).not.toContain("NaN");
  });
});
