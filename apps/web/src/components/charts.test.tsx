import type { Chart, ObsRow } from "@dincharya/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addDays } from "../format.ts";
import { ObsChart } from "./ObsChart.tsx";
import { focusFromKeys, TrendChart } from "./TrendChart.tsx";

const wrap = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
);
const dates = Array.from({ length: 5 }, (_, i) => addDays("2026-11-23", i));
const END = dates[4] as string;

/** A screen on which every measured element is `width` px wide. */
function measuredAt(width: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as never);
      }
      unobserve() {}
      disconnect() {}
    },
  );
}

/**
 * One canvas for the whole file, because the app keeps the first one it gets. It measures every
 * character as `charPx` wide and notes each font it is asked to measure in.
 */
let charPx = 8;
const fonts: string[] = [];
const pen = {
  set font(f: string) {
    fonts.push(f);
  },
  measureText: (t: string) => ({ width: t.length * charPx }),
};
function canvas(px: number) {
  charPx = px;
  fonts.length = 0;
  vi.stubGlobal("CanvasRenderingContext2D", class {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as never);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The drawing of the one chart on screen; a chart also holds the small pictures of its buttons. */
const plotOf = (name: string) => screen.getByRole("img", { name });
/** Opens the numbers of a chart, which are in a sheet behind a button, and gives the table. */
function openTable(name: string): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: `${name}: show as a table` }));
  return within(screen.getByRole("dialog", { name })).getByRole("table");
}
const num = (el: Element, name: string) => Number(el.getAttribute(name));
/** The left and right end of a chart text in pixels, when every character is `px` wide. */
function span(el: Element, px: number): [number, number] {
  const w = (el.textContent ?? "").length * px;
  const x = num(el, "x");
  return el.getAttribute("text-anchor") === "end" ? [x - w, x] : [x, x + w];
}

const steps: Chart = {
  id: "steps",
  title: "Steps a day",
  unit: "steps",
  digits: 0,
  zero: true,
  series: [
    { name: "Day", kind: "bars", tone: "s1", data: dates.map((d, i) => [d, 15000 + i * 1000]) },
    { name: "7-day mean", kind: "line", tone: "ink", data: dates.map((d, i) => [d, 14000 + i * 500]) },
  ],
};
const people: Chart = {
  id: "steps",
  title: "Steps a day, 7-day mean",
  unit: "steps",
  digits: 0,
  zero: true,
  series: [
    { name: "Alex", kind: "line", tone: "p1", data: dates.map((d, i) => [d, 7000 + i * 100]) },
    { name: "Maya", kind: "line", tone: "p2", data: dates.map((d, i) => [d, 8500 + i * 17]) },
  ],
};

describe("a browser that has a canvas but gives no drawing context", () => {
  // This runs first: the app asks for the context once and keeps it.
  it("keeps room for the labels from the safe estimate", () => {
    // Arrange
    measuredAt(326);
    vi.stubGlobal("CanvasRenderingContext2D", class {});
    const asked = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    // Act
    const { container } = render(wrap(<TrendChart chart={people} days={30} end={END} />));

    // Assert: the context was asked for, and the labels still end inside the drawing.
    expect(asked).toHaveBeenCalledWith("2d");
    const ends = [...container.querySelectorAll("svg text[class*='endLabel']")];
    expect(ends).toHaveLength(2);
    for (const e of ends) expect(span(e, 7.2)[1]).toBeLessThanOrEqual(326);
  });
});

