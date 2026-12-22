import type { Chart, ObsRow, PlanDay, WeekPlan } from "@dincharya/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addDays, dayMonth, fixed, hm, int, longDate, pubmedUrl, relativeTime, signed } from "../format.ts";
import { WeekStrip } from "../pages/WeekStrip.tsx";
import { ObsChart, sparseLabels } from "./ObsChart.tsx";
import { CardHead, Facts, Failed, Grid, Loading, Page, Panel, Range } from "./Page.tsx";
import { spread, TrendChart } from "./TrendChart.tsx";

const wrap = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
);
const dates = Array.from({ length: 5 }, (_, i) => addDays("2026-11-23", i));

/** Opens the numbers of a chart, which are in a sheet behind a button, and gives the table. */
function openTable(name: string): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: `${name}: show as a table` }));
  return within(screen.getByRole("dialog", { name })).getByRole("table");
}

const row: ObsRow = {
  key: "shr",
  label: "Sleeping heart rate",
  unit: "bpm",
  digits: 0,
  method: "sleepingHr",
  value: "61 bpm",
  band: "Range 54-59 bpm, 28 nights",
  tracker: "Test Band resting 63",
  trackerWhat: "resting heart rate",
  forming: 0,
  concern: 1,
  points: dates.map((d, i) => ({
    date: d,
    v: i === 2 ? null : 55 + i,
    line: null,
    band: [54, 59] as [number, number],
    out: i === 4 ? ("high" as const) : null,
  })),
};
const forming: ObsRow = {
  ...row,
  key: "hrv",
  label: "HRV",
  value: null,
  band: "Range forms in 13 nights",
  tracker: null,
  forming: 13,
  points: dates.map((d) => ({ date: d, v: null, line: null, band: null, out: null })),
};

describe("format", () => {
  it("formats dates, numbers and durations", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(longDate("2026-11-27")).toBe("Friday 27 November");
    expect(dayMonth("2026-11-27")).toBe("27 Nov");
    expect(int(12345.6)).toBe("12,346");
    expect(fixed(7.25, 1)).toBe("7.3");
    expect(signed(-0.5, 1)).toBe("-0.5");
    expect(signed(0.5, 1)).toBe("+0.5");
    expect(hm(446)).toBe("7 h 26");
    expect(hm(45)).toBe("45 min");
  });

  it("describes how long ago a sync finished", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    expect(relativeTime(now / 1000 - 20, 0, now)).toBe("just now");
    expect(relativeTime(now / 1000 - 600, 0, now)).toBe("10 min ago");
    expect(relativeTime(now / 1000 - 7200, 0, now)).toBe("at 10:00");
    expect(relativeTime(now / 1000 - 3 * 86_400, 0, now)).toBe("24 Nov 12:00");
  });

  it("links references", () => {
    expect(pubmedUrl("PMID 123")).toBe("https://pubmed.ncbi.nlm.nih.gov/123/");
    expect(pubmedUrl("DOI 10.1/x")).toBe("https://doi.org/10.1/x");
    expect(pubmedUrl("https://nice.org.uk/x")).toBe("https://nice.org.uk/x");
    expect(pubmedUrl("a book")).toBeNull();
  });
});

