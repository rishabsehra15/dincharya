import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { addDays } from "../format.ts";
import { TilePicture } from "./TilePicture.tsx";

type P = Parameters<typeof TilePicture>[0]["p"];
const date = (i: number) => addDays("2026-11-23", i);
const draw = (p: P) => render(<TilePicture p={p} />).container;
const pct = (el: Element | null | undefined, side: "left" | "top" | "height" | "bottom") =>
  Number.parseFloat((el as HTMLElement).style[side]);

describe("TilePicture: the week", () => {
  it("says each day with its word, because the marks alone are only colour", () => {
    draw({
      kind: "week",
      days: [
        { date: date(0), status: "done", word: "Done" },
        { date: date(1), status: "missed", word: "Missed" },
      ],
    });
    const items = screen.getAllByRole("listitem");
    expect(items.map((x) => x.getAttribute("data-status"))).toEqual(["done", "missed"]);
    expect(screen.getByText("Mo 23: Done")).toHaveClass("visually-hidden");
    expect(screen.getByText("Tu 24: Missed")).toBeInTheDocument();
  });
});

describe("TilePicture: bars", () => {
  const bars = (vs: Array<number | null>, target: number | null) =>
    draw({ kind: "bars", target, days: vs.map((v, i) => ({ date: date(i), v })) });

  it("draws the days to one scale with the target, and marks the days that met it", () => {
    const container = bars([5000, 10_000, 20_000, null], 10_000);
    const all = [...container.querySelectorAll("i")];
    expect(all.map((b) => b.style.height)).toEqual(["25%", "50%", "100%", "3px"]);
    expect(all.map((b) => b.hasAttribute("data-met"))).toEqual([false, true, true, false]);
    expect(pct(container.querySelector("u"), "bottom")).toBe(50);
  });

  it("keeps the target in the picture when no day reached it", () => {
    expect(pct(bars([2000, 4000], 10_000).querySelector("u"), "bottom")).toBe(100);
  });

  it("draws no target where the person has none, and no day as met", () => {
    const container = bars([2000, 4000], null);
    expect(container.querySelector("u")).toBeNull();
    expect(container.querySelector("[data-met]")).toBeNull();
  });

  it("keeps a very small day in sight", () => {
    expect(bars([10, 20_000], 10_000).querySelector("i")?.style.height).toBe("8%");
  });
});

describe("TilePicture: a line", () => {
  const line = (days: Array<[number, number]>) =>
    draw({ kind: "line", days: days.map(([i, v]) => ({ date: date(i), v })) });

  it("places the values by their date, and a dot on the newest", () => {
    // Arrange and act: three weigh-ins, the middle one nearer to the first.
    const container = line([
      [0, 74],
      [1, 73],
      [4, 72],
    ]);

    // Assert: a quarter of the way along after one day of four.
    const xs = [
      ...(container.querySelector("path:not([fill])")?.getAttribute("d") ?? "").matchAll(/([\d.]+),/g),
    ];
    expect(xs.map((m) => Number(m[1]))).toEqual([0, 97 / 4, 97]);
    const dot = container.querySelector("i[data-last]");
    expect(pct(dot, "left")).toBe(97);
    // The lowest value is the lowest point.
    expect(pct(dot, "top")).toBe(80);
  });

  it("draws one value alone, and values that are all the same", () => {
    expect(pct(line([[0, 74]]).querySelector("i[data-last]"), "left")).toBe(97);
    const flat = line([
      [0, 74],
      [3, 74],
    ]);
    expect(flat.innerHTML).not.toContain("NaN");
  });
});

describe("TilePicture: nights against the range", () => {
  type Mark = Extract<P, { kind: "nights" }>["marks"][number];
  const mark = (i: number, over: Partial<Mark>): Mark => ({
    date: date(i),
    v: 56,
    band: [54, 58],
    out: false,
    quiet: false,
    ...over,
  });

  it("draws a dot a night, the odd ones marked, the newest one marked as the newest", () => {
    const container = draw({
      kind: "nights",
      marks: [mark(0, {}), mark(1, { v: null }), mark(2, { quiet: true }), mark(3, { v: 61, out: true })],
    });
    const dots = [...container.querySelectorAll("i")];
    // The night without a value has no dot.
    expect(dots.map((d) => pct(d, "left"))).toEqual([12.5, 62.5, 87.5]);
    expect(dots.map((d) => d.hasAttribute("data-out"))).toEqual([false, false, true]);
    expect(dots.map((d) => d.hasAttribute("data-quiet"))).toEqual([false, true, false]);
    expect(dots.map((d) => d.hasAttribute("data-last"))).toEqual([false, false, true]);
    // The highest value stands highest.
    expect(pct(dots[2], "top")).toBeLessThan(pct(dots[0], "top"));
  });

  it("draws the range as one ribbon a run of nights, and breaks it where a night has none", () => {
    const container = draw({
      kind: "nights",
      marks: [mark(0, {}), mark(1, {}), mark(2, { band: null }), mark(3, {})],
    });
    const ribbons = [...container.querySelectorAll("path")].map((p) => p.getAttribute("d") ?? "");
    expect(ribbons).toHaveLength(2);
    // The first one starts at the edge of the picture; one night alone is as wide as its night.
    expect(ribbons[0]).toMatch(/^M0,/);
    expect(ribbons[1]).toMatch(/^M75,.* L100,/);
  });

  it("stays an empty picture without a value and without a range", () => {
    const container = draw({ kind: "nights", marks: [mark(0, { v: null, band: null })] });
    expect(container.querySelector("i, path")).toBeNull();
    expect(container.innerHTML).not.toContain("NaN");
  });
});