describe("TrendChart: no label is cut", () => {
  it("keeps room for every person's end label from the label's real width, on a narrow chart", () => {
    // Arrange: a phone-wide chart, and a font in which a character is 8 px wide.
    measuredAt(326);
    canvas(8);

    // Act
    const { container } = render(wrap(<TrendChart chart={people} days={30} end={END} />));

    // Assert: each label ends inside the drawing, which is as wide as the chart was measured.
    const ends = [...container.querySelectorAll("svg text[class*='endLabel']")];
    expect(ends.map((e) => e.textContent)).toEqual(["Alex 7,400", "Maya 8,568"]);
    expect(plotOf("Steps a day, 7-day mean").getAttribute("width")).toBe("326");
    for (const e of ends) expect(span(e, 8)[1]).toBeLessThanOrEqual(326);
  });

  it("keeps that room where no canvas can measure, from a safe estimate", () => {
    // Arrange: no canvas, as in a test; a bold 12 px character is 7.2 px wide at most.
    measuredAt(326);

    // Act
    const { container } = render(wrap(<TrendChart chart={people} days={30} end={END} />));

    // Assert
    const ends = [...container.querySelectorAll("svg text[class*='endLabel']")];
    expect(ends).toHaveLength(2);
    for (const e of ends) expect(span(e, 7.2)[1]).toBeLessThanOrEqual(326);
  });

  it("keeps room for the last value of a single line too", () => {
    measuredAt(326);
    canvas(8);
    const { container } = render(wrap(<TrendChart chart={steps} days={30} end={END} />));
    const end = container.querySelector("svg text[class*='endLabel']") as Element;
    expect(end.textContent).toBe("16,000");
    expect(span(end, 8)[1]).toBeLessThanOrEqual(326);
  });

  it("sets the left margin from the widest y label, so that none loses its first pixels", () => {
    // Arrange
    measuredAt(326);
    canvas(8);

    // Act
    const { container } = render(wrap(<TrendChart chart={steps} days={30} end={END} />));

    // Assert: every y label, and the unit on the top one, starts inside the drawing.
    const ticks = [...container.querySelectorAll("svg text[class*='tick']")].filter(
      (t) => t.getAttribute("text-anchor") === "end" && /^[\d,]+$/.test(t.textContent ?? ""),
    );
    expect(ticks.map((t) => t.textContent)).toEqual(["0", "5,000", "10,000", "15,000", "20,000", "25,000"]);
    for (const t of ticks) expect(span(t, 8)[0]).toBeGreaterThanOrEqual(0);
    const unit = container.querySelector("svg text[class*='axisUnit']") as Element;
    const top = ticks.at(-1) as Element;
    // The number of the top tick stands before its unit and does not run into it.
    expect(span(top, 8)[1]).toBeLessThanOrEqual(span(unit, 8)[0]);
    // The plot starts after the labels.
    const grid = container.querySelector("svg g > line") as Element;
    expect(num(grid, "x1")).toBeGreaterThan(span(unit, 8)[1]);
  });

  it("measures each label in its own font", () => {
    measuredAt(326);
    canvas(8);
    render(wrap(<TrendChart chart={people} days={30} end={END} />));
    expect(fonts.some((f) => f.startsWith("700 12px "))).toBe(true);
    expect(fonts.some((f) => f.startsWith("400 11.5px "))).toBe(true);
  });

  it("measures again when a web font has loaded", () => {
    // Arrange: a browser that reports loaded fonts, and a font that stands in for the real one.
    measuredAt(326);
    canvas(6);
    let loaded = () => {};
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: {
        addEventListener: (_: string, fn: () => void) => {
          loaded = fn;
        },
        removeEventListener: vi.fn(),
      },
    });
    const { container, unmount } = render(wrap(<TrendChart chart={people} days={30} end={END} />));
    const plotEnd = () => num(container.querySelector("svg g > line") as Element, "x2");
    const before = plotEnd();

    // Act: the real font arrives, and it is wider.
    charPx = 9;
    act(() => loaded());

    // Assert: the plot gives up room to the wider labels, and the listener goes with the chart.
    expect(plotEnd()).toBeLessThan(before);
    unmount();
    expect(document.fonts.removeEventListener).toHaveBeenCalledWith("loadingdone", loaded);
    Reflect.deleteProperty(document, "fonts");
  });
});