describe("ObsChart", () => {
  it("shows each row's value and range, and says when a range is still forming", () => {
    render(
      wrap(
        <ObsChart
          dates={dates}
          rows={[row, forming]}
          selected={dates[4] as string}
          caption="Nights"
          title="Your nights"
        />,
      ),
    );
    expect(screen.getByRole("heading", { name: "Your nights" })).toBeInTheDocument();
    expect(screen.getByText("61 bpm")).toBeInTheDocument();
    expect(screen.getByText("Range 54-59 bpm, 28 nights")).toBeInTheDocument();
    expect(screen.getByText("Test Band resting 63")).toBeInTheDocument();
    expect(screen.getByText("Range forms in 13 nights")).toBeInTheDocument();
    expect(screen.getByText("no data")).toBeInTheDocument();
    // The ranges stand again in the first row of the table.
    const table = within(openTable("Nights"));
    expect(table.getByText("Range 54-59 bpm, 28 nights")).toBeInTheDocument();
    expect(table.getByText("Range forms in 13 nights")).toBeInTheDocument();
  });

  it("reads a night with the arrow keys and opens it with Enter", () => {
    const onSelect = vi.fn();
    render(
      wrap(
        <ObsChart
          dates={dates}
          rows={[row]}
          selected={dates[4] as string}
          caption="Nights"
          title="Your nights"
          onSelect={onSelect}
        />,
      ),
    );
    const grid = screen.getByRole("application", { name: "Nights" });
    fireEvent.keyDown(grid, { key: "ArrowLeft" });
    const readout = screen.getByRole("status");
    expect(within(readout).getByText("Thu 26 Nov")).toBeInTheDocument();
    expect(within(readout).getByText("58 bpm")).toBeInTheDocument();
    fireEvent.keyDown(grid, { key: "Home" });
    expect(within(screen.getByRole("status")).getByText("Mon 23 Nov")).toBeInTheDocument();
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("2026-11-23");
    fireEvent.keyDown(grid, { key: "Escape" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("draws the tracker's number as a ring per night and explains it in the legend", () => {
    const { container } = render(
      wrap(
        <ObsChart
          dates={dates}
          rows={[
            {
              ...row,
              points: row.points.map((p, i) => ({
                ...p,
                t: i === 1 ? null : 63,
                tBy: i === 4 ? "Test Band" : "Old Watch",
              })),
            },
          ]}
          selected={dates[4] as string}
          caption="Nights"
          title="Your nights"
        />,
      ),
    );
    // Four nights carry a device number of 63. Three also have a portal value far from it: a ring on a stem.
    expect(container.querySelectorAll('[class*="ring"]')).toHaveLength(4);
    expect(container.querySelectorAll('[class*="stem"]')).toHaveLength(3);
    expect(container.querySelectorAll('[class*="ringAround"]')).toHaveLength(0);
    expect(
      screen.getByText("Your tracker's own resting heart rate, a ring round the dot when the two agree"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/7-night mean/)).toBeNull();
    const grid = screen.getByRole("application", { name: "Nights" });
    expect(grid).toHaveAccessibleDescription(/Left and right arrow keys read one night at a time/);
    fireEvent.keyDown(grid, { key: "End" });
    const readout = screen.getByRole("status");
    expect(readout).toHaveAttribute("data-side", "left");
    // Each night names the device that gave its number, which need not be the newest one.
    expect(within(readout).getByText("Test Band, resting heart rate")).toBeInTheDocument();
    fireEvent.keyDown(grid, { key: "Home" });
    expect(within(screen.getByRole("status")).getByText("Old Watch, resting heart rate")).toBeInTheDocument();
  });

  it("draws one ring round the dot when the device and the portal agree", () => {
    const { container } = render(
      wrap(
        <ObsChart
          dates={dates}
          rows={[{ ...row, points: row.points.map((p) => ({ ...p, t: p.v === null ? null : p.v + 0.4 })) }]}
          selected={dates[4] as string}
          caption="Nights"
          title="Your nights"
        />,
      ),
    );
    expect(container.querySelectorAll('[class*="ringAround"]')).toHaveLength(4);
    expect(container.querySelectorAll('[class*="stem"]')).toHaveLength(0);
  });

  it("puts the warning on the 7-night mean when that is what is judged", () => {
    const hrv: ObsRow = {
      ...row,
      key: "hrv",
      label: "HRV",
      unit: "ms",
      nights: "context",
      tracker: null,
      points: dates.map((d, i) => ({
        date: d,
        v: 40 + i,
        line: 38,
        band: [39, 45] as [number, number],
        out: i === 4 ? ("low" as const) : null,
      })),
    };
    const { container } = render(
      wrap(
        <ObsChart
          dates={dates}
          rows={[hrv]}
          selected={dates[4] as string}
          caption="Nights"
          title="Your nights"
        />,
      ),
    );
    // Five context dots for the nights, and one warning mark, which sits on the mean.
    expect(container.querySelectorAll('[class*="dotContext"]')).toHaveLength(5);
    expect(container.querySelectorAll('[class*="dotOut"]')).toHaveLength(1);
    expect(screen.getByText("7-night mean: this is judged")).toBeInTheDocument();
    expect(screen.getByText("Single night, for context")).toBeInTheDocument();
    const table = openTable("Nights");
    expect(within(table).getByText("44 ms; 7-night mean 38 ms; below your range")).toBeInTheDocument();
    expect(within(table).getByText("Your range now")).toBeInTheDocument();
  });

  it("switches to a tracker line and sparse dates when there are many nights", () => {
    const many = Array.from({ length: 90 }, (_, i) => addDays("2026-08-30", i));
    const { container } = render(
      wrap(
        <ObsChart
          dates={many}
          rows={[
            {
              ...row,
              points: many.map((d, i) => ({
                date: d,
                v: 56,
                line: null,
                band: null,
                out: null,
                t: i % 9 ? 57 : null,
              })),
            },
          ]}
          selected={many[89] as string}
          caption="Nights"
          title="Your nights"
        />,
      ),
    );
    expect(container.querySelectorAll('[class*="ring"]')).toHaveLength(0);
    expect(container.querySelectorAll('polyline[class*="trackerLine"]').length).toBeGreaterThan(1);
    expect(screen.getByText("Sept")).toBeInTheDocument();
    expect(screen.getByText("Your tracker's own resting heart rate")).toBeInTheDocument();
    expect(screen.queryByText("Outside your range")).toBeNull();
  });

  it("thins date labels so that none collide", () => {
    const many = Array.from({ length: 21 }, (_, i) => addDays("2026-08-28", i));
    const labels = sparseLabels(many, 4);
    // 31 Aug is a Monday, one column before 1 Sept: the month wins and the Monday is dropped.
    expect(labels[3]).toBe("");
    expect(labels[4]).toBe("Sept");
    expect(labels[10]).toBe("7");
    expect(labels[17]).toBe("14");
    expect(labels.filter(Boolean)).toHaveLength(3);
  });

  it("offers the same data as a table", () => {
    render(
      wrap(
        <ObsChart
          dates={dates}
          rows={[row]}
          selected={dates[4] as string}
          caption="Nights"
          title="Your nights"
        />,
      ),
    );
    // Assert: the page holds no table until it is asked for.
    expect(screen.queryByRole("table")).toBeNull();
    const table = openTable("Nights");
    // A header row, the range row, and one row per night.
    expect(within(table).getAllByRole("row")).toHaveLength(7);
    expect(within(table).getByText("59 bpm; above your range")).toBeInTheDocument();
    expect(within(table).getByText("Range 54-59 bpm, 28 nights")).toBeInTheDocument();
  });
});

describe("TrendChart", () => {
  const chart: Chart = {
    id: "w",
    title: "Weight",
    unit: "kg",
    digits: 1,
    series: [
      { name: "Weigh-in", kind: "dots", tone: "mute", data: dates.map((d, i) => [d, 75 - i * 0.2]) },
      { name: "Trend", kind: "line", tone: "ink", data: dates.map((d, i) => [d, 75 - i * 0.1]) },
    ],
    refs: [{ label: "Goal 65", v: 65 }],
    note: "Judge the trend.",
  };

  it("draws the series with a legend, a reference line and a table", () => {
    render(wrap(<TrendChart chart={chart} days={30} end={dates[4] as string} />));
    expect(screen.getByRole("heading", { name: "Weight" })).toBeInTheDocument();
    expect(screen.getByText("Goal 65")).toBeInTheDocument();
    expect(screen.getByText("Judge the trend.")).toBeInTheDocument();
    expect(screen.getAllByText("Trend").length).toBeGreaterThan(0);
    expect(screen.getAllByText("74.6").length).toBeGreaterThan(0);
  });

  it("reads values by day from the keyboard", () => {
    render(wrap(<TrendChart chart={chart} days={30} end={dates[4] as string} />));
    fireEvent.keyDown(screen.getByRole("img", { name: "Weight" }), { key: "End" });
    const tip = screen.getByRole("status");
    expect(within(tip).getByText("Fri 27 Nov")).toBeInTheDocument();
    expect(within(tip).getByText("74.2 kg")).toBeInTheDocument();
  });

  it("names a reference in the legend when its label would sit on bars", () => {
    const bars: Chart = {
      ...chart,
      series: [{ name: "Night", kind: "bars", tone: "s1", data: dates.map((d, i) => [d, 6 + i * 0.3]) }],
      refs: [{ label: "Need 8 h", v: 8 }],
    };
    const { container } = render(wrap(<TrendChart chart={bars} days={30} end={dates[4] as string} />));
    const legend = container.querySelector('[class*="legend"]');
    expect(legend).toHaveTextContent("Need 8 h");
    // The rule is still drawn; only its label has left the plot.
    expect(container.querySelector("svg text[class*='refLabel']")).toBeNull();
  });

  it("labels each person's line with the person's name, and keeps close labels apart", () => {
    const two: Chart = {
      id: "score",
      title: "Headroom",
      unit: "",
      digits: 0,
      series: [
        { name: "Alex", kind: "line", tone: "p1", data: dates.map((d, i) => [d, 60 + i]) },
        { name: "Maya", kind: "line", tone: "p2", data: dates.map((d, i) => [d, 61 + i]) },
      ],
    };
    const { container } = render(wrap(<TrendChart chart={two} days={30} end={dates[4] as string} />));
    // The name tells the lines apart; the colour only repeats it, as a dot at the line's end.
    const ends = [...container.querySelectorAll("svg text[class*='endLabel']")];
    expect(ends.map((e) => e.textContent)).toEqual(["Alex 64", "Maya 65"]);
    expect([...container.querySelectorAll("svg g > circle")].map((d) => d.getAttribute("fill"))).toEqual([
      "var(--p1)",
      "var(--p2)",
    ]);
    const ys = ends.map((e) => Number(e.getAttribute("y")));
    expect(Math.abs((ys[0] as number) - (ys[1] as number))).toBeGreaterThanOrEqual(13);
    expect(screen.getAllByText("Maya").length).toBeGreaterThan(0);
    // Labels already apart stay where they are; close ones are pushed down in order.
    expect(spread([10, 40])).toEqual([10, 40]);
    expect(spread([20, 18, 19])).toEqual([44, 18, 31]);
  });

  it("fits the axis to the values and a near reference line when asked, and never under the least span", () => {
    // Arrange: the y ticks are the tick labels that are plain numbers; the others are dates.
    const yTicks = (container: HTMLElement) =>
      [...container.querySelectorAll("svg text[class*='tick']")]
        .map((t) => t.textContent ?? "")
        .filter((t) => /^\d+(\.\d+)?$/.test(t));
    const trend = dates.map((d, i) => [d, 75 - i * 0.45] as [string, number]);
    const cut: Chart = {
      ...chart,
      series: [{ name: "Trend", kind: "line", tone: "ink", data: trend }],
      refs: [{ label: "Goal 72 kg", v: 72 }],
    };
    const flat: Chart = {
      ...chart,
      series: [{ name: "Trend", kind: "line", tone: "ink", data: dates.map((d, i) => [d, 73 + i * 0.075]) }],
      refs: [],
    };

    // Act: the same chart rounded outward, then fitted; and a nearly flat one, fitted.
    const round = render(wrap(<TrendChart chart={cut} days={30} end={dates[4] as string} />));
    const fitted = render(wrap(<TrendChart chart={cut} days={30} end={dates[4] as string} fit={2} />));
    const least = render(wrap(<TrendChart chart={flat} days={30} end={dates[4] as string} fit={2} />));

    // Assert: values of 73.2 to 75 with a goal at 72 are rounded out to 71-76, and fitted to 72-75.
    expect(yTicks(round.container)).toEqual(["71", "72", "73", "74", "75", "76"]);
    expect(yTicks(fitted.container)).toEqual(["72", "73", "74", "75"]);
    expect(fitted.container.querySelector("[data-ref='on']")).not.toBeNull();
    // A change of 0.3 kg does not fill the plot: the axis still shows 2 kg.
    expect(yTicks(least.container)).toEqual(["72.5", "73.0", "73.5", "74.0"]);
  });

  it("keeps a far reference off a fitted axis and names it at the edge it lies beyond", () => {
    // Arrange: values of 73.2 to 75; a goal 9 kg below them and a limit 9 kg above.
    const yTicks = (container: HTMLElement) =>
      [...container.querySelectorAll("svg text[class*='tick']")]
        .map((t) => t.textContent ?? "")
        .filter((t) => /^\d+(\.\d+)?$/.test(t));
    const far: Chart = {
      ...chart,
      series: [{ name: "Trend", kind: "line", tone: "ink", data: dates.map((d, i) => [d, 75 - i * 0.45]) }],
      refs: [
        { label: "Goal 64 kg", v: 64 },
        { label: "Limit 84 kg", v: 84 },
      ],
    };

    // Act
    const fitted = render(wrap(<TrendChart chart={far} days={30} end={dates[4] as string} fit={2} />));
    const round = render(wrap(<TrendChart chart={far} days={30} end={dates[4] as string} />));

    // Assert: the axis keeps to the values, so a change of 1.8 kg fills the plot.
    expect(yTicks(fitted.container)).toEqual(["73.5", "74.0", "74.5", "75.0"]);
    // Each far reference has a label at its edge and no line across the plot.
    const below = fitted.container.querySelector("[data-ref='below']");
    const above = fitted.container.querySelector("[data-ref='above']");
    expect(below?.textContent).toBe("Goal 64 kg");
    expect(above?.textContent).toBe("Limit 84 kg");
    expect(below?.querySelector("line")).toBeNull();
    expect(below?.querySelector("path")).not.toBeNull();
    expect(fitted.container.querySelector("[data-ref='on']")).toBeNull();
    // The chart's description for a screen reader says where each one lies.
    const told = fitted.container.querySelector("p.visually-hidden")?.textContent ?? "";
    expect(told).toContain("Goal 64 kg lies below this chart.");
    expect(told).toContain("Limit 84 kg lies above this chart.");
    expect(round.container.querySelector("p.visually-hidden")?.textContent).not.toContain("lies");
    // A chart that is not fitted draws every reference as a line.
    expect(round.container.querySelectorAll("[data-ref='on']")).toHaveLength(2);
  });

  it("draws two values of one series on the same day without a React key clash", () => {
    // Arrange: two body scans on one day, as dots and as bars.
    const day = dates[2] as string;
    const twice: Chart = {
      ...chart,
      series: [
        {
          name: "Scan",
          kind: "dots",
          tone: "ink",
          data: [
            [day, 24.2],
            [day, 22.9],
          ],
        },
        {
          name: "Count",
          kind: "bars",
          tone: "s1",
          data: [
            [day, 3],
            [day, 4],
          ],
        },
      ],
      refs: [],
    };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    // Act
    const { container } = render(wrap(<TrendChart chart={twice} days={30} end={dates[4] as string} />));

    // Assert: both dots are drawn and React reports no duplicate key.
    expect(container.querySelectorAll("svg circle")).toHaveLength(2);
    expect(errors.mock.calls.filter((c) => String(c[0]).includes("same key"))).toHaveLength(0);
    errors.mockRestore();
  });

  it("breaks a joined line over a gap longer than the chart's gap, and draws a lone value as a dot", () => {
    // Arrange: three days in a row, 10 days of nothing, then one day.
    const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-13"];
    const gappy: Chart = {
      ...chart,
      series: [{ name: "Trend", kind: "line", tone: "ink", connect: true, data: days.map((d) => [d, 74]) }],
      refs: [],
    };
    // The line itself is a stroke; the wash under it is a path of its own, filled.
    const line = (container: HTMLElement) =>
      container.querySelector("svg g > path[stroke]")?.getAttribute("d") ?? "";
    const washes = (container: HTMLElement) =>
      container.querySelectorAll("svg g > path[fill^='url(']").length;

    // Act
    const joined = render(wrap(<TrendChart chart={gappy} days={30} end="2026-11-14" />));
    const broken = render(wrap(<TrendChart chart={gappy} days={30} end="2026-11-14" gapDays={7} />));

    // Assert: without a gap length the line runs across; with one it stops and starts again.
    expect(line(joined.container).match(/M/g)).toHaveLength(1);
    expect(line(broken.container).match(/M/g)).toHaveLength(2);
    expect(line(broken.container).match(/L/g)).toHaveLength(2);
    // The value after the gap stands alone, so it is a dot.
    expect(broken.container.querySelectorAll("svg g > circle")).toHaveLength(1);
    expect(joined.container.querySelectorAll("svg g > circle")).toHaveLength(0);
    // The wash is under the part that is a line, never across the gap to a value that stands alone.
    expect(washes(joined.container)).toBe(1);
    expect(washes(broken.container)).toBe(1);
    const wash = broken.container.querySelector("svg g > path[fill^='url(']")?.getAttribute("d") ?? "";
    expect(wash.match(/L/g)).toHaveLength(4);
  });

  it("says when there is nothing to show", () => {
    render(
      wrap(
        <TrendChart
          chart={{ ...chart, series: [{ name: "x", kind: "line", tone: "ink", data: [] }] }}
          days={30}
          end={dates[4] as string}
        />,
      ),
    );
    expect(screen.getByText("No data yet.")).toBeInTheDocument();
    render(wrap(<TrendChart chart={chart} days={2} end="2026-12-30" />));
    expect(screen.getByText("No data in this range.")).toBeInTheDocument();
  });
});

describe("WeekStrip", () => {
  const WORD = { done: "Done", missed: "Missed", due: "Due today", planned: "Planned", rest: "Rest" };
  const day = (
    date: string,
    planned: PlanDay["planned"],
    status: PlanDay["status"],
    done: PlanDay["done"] = [],
    extra: PlanDay["extra"] = [],
  ): PlanDay => ({ date, planned, done, status, word: WORD[status], extra });
  const plan: WeekPlan = {
    week: "2026-11-23",
    planned: { gym: 3, run: 1, optionalRun: 0 },
    done: { gym: 1, run: 0, other: 0 },
    missed: { gym: 1, run: 0 },
    days: [
      day("2026-11-23", "gym", "done", ["strength"]),
      day("2026-11-24", "gym", "missed"),
      day("2026-11-25", "rest", "rest"),
      day("2026-11-26", "run", "due"),
      day("2026-11-27", "gym", "planned"),
    ],
  };

  /** The word of a day, when it is one that the eye sees too; other words are for a screen reader only. */
  const seen = (item: HTMLElement, word: string) =>
    !within(item).getAllByText(word).at(-1)?.classList.contains("visually-hidden");

  it("marks sessions done, missed and due today with the plan's own status words", () => {
    render(<WeekStrip plan={plan} today="2026-11-26" />);
    const [mon, tue, wed, thu, fri] = screen.getAllByRole("listitem") as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect(mon).toHaveAttribute("data-status", "done");
    expect(seen(mon, "Done")).toBe(true);
    expect(tue).toHaveAttribute("data-status", "missed");
    expect(seen(tue, "Missed")).toBe(true);
    expect(thu).toHaveAttribute("data-status", "due");
    expect(seen(thu, "Due today")).toBe(true);
    // A rest day and a day still to come say so to a screen reader only: the badge shows it.
    expect(within(wed).getAllByText("Rest")).toHaveLength(1);
    expect(seen(fri, "Planned")).toBe(false);
    // Only the day that is today is marked as it, and only a later day as still to come.
    expect(screen.getAllByRole("listitem").map((x) => x.hasAttribute("data-today"))).toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
    expect(screen.getAllByRole("listitem").map((x) => x.hasAttribute("data-future"))).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it("puts a mark on a session that is done or missed, and none on another", () => {
    // Colour alone would not tell a done session from a missed one: each has a mark of its own.
    render(<WeekStrip plan={plan} today="2026-11-26" />);
    const marks = screen.getAllByRole("listitem").map((x) => x.querySelectorAll("i svg").length);
    expect(marks).toEqual([1, 1, 0, 0, 0]);
  });

  it("names the planned session of every day", () => {
    const every = { ...plan, days: [...plan.days, day("2026-11-28", "optional-run", "planned")] };
    render(<WeekStrip plan={every} today="2026-11-26" />);
    const items = screen.getAllByRole("listitem");
    const names = ["Gym", "Gym", "Rest", "Run", "Gym", "Easy run"];
    names.forEach((n, i) => {
      expect(within(items[i] as HTMLElement).getAllByText(n).length).toBeGreaterThan(0);
    });
    expect(items[5]).toHaveAttribute("data-optional", "true");
    expect(items[3]).not.toHaveAttribute("data-optional");
  });

  it("shows a gym day with only walks as missed, and names the walks beside it", () => {
    // Arrange: three walks on a gym day that has passed.
    const walks = {
      ...plan,
      days: [day("2026-11-24", "gym", "missed", ["walk", "walk", "walk"], [{ cls: "walk", n: 3 }])],
    };

    // Act
    render(<WeekStrip plan={walks} today="2026-11-26" />);

    // Assert: the day is missed; the walks are named with their count and never as "done".
    const li = screen.getByRole("listitem");
    expect(li).toHaveAttribute("data-status", "missed");
    expect(seen(li, "Missed")).toBe(true);
    expect(within(li).getByTitle("Walk (3)")).toHaveTextContent(/^Walk\s*3$/);
    expect(within(li).queryByText(/done/i)).toBeNull();
  });

  it("shows the other sessions of a day, one for each kind", () => {
    const busy = {
      ...plan,
      days: [
        day("2026-11-23", "gym", "done", ["walk", "strength", "walk"], [{ cls: "walk", n: 2 }]),
        day(
          "2026-11-25",
          "rest",
          "rest",
          ["strength", "run"],
          [
            { cls: "strength", n: 1 },
            { cls: "run", n: 1 },
          ],
        ),
      ],
    };
    render(<WeekStrip plan={busy} today="2026-11-26" />);
    const [gym, rest] = screen.getAllByRole("listitem") as [HTMLElement, HTMLElement];
    expect(gym).toHaveAttribute("data-status", "done");
    expect(within(gym).getByTitle("Walk (2)")).toBeInTheDocument();
    // A session on a rest day is named; it is not a "done" of the plan. One of a kind has no count.
    expect(rest).toHaveAttribute("data-status", "rest");
    expect(within(rest).getByTitle("Strength")).toHaveTextContent(/^Strength$/);
    expect(within(rest).getByTitle("Run")).toHaveTextContent(/^Run$/);
    expect(within(rest).queryByText("Done")).toBeNull();
  });
});

describe("a fact with nothing to show", () => {
  it("says what is missing, or gives the way to add it", () => {
    render(
      <Facts
        items={[
          { label: "Rate", value: null, pending: "Needs 8 more weigh-ins" },
          {
            label: "Waist to height",
            value: null,
            pending: <a href="/record#measure">Add a tape measurement</a>,
          },
          { label: "Steps", value: null },
        ]}
      />,
    );
    expect(screen.getByText("Needs 8 more weigh-ins")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add a tape measurement" })).toHaveAttribute(
      "href",
      "/record#measure",
    );
    expect(screen.getByText("No data yet")).toBeInTheDocument();
  });
});

describe("page pieces", () => {
  it("renders facts, skips empty ones, and switches the range", () => {
    const onChange = vi.fn();
    render(
      <>
        <Facts
          items={[
            { label: "Steps", value: "9,000", sub: "Goal 10,000" },
            null,
            { label: "HRV", value: null, pending: "Needs 13 more nights" },
            { label: "Weight", value: null },
          ]}
        />
        <Range value={30} onChange={onChange} />
      </>,
    );
    expect(screen.getByText("9,000")).toBeInTheDocument();
    expect(screen.getByText("Needs 13 more nights")).toBeInTheDocument();
    expect(screen.getByText("No data yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "90 days" }));
    expect(onChange).toHaveBeenCalledWith(90);
  });

  it("shows an error with a retry", () => {
    const retry = vi.fn();
    render(<Failed error={new Error("Server is not running")} retry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Server is not running");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalled();
  });

  it("keeps the technical text of a failure behind Details", () => {
    render(<Failed error={new Error("Request failed (500)")} retry={() => {}} />);
    expect(screen.getByRole("heading", { name: "The page could not be loaded." })).toBeInTheDocument();
    expect(screen.getByText("Details").closest("details")).not.toHaveAttribute("open");
    expect(screen.getByText("Details").closest("details")).toHaveTextContent("Request failed (500)");
  });

  it("gives a page one title that can take the focus, with its lead and its controls", () => {
    render(
      <Page title="Sleep" lead="Seven good nights." controls={<Range value={30} onChange={() => {}} />}>
        <p>The rest</p>
      </Page>,
    );
    // The title takes the focus after a route change, and is not a tab stop.
    expect(screen.getByRole("heading", { level: 1, name: "Sleep" })).toHaveAttribute("tabindex", "-1");
    expect(screen.getByText("Seven good nights.")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Date range" })).toBeInTheDocument();
    expect(screen.getByText("The rest")).toBeInTheDocument();
  });

  it("colours a fact only when the engine says that it is outside or that it meets the target", () => {
    render(
      <Facts
        items={[
          { label: "Sleep", value: "5 h 40", tone: "out" },
          { label: "Steps", value: "11,000", tone: "good" },
          { label: "Weight", value: "70 kg", tone: "ink" },
          { label: "HRV", value: "44 ms", info: <button type="button">How this is made</button> },
        ]}
      />,
    );
    expect(screen.getByText("5 h 40")).toHaveAttribute("data-tone", "out");
    expect(screen.getByText("11,000")).toHaveAttribute("data-tone", "good");
    expect(screen.getByText("70 kg")).not.toHaveAttribute("data-tone");
    expect(screen.getByText("44 ms")).not.toHaveAttribute("data-tone");
    // The method note of a number stands with its label.
    const label = screen.getByText("HRV", { selector: "dt" });
    expect(within(label).getByRole("button", { name: "How this is made" })).toBeInTheDocument();
  });

  it("heads a card with its name, what it covers, and its controls only where it has some", () => {
    const { rerender } = render(<CardHead title="Weight" note="6 months" />);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Weight6 months");
    expect(screen.queryByRole("button")).toBeNull();
    rerender(
      <CardHead title="Weight">
        <button type="button">Add</button>
      </CardHead>,
    );
    expect(screen.getByRole("heading", { name: "Weight" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
  });

  it("marks the first card of a page, which the tile on Today grows into", () => {
    const { container } = render(
      <Grid cols={3}>
        <Panel title="Last night" hero id="night">
          First
        </Panel>
        <Panel title="By weekday">Second</Panel>
      </Grid>,
    );
    const heroes = container.querySelectorAll("section[data-hero]");
    expect(heroes).toHaveLength(1);
    expect(heroes[0]).toHaveTextContent("Last night");
    expect(heroes[0]).toHaveAttribute("id", "night");
  });

  it("says that a page is loading", () => {
    render(<Loading />);
    expect(screen.getByRole("status", { name: "Loading" })).toHaveAttribute("aria-busy", "true");
  });
});