describe("TrendChart: ranges", () => {
  it("draws a range as a band with its name, and keeps all of it on the axis", () => {
    // Arrange: values well under the range they are read against.
    const chart: Chart = {
      ...steps,
      title: "Cardio fitness",
      unit: "",
      zero: false,
      series: [{ name: "Estimate", kind: "line", tone: "ink", data: dates.map((d) => [d, 40]) }],
      refBand: { label: "Middle half for your age", lo: 44, hi: 52 },
    };

    // Act
    const { container } = render(wrap(<TrendChart chart={chart} days={30} end={END} height={220} />));

    // Assert
    const band = container.querySelector("rect[fill='var(--band)']") as Element;
    expect(num(band, "height")).toBeGreaterThan(1);
    expect(num(band, "y")).toBeGreaterThanOrEqual(14);
    expect(num(band, "y") + num(band, "height")).toBeLessThanOrEqual(220 - 24);
    expect(screen.getByText("Middle half for your age")).toBeInTheDocument();
  });

  it("reads a range of a day as its two ends", () => {
    const chart: Chart = {
      ...steps,
      title: "Weight",
      unit: "kg",
      digits: 1,
      zero: false,
      series: [{ name: "Range", kind: "band", tone: "band", data: dates.map((d) => [d, 72, 74]) }],
    };
    const { container } = render(wrap(<TrendChart chart={chart} days={30} end={END} />));
    expect(container.querySelectorAll("svg polygon")).toHaveLength(1);
    fireEvent.keyDown(plotOf("Weight"), { key: "End" });
    expect(within(screen.getByRole("status")).getByText("72.0 to 74.0 kg")).toBeInTheDocument();
  });
});

describe("TrendChart: the y axis says its unit once", () => {
  const unitsOf = (container: HTMLElement) =>
    [...container.querySelectorAll("svg text[class*='axisUnit']")].map((t) => t.textContent);

  it("puts the chart's unit on the top tick", () => {
    const weight: Chart = { ...steps, title: "Weight", unit: "kg", digits: 1 };
    const { container } = render(wrap(<TrendChart chart={weight} days={30} end={END} />));
    expect(unitsOf(container)).toEqual(["kg"]);
  });

  it("marks lengths of time as hours and minutes, never as a decimal", () => {
    const data = steps.series[0]?.data.map(([d], i) => [d, 6.8 + (i % 5) * 0.17]) as Array<[string, number]>;
    const hours: Chart = {
      ...steps,
      title: "Time asleep",
      unit: "h",
      digits: 1,
      zero: false,
      refs: [],
      series: [{ name: "Asleep", kind: "line", tone: "ink", data }],
    };
    const { container } = render(wrap(<TrendChart chart={hours} days={30} end={END} />));
    const ticks = [...container.querySelectorAll("svg text")]
      .map((t) => t.textContent ?? "")
      .filter((t) => / h/.test(t));
    expect(ticks.length).toBeGreaterThan(2);
    for (const t of ticks) expect(t).toMatch(/^\d h( (00|15|30|45|\d\d))?$/);
    expect(ticks).toContain("7 h");
    expect(ticks.some((t) => t.includes("."))).toBe(false);
    expect(unitsOf(container)).toEqual([]);
  });

  it("uses the plain word of the view where the unit is a term, and keeps the term in the readout", () => {
    // Arrange
    const load: Chart = { ...steps, title: "Cardio load", unit: "TRIMP", axisUnit: "load" };

    // Act
    const { container } = render(wrap(<TrendChart chart={load} days={30} end={END} />));
    fireEvent.keyDown(screen.getByRole("img", { name: "Cardio load" }), { key: "End" });

    // Assert
    expect(unitsOf(container)).toEqual(["load"]);
    expect(within(screen.getByRole("status")).getByText("19,000 TRIMP")).toBeInTheDocument();
  });

  it("sets a percent sign against its number, and gives a clock or a number without a unit none", () => {
    const fat: Chart = { ...steps, title: "Body fat", unit: "%", digits: 1 };
    const score: Chart = { ...steps, title: "Headroom", unit: "" };
    const clock: Chart = { ...steps, title: "Bedtime", unit: "h", fmt: "clock", zero: false };
    const a = render(wrap(<TrendChart chart={fat} days={30} end={END} />));
    const b = render(wrap(<TrendChart chart={score} days={30} end={END} />));
    const c = render(wrap(<TrendChart chart={clock} days={30} end={END} />));
    expect(unitsOf(a.container)).toEqual(["%"]);
    expect(unitsOf(b.container)).toEqual([]);
    expect(unitsOf(c.container)).toEqual([]);
  });

  it("says which way is better at the top of the axis, when the view says so", () => {
    const run: Chart = {
      ...steps,
      title: "Run efficiency",
      unit: "m/min per beat",
      axisUnit: "m/beat",
      better: "Higher is better",
    };
    const { container } = render(wrap(<TrendChart chart={run} days={30} end={END} />));
    expect(container.querySelector("svg text[class*='axisNote']")?.textContent).toBe("Higher is better");
    expect(unitsOf(container)).toEqual(["m/beat"]);
    // A chart whose view names no direction says none.
    const plain = render(wrap(<TrendChart chart={steps} days={30} end={END} />));
    expect(plain.container.querySelector("svg text[class*='axisNote']")).toBeNull();
  });
});

describe("TrendChart: the table", () => {
  it("writes a band as its two ends, and leaves a day without a value of a series empty", () => {
    // Arrange: a range on every day, and a weigh-in on the first three days only.
    const chart: Chart = {
      id: "w",
      title: "Weight",
      unit: "kg",
      digits: 1,
      series: [
        { name: "Range", kind: "band", tone: "band", data: dates.map((d) => [d, 72, 74]) },
        { name: "Weigh-in", kind: "dots", tone: "mute", data: dates.slice(0, 3).map((d) => [d, 73.2]) },
      ],
    };

    // Act
    render(wrap(<TrendChart chart={chart} days={30} end={END} />));
    const rows = within(openTable("Weight")).getAllByRole("row");
    const cells = (i: number) =>
      [...(rows[i] as HTMLElement).querySelectorAll("th, td")].map((c) => c.textContent);

    // Assert: the newest day first.
    expect(cells(0)).toEqual(["Date", "Range", "Weigh-in"]);
    expect(cells(1)).toEqual(["Fri 27 Nov", "72.0 to 74.0", ""]);
    expect(cells(5)).toEqual(["Mon 23 Nov", "72.0 to 74.0", "73.2"]);
  });

  it("names every column and every row for a screen reader", () => {
    render(wrap(<TrendChart chart={steps} days={30} end={END} />));
    const table = within(openTable("Steps a day"));
    expect(table.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Date",
      "Day",
      "7-day mean",
    ]);
    expect(table.getAllByRole("rowheader")).toHaveLength(5);
  });

  it("offers no table while the chart has nothing to put in it", () => {
    render(wrap(<TrendChart chart={steps} days={30} end="2027-02-01" />));
    expect(screen.getByText("No data in this range.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /show as a table/ })).toBeNull();
  });
});

describe("TrendChart: the pointer", () => {
  // The drawing starts at the left edge of the screen and is 640 px wide: 30 days, the newest at the right.
  const wideOpen = () => {
    render(wrap(<TrendChart chart={steps} days={30} end={END} />));
    return plotOf("Steps a day");
  };
  const dayRead = () => screen.queryByRole("status")?.firstChild?.textContent;

  it("reads the day nearest to the pointer, and stops when a mouse leaves", () => {
    const plot = wideOpen();
    fireEvent.pointerMove(plot, { clientX: 640, pointerType: "mouse" });
    expect(dayRead()).toBe("Fri 27 Nov");
    // Far to the left there are no values: the oldest day that has one is the nearest.
    fireEvent.pointerMove(plot, { clientX: 60, pointerType: "mouse" });
    expect(dayRead()).toBe("Mon 23 Nov");
    fireEvent.pointerLeave(plot, { pointerType: "mouse" });
    expect(dayRead()).toBeUndefined();
  });

  it("keeps a day read by touch until a tap somewhere else", () => {
    const plot = wideOpen();
    fireEvent.pointerDown(plot, { clientX: 640, pointerType: "touch" });
    fireEvent.pointerLeave(plot, { pointerType: "touch" });
    expect(dayRead()).toBe("Fri 27 Nov");
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(dayRead()).toBeUndefined();
  });

  it("walks the days with the arrow keys, stops at both ends, and closes on Escape", () => {
    const plot = wideOpen();
    fireEvent.keyDown(plot, { key: "ArrowLeft" });
    expect(dayRead()).toBe("Fri 27 Nov");
    fireEvent.keyDown(plot, { key: "ArrowRight" });
    expect(dayRead()).toBe("Fri 27 Nov");
    fireEvent.keyDown(plot, { key: "ArrowLeft" });
    expect(dayRead()).toBe("Thu 26 Nov");
    fireEvent.keyDown(plot, { key: "Home" });
    fireEvent.keyDown(plot, { key: "ArrowLeft" });
    expect(dayRead()).toBe("Mon 23 Nov");
    fireEvent.keyDown(plot, { key: "Escape" });
    expect(dayRead()).toBeUndefined();
  });

  it("leaves the keys that it does not use to the page", () => {
    const plot = wideOpen();
    // fireEvent gives false for an event whose default was prevented.
    expect(fireEvent.keyDown(plot, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(plot, { key: "ArrowLeft" })).toBe(false);
  });
});

describe("TrendChart: the keyboard", () => {
  it("shows 'Arrow keys read a day' while the chart has keyboard focus, and only then", async () => {
    // Arrange
    const user = userEvent.setup();
    render(wrap(<TrendChart chart={steps} days={30} end={END} />));
    const plot = screen.getByRole("img", { name: "Steps a day" });
    expect(screen.queryByText("Arrow keys read a day")).toBeNull();

    // Act: the Tab key reaches the button of the table, then the chart.
    await user.tab();
    expect(screen.queryByText("Arrow keys read a day")).toBeNull();
    await user.tab();

    // Assert: one line that a sighted person can read; the description for a screen reader stays.
    expect(plot).toHaveFocus();
    const hint = screen.getByText("Arrow keys read a day");
    expect(hint).not.toHaveClass("visually-hidden");
    expect(plot).toHaveAccessibleDescription(/left and right arrow keys/);
    fireEvent.blur(plot);
    expect(screen.queryByText("Arrow keys read a day")).toBeNull();
  });

  it("shows the line once an arrow key reads a day, also when a click gave the focus", () => {
    // Arrange: a browser in which a click does not count as keyboard focus.
    render(wrap(<TrendChart chart={steps} days={30} end={END} />));
    const plot = screen.getByRole("img", { name: "Steps a day" });
    vi.spyOn(plot, "matches").mockReturnValue(false);

    // Act and assert
    fireEvent.focus(plot);
    expect(screen.queryByText("Arrow keys read a day")).toBeNull();
    fireEvent.keyDown(plot, { key: "ArrowLeft" });
    expect(screen.getByText("Arrow keys read a day")).toBeInTheDocument();
  });

  it("counts a browser that cannot say how the focus came as keyboard focus", () => {
    const old = {
      matches: () => {
        throw new Error("':focus-visible' is not a valid selector");
      },
    };
    expect(focusFromKeys(old as unknown as Element)).toBe(true);
  });

  it("gives the line the room of the direction note on a narrow chart", async () => {
    // Arrange: a chart too narrow for both lines side by side.
    measuredAt(280);
    canvas(8);
    const user = userEvent.setup();
    const run: Chart = { ...steps, title: "Run efficiency", better: "Higher is better" };
    const { container } = render(wrap(<TrendChart chart={run} days={30} end={END} />));
    expect(container.querySelector("svg text[class*='axisNote']")).not.toBeNull();

    // Act: past the button of the table, on to the chart.
    await user.tab();
    await user.tab();

    // Assert
    expect(plotOf("Run efficiency")).toHaveFocus();
    expect(screen.getByText("Arrow keys read a day")).toBeInTheDocument();
    expect(container.querySelector("svg text[class*='axisNote']")).toBeNull();
  });
});

const row: ObsRow = {
  key: "shr",
  label: "Sleeping heart rate",
  unit: "bpm",
  digits: 0,
  method: "sleepingHr",
  value: "59 bpm",
  band: "Range 54-59 bpm, 28 nights",
  tracker: "Fitbit Air resting 63",
  trackerWhat: "resting heart rate",
  forming: 0,
  concern: 1,
  points: dates.map((d, i) => ({
    date: d,
    v: 55 + i,
    line: null,
    band: [54, 58] as [number, number],
    out: i === 4 ? ("high" as const) : null,
    t: i === 1 ? null : 63,
    tBy: "Fitbit Air",
  })),
};
const hrv: ObsRow = {
  ...row,
  key: "hrv",
  label: "HRV",
  unit: "ms",
  tracker: null,
  points: dates.map((d, i) => ({ date: d, v: 40 + i, line: null, band: null, out: null })),
};
const obs = (rows: ObsRow[]) =>
  render(wrap(<ObsChart dates={dates} rows={rows} selected={END} caption="Nights" title="Your nights" />));
/** The text of each cell of a table row; a space that may not break reads as a plain space. */
const cellsOf = (tr: HTMLElement) =>
  [...tr.querySelectorAll("th, td")].map((c) => (c.textContent ?? "").replaceAll("\u00a0", " "));

describe("ObsChart: the table", () => {
  it("gives the device's own number a column of its own, beside the portal's", () => {
    // Arrange and act
    obs([row, hrv]);
    const table = openTable("Nights");
    const rows = within(table).getAllByRole("row");

    // Assert: the device has one column, named once in the head; a row without a device has none.
    expect(cellsOf(rows[0] as HTMLElement)).toEqual([
      "Night",
      "Sleeping heart rate",
      "Fitbit Air, resting heart rate",
      "HRV",
    ]);
    // The newest night: the portal's cell does not repeat the device's name and number.
    expect(cellsOf(rows[2] as HTMLElement)).toEqual([
      "Fri 27 Nov",
      "59 bpm; above your range",
      "63",
      "44 ms",
    ]);
    // A night without a device number leaves the cell empty.
    expect(cellsOf(rows[5] as HTMLElement)).toEqual(["Tue 24 Nov", "56 bpm", "", "41 ms"]);
    expect(within(table).queryByText(/Fitbit Air resting heart rate 63/)).toBeNull();
    // The range belongs to the portal's column.
    expect(cellsOf(rows[1] as HTMLElement)).toEqual([
      "Your range now",
      "Range 54-59 bpm, 28 nights",
      "",
      "Range 54-59 bpm, 28 nights",
    ]);
  });

  it("names the device beside each number when more than one device gave them", () => {
    // Arrange: an older watch on the first nights.
    const two = {
      ...row,
      points: row.points.map((p, i) => ({ ...p, tBy: i < 3 ? "Old Watch" : "Fitbit Air" })),
    };

    // Act
    obs([two]);
    const rows = within(openTable("Nights")).getAllByRole("row");

    // Assert
    expect(cellsOf(rows[0] as HTMLElement)).toEqual([
      "Night",
      "Sleeping heart rate",
      "Device, resting heart rate",
    ]);
    expect(cellsOf(rows[2] as HTMLElement)[2]).toBe("63 Fitbit Air");
    expect(cellsOf(rows[6] as HTMLElement)[2]).toBe("63 Old Watch");
  });

  it("says 'no data' for a night that a row has no point for, and leaves its device cell empty", () => {
    // Arrange: the row ends a night before the chart does.
    const short = { ...row, points: row.points.slice(0, 4) };

    // Act
    obs([short]);
    const rows = within(openTable("Nights")).getAllByRole("row");

    // Assert
    expect(cellsOf(rows[2] as HTMLElement)).toEqual(["Fri 27 Nov", "no data", ""]);
    expect(cellsOf(rows[3] as HTMLElement)).toEqual(["Thu 26 Nov", "58 bpm", "63"]);
  });

  it("marks the device's column as the device's, in the head and in every row", () => {
    obs([row]);
    const marked = openTable("Nights").querySelectorAll("[data-device]");
    // The head, the range row and five nights.
    expect(marked).toHaveLength(7);
    expect(marked[0]?.tagName).toBe("TH");
  });

  it("keeps the parts of a cell whole, so that a cell wraps between them", () => {
    obs([row]);
    const cell = within(openTable("Nights")).getByText("59 bpm; above your range");
    expect(cell.textContent).toBe("59\u00a0bpm; above\u00a0your\u00a0range");
  });
});

describe("ObsChart: the keyboard", () => {
  it("shows 'Arrow keys read a night' while the chart has keyboard focus, and only then", async () => {
    // Arrange
    const user = userEvent.setup();
    obs([row]);
    const grid = screen.getByRole("application", { name: "Nights" });
    expect(screen.queryByText("Arrow keys read a night")).toBeNull();

    // Act: past the buttons of the methods and of the table, on to the chart.
    await user.tab();
    await user.tab();
    expect(screen.queryByText("Arrow keys read a night")).toBeNull();
    await user.tab();

    // Assert
    expect(grid).toHaveFocus();
    expect(screen.getByText("Arrow keys read a night")).not.toHaveClass("visually-hidden");
    expect(grid).toHaveAccessibleDescription(/Left and right arrow keys read one night at a time/);
    fireEvent.blur(grid);
    expect(screen.queryByText("Arrow keys read a night")).toBeNull();
  });

  it("shows the line once an arrow key reads a night, also when a click gave the focus", () => {
    obs([row]);
    const grid = screen.getByRole("application", { name: "Nights" });
    vi.spyOn(grid, "matches").mockReturnValue(false);
    fireEvent.focus(grid);
    expect(screen.queryByText("Arrow keys read a night")).toBeNull();
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    expect(screen.getByText("Arrow keys read a night")).toBeInTheDocument();
  });
});

describe("ObsChart: the words of a value", () => {
  it("writes a temperature as a difference with its sign, and sleep as hours and minutes", () => {
    // Arrange
    const temp = {
      ...hrv,
      key: "temp",
      label: "Skin temperature",
      unit: "\u00b0C",
      points: hrv.points.map((p, i) => ({ ...p, v: i === 4 ? 0.34 : -0.26 })),
    } as ObsRow;
    const sleep = {
      ...hrv,
      key: "sleep",
      label: "Sleep",
      unit: "h",
      points: hrv.points.map((p) => ({ ...p, v: 7.1 })),
    } as ObsRow;

    // Act
    obs([temp, sleep]);
    const rows = within(openTable("Nights")).getAllByRole("row");

    // Assert
    expect(cellsOf(rows[2] as HTMLElement)).toEqual(["Fri 27 Nov", "+0.3 \u00b0C", "7 h 06"]);
    expect(cellsOf(rows[3] as HTMLElement)).toEqual(["Thu 26 Nov", "-0.3 \u00b0C", "7 h 06"]);
  });
});

describe("ObsChart: the pointer", () => {
  /** The plot of the first row, 500 px wide from the left edge of the screen: 100 px a night. */
  const cellOf = (container: HTMLElement) => {
    const cell = container.querySelector("[class*='cell']") as HTMLElement;
    vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({ left: 0, width: 500 } as DOMRect);
    return cell;
  };
  const nightRead = () => screen.queryByRole("status")?.firstChild?.textContent;

  it("reads the night under the pointer, and stops when a mouse leaves", () => {
    const { container } = obs([row]);
    const cell = cellOf(container);
    fireEvent.pointerMove(cell, { clientX: 150, pointerType: "mouse" });
    expect(nightRead()).toBe("Tue 24 Nov");
    fireEvent.pointerMove(cell, { clientX: 900, pointerType: "mouse" });
    expect(nightRead()).toBe("Fri 27 Nov");
    fireEvent.pointerLeave(screen.getByRole("application"), { pointerType: "mouse" });
    expect(nightRead()).toBeUndefined();
  });

  it("keeps a night read by touch until a tap somewhere else", () => {
    const { container } = obs([row]);
    fireEvent.pointerDown(cellOf(container), { clientX: 250, pointerType: "touch" });
    fireEvent.pointerLeave(screen.getByRole("application"), { pointerType: "touch" });
    expect(nightRead()).toBe("Wed 25 Nov");
    fireEvent.pointerDown(document.body, { pointerType: "touch" });
    expect(nightRead()).toBeUndefined();
  });

  it("opens the night that is clicked, where the page can open one", () => {
    const onSelect = vi.fn();
    const { container } = render(
      wrap(
        <ObsChart dates={dates} rows={[row]} selected={END} caption="Nights" title="N" onSelect={onSelect} />,
      ),
    );
    fireEvent.click(cellOf(container), { clientX: 50 });
    expect(onSelect).toHaveBeenCalledWith("2026-11-23");
  });
});

describe("ObsChart: a narrow chart", () => {
  it("says the night that is read in the row itself, with no box over the plot", () => {
    // Arrange: narrower than a row with its name beside the plot.
    measuredAt(330);
    const mean = { ...hrv, value: "38 ms", points: hrv.points.map((p) => ({ ...p, line: 38 })) };
    const none = { ...row, key: "none", label: "Breathing rate", value: null, band: null, points: [] };
    obs([row, mean, none]);
    const grid = screen.getByRole("application", { name: "Nights" });
    expect(within(grid).getByText("59 bpm")).not.toHaveAttribute("data-out");
    expect(within(grid).getByText("no data")).toBeInTheDocument();

    // Act: the newest night, which is above the range, then the night before it.
    fireEvent.keyDown(grid, { key: "End" });

    // Assert: the value, the device's number and the state, in words as well as in colour.
    expect(screen.queryByRole("status")).toBeNull();
    expect(within(grid).getByText("59 bpm")).toHaveAttribute("data-out", "true");
    expect(within(grid).getByText("Fitbit Air 63")).toBeInTheDocument();
    expect(within(grid).getByText("Above your range")).toBeInTheDocument();
    // A row with a mean shows the mean, and says so.
    expect(within(grid).getByText("38 ms (7-night)")).toBeInTheDocument();
    expect(screen.getByText(/^Night ending/)).toHaveTextContent("Night ending Fri 27 Nov");

    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    expect(within(grid).getByText("58 bpm")).not.toHaveAttribute("data-out");
    expect(screen.getByText(/^Night ending/)).toHaveTextContent("Night ending Thu 26 Nov");
  });
});

describe("ObsChart: how each range is made", () => {
  it("names each method once, also when two rows share it", () => {
    // Arrange: two rows of the same method, and one of another.
    obs([row, hrv, { ...hrv, key: "x", label: "Breathing rate", method: "breathing" }]);

    // Act
    fireEvent.click(screen.getByRole("button", { name: "How each range is made" }));

    // Assert
    const sheet = screen.getByRole("dialog", { name: "How each range is made" });
    expect(sheet.querySelectorAll("summary")).toHaveLength(2);
    expect(within(sheet).getByText("Breathing rate")).toBeInTheDocument();
  });
});
