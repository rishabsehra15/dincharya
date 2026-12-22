import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { bodyView, fullRate, signal } from "./fixtures.ts";
import { cells, fact, isBefore, open, panel, reset, SURFACES, sheet } from "./testing.ts";

afterEach(reset);

type Over = Parameters<typeof bodyView>[0];

/** The Body page of this view, and the card of the weight. */
async function openBody(over: Over = {}) {
  const app = open("/body", { body: bodyView(over) });
  await screen.findByRole("heading", { level: 1, name: "Body" });
  return { ...app, weight: await panel("Weight") };
}

describe("Body: the weight that opens the page", () => {
  it.each(SURFACES)(
    "opens on the %s with the trend, the last weigh-in and the way to the goal",
    async (on) => {
      // Arrange and act
      open("/body", { body: bodyView() }, { on });
      const weight = await panel("Weight");

      // Assert: the lead is the view's answer; the card comes before the scan.
      expect(
        screen.getByText("Losing 0.50 kg a week, inside your target. Provisional: 7 of 14 weigh-ins so far."),
      ).toBeInTheDocument();
      const trend = weight.getByText("81.1", { selector: "p" });
      expect(weight.getByText("Last weigh-in 80.3 kg, 1 Dec")).toBeInTheDocument();
      expect(weight.getByRole("img", { name: "2% of the way from 81.3 kg to 71-72 kg" })).toBeInTheDocument();
      expect(isBefore(trend, screen.getByText("Composition"))).toBe(true);
    },
  );

  it("says the weigh-in count once, and shows a provisional rate marked, without colour or goal date", async () => {
    // Arrange and act
    const { weight } = await openBody();

    // Assert: the count stands in one place on the page, in the lead the view gives.
    expect(screen.getAllByText(/weigh-ins/)).toHaveLength(1);
    // The rate: marked, and without a state colour.
    const rate = fact("Rate", weight);
    expect(rate.getByText("-0.50 kg a week")).not.toHaveAttribute("data-tone");
    expect(rate.getByText("Provisional")).toBeInTheDocument();
    // Its interval, then the target in the unit of the rate and the verdict in words.
    expect(
      weight.getByText("Between -0.81 and -0.19. Target 0.41 to 0.81 kg a week, inside target."),
    ).toBeInTheDocument();
    // The goal: how far it is, as a number, and no date from a provisional rate.
    expect(fact("Goal", weight).getByText("9.1 kg to go")).not.toHaveAttribute("data-tone");
    expect(weight.queryByText(/20\d\d/)).toBeNull();
    // Nothing else says that a rate is still to come, and no target is given in percent.
    expect(screen.queryByText(/needs a (weight|weekly) rate/i)).toBeNull();
    expect(screen.queryByText("Energy to hold weight")).toBeNull();
    expect(weight.queryByText(/\d%/)).toBeNull();
  });

  it("shows the full rate in the colour of its verdict, with the goal date and the energy that holds it", async () => {
    // Arrange and act: the full rule is met and the whole interval is inside the target.
    const { weight } = await openBody({
      weight: fullRate,
      bmi: { value: 22.13, band: "healthy", healthy: [18.5, 23] },
    });

    // Assert
    expect(screen.getByText("Losing 0.62 kg a week, inside your target.")).toBeInTheDocument();
    const rate = fact("Rate", weight);
    expect(rate.getByText("-0.62 kg a week")).toHaveAttribute("data-tone", "good");
    expect(rate.getByText("inside target")).toBeInTheDocument();
    expect(rate.queryByText("Provisional")).toBeNull();
    expect(
      weight.getByText(
        "Between -0.67 and -0.57, from 28 weigh-ins. Target 0.35 to 0.71 kg a week, inside target.",
      ),
    ).toBeInTheDocument();
    expect(
      fact("Goal", weight).getByText("About 14 Mar 2027, between 1 Mar 2027 and 2 Apr 2027"),
    ).toBeInTheDocument();
    const energy = fact("Energy to hold weight");
    expect(energy.getByText("2,630")).toBeInTheDocument();
    expect(energy.getByText("kcal a day, likely 2,580 to 2,690")).toBeInTheDocument();
    // A healthy index needs no range beside it.
    expect(fact("BMI").getByText("Healthy")).toBeInTheDocument();
  });

  it("colours a rate that is faster than the target in orange", async () => {
    const { weight } = await openBody({
      weight: {
        ...fullRate,
        full: { value: "-1.05 kg a week", interval: "Between -1.10 and -1.00" },
        pace: { where: "too fast", sure: true },
        verdict: { where: "too fast", text: "faster than target", tone: "out" },
        lead: "Losing 1.05 kg a week, faster than your target.",
      },
    });
    expect(screen.getByText("Losing 1.05 kg a week, faster than your target.")).toBeInTheDocument();
    expect(fact("Rate", weight).getByText("-1.05 kg a week")).toHaveAttribute("data-tone", "out");
    expect(fact("Rate", weight).getByText("faster than target")).toBeInTheDocument();
  });

  it("gives a rate without a loss target no colour, and says why there is none", async () => {
    // Arrange and act: the goal is reached.
    const { weight } = await openBody({
      weight: {
        ...fullRate,
        full: { value: "-0.20 kg a week", interval: "Between -0.30 and -0.10" },
        goal: {
          low: 60,
          high: 81.5,
          label: "",
          text: "60-81.5 kg",
          way: { edge: 81.5, kg: 0, text: "Goal reached", tone: "good" },
        },
        aim: "reached",
        target: null,
        pace: null,
        verdict: null,
        paceNote: "Between -0.30 and -0.10, from 28 weigh-ins. No loss target: the goal is reached.",
        lead: "Goal reached. Losing 0.20 kg a week.",
        projection: null,
      },
    });

    // Assert
    expect(fact("Rate", weight).getByText("-0.20 kg a week")).not.toHaveAttribute("data-tone");
    expect(weight.getByText(/No loss target: the goal is reached\.$/)).toBeInTheDocument();
    expect(fact("Goal", weight).getByText("Goal reached")).toHaveAttribute("data-tone", "good");
    // A goal above the first weigh-in shown has no way to draw.
    expect(weight.queryByRole("img", { name: /of the way/ })).toBeNull();
  });

  it("gives only the earliest goal date when the slow end of the rate is no loss", async () => {
    const { weight } = await openBody({
      weight: {
        ...fullRate,
        verdict: { where: "slow", text: "likely slower than target", tone: "mute" },
        lead: "Losing 0.30 kg a week, likely slower than your target. The direction is not clear yet.",
        projection: { central: "2027-06-01", fast: "2027-03-01", slow: null },
      },
    });
    expect(screen.getByText(/The direction is not clear yet\.$/)).toBeInTheDocument();
    expect(
      fact("Goal", weight).getByText("About 1 Jun 2027, 1 Mar 2027 at the earliest"),
    ).toBeInTheDocument();
  });

  it("gives no goal date for a rate that is no loss", async () => {
    const { weight } = await openBody({
      weight: { ...fullRate, projection: { central: null, fast: null, slow: null } },
    });
    expect(fact("Goal", weight).getByText("9.1 kg to go")).toBeInTheDocument();
    expect(weight.queryByText(/^About /)).toBeNull();
  });

  it("puts the count in the lead when there is no rate at all, with the target and no cell for a rate", async () => {
    // Arrange and act: 4 weigh-ins, too few for any rate.
    const { weight } = await openBody({
      weight: {
        weighIns28: 4,
        provisional: null,
        verdict: null,
        paceNote: "Target 0.41 to 0.80 kg a week",
        lead: "Weigh in each morning: 4 of 14 weigh-ins so far for a weekly rate.",
        state: signal("forming", "mute", null, "4 of 14 weigh-ins so far"),
      },
    });

    // Assert
    expect(
      screen.getByText("Weigh in each morning: 4 of 14 weigh-ins so far for a weekly rate."),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/weigh-ins/)).toHaveLength(1);
    expect(weight.queryByText("Rate")).toBeNull();
    expect(weight.queryByText("Provisional")).toBeNull();
    expect(weight.getByText("Target 0.41 to 0.80 kg a week")).toBeInTheDocument();
  });

  it("shows a dash and says that there is no weigh-in for a person without one", async () => {
    // Arrange and act: no weigh-in, so no trend, no way to the goal, no index and no charts.
    const { weight } = await openBody({
      weight: {
        trend: null,
        latest: null,
        latestDate: null,
        weighIns28: 0,
        provisional: null,
        aim: "none",
        target: null,
        verdict: null,
        paceNote: null,
        lead: "Weigh in each morning: 0 of 14 weigh-ins so far for a weekly rate.",
        state: signal("forming", "mute", null, "0 of 14 weigh-ins so far"),
        goal: { low: 71, high: 72, label: "", text: "71-72 kg", way: null },
      },
      bmi: null,
      charts: [],
      scans: [],
    });

    // Assert
    expect(weight.getByText("-")).toBeInTheDocument();
    expect(weight.getByText("No weigh-ins yet")).toBeInTheDocument();
    expect(weight.queryByRole("img")).toBeNull();
    expect(weight.queryByRole("term")).toBeNull();
    expect(screen.queryByText("BMI")).toBeNull();
  });

  it("draws the weight chart with a fitted axis, a far goal named at the edge and a line that breaks over a gap", async () => {
    // Arrange and act
    const { weight } = await openBody();
    const svg = weight.getByRole("img", { name: /^Weigh-ins and trend/ });

    // Assert: the goal, 9 kg under the weigh-ins, is named at the bottom edge; no line, no band.
    const goal = within(svg).getByText("Goal 71-72 kg").closest("g");
    expect(goal).toHaveAttribute("data-ref", "below");
    expect(goal?.querySelector("line")).toBeNull();
    expect(svg.querySelector("rect")).toBeNull();
    // The axis holds the weigh-ins only: every tick lies within a kilogram or two of them.
    const ticks = [...svg.querySelectorAll("text[class*='tick']")]
      .map((t) => t.textContent ?? "")
      .filter((t) => /^\d+(\.\d+)?$/.test(t))
      .map(Number);
    expect(ticks.length).toBeGreaterThan(2);
    expect(Math.min(...ticks)).toBeGreaterThan(79);
    expect(Math.max(...ticks)).toBeLessThan(83);
    // The trend line stops before the 64 days without a weigh-in and starts again after them.
    const trend = [...svg.querySelectorAll("path")].map((p) => p.getAttribute("d")?.match(/M/g)?.length);
    expect(trend).toContain(2);
  });

  it("shows as many days of weigh-ins as the range that is picked", async () => {
    const { weight } = await openBody();
    const rows = () => cells(sheet("Weigh-ins and trend: show as a table", weight)).length - 1;
    expect(rows()).toBe(5);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "30 days" }));
    expect(rows()).toBe(4);
  });
});

describe("Body: what it is made of", () => {
  it("draws the latest scan in its parts, and keeps every scan in a table", async () => {
    // Arrange and act
    await openBody();
    const made = await panel("Composition");

    // Assert: 62.9 kg lean, of which 36.2 kg is muscle.
    expect(
      made.getByRole("img", { name: "Fat 18.7 kg, Muscle 36.2 kg, Water, bone and organs 26.7 kg" }),
    ).toBeInTheDocument();
    expect(made.getByText("scan, 18 Nov")).toBeInTheDocument();
    expect(fact("Body fat", made).getByText("22.9%")).toBeInTheDocument();
    const rows = cells(sheet("Your scans: show as a table", made));
    expect(rows[0]).toEqual(["Date", "Weight", "Body fat", "Fat", "Lean", "Muscle"]);
    expect(rows[1]).toEqual(["18 Nov 2026", "81.6 kg", "22.9%", "18.7 kg", "62.9 kg", "36.2 kg"]);
    expect(rows).toHaveLength(6);
  });

  it("marks a change since the scan before only when the scanner can tell it from noise", async () => {
    // Arrange: the fat fell by more than the scanner's noise; the lean mass did not change enough.
    const v = bodyView();
    const [to, from] = v.scans;
    if (!to || !from) throw new Error("the fixture has scans");

    // Act
    await openBody({
      scanChange: {
        from,
        to,
        fatPct: { delta: -2.4, real: true },
        fatKg: { delta: -1.9, real: true },
        leanKg: { delta: 0.3, real: false },
      },
    });
    const made = await panel("Composition");

    // Assert
    expect(made.getByText("-1.9 kg, a real change")).toBeInTheDocument();
    expect(made.getByText("-2.4 points, a real change")).toBeInTheDocument();
    expect(fact("Lean mass", made).getByText("+0.3 kg")).toBeInTheDocument();
    expect(
      made.getByText(
        "Changes since the scan of 14 Sept 2026. What is not marked as real is within the scanner's own noise.",
      ),
    ).toBeInTheDocument();
  });

  it("leads to the import while there is no scan", async () => {
    await openBody({ scans: [] });
    const made = await panel("Composition");
    expect(made.getByText(/^No scan yet\./)).toBeInTheDocument();
    expect(made.getByRole("link", { name: "Import an InBody export" })).toHaveAttribute(
      "href",
      "/record#scans",
    );
    expect(made.queryByRole("button", { name: /show as a table/ })).toBeNull();
  });

  it("names the healthy range that a body-mass index outside it is set against", async () => {
    await openBody();
    expect(fact("BMI").getByText("24.6")).toBeInTheDocument();
    expect(fact("BMI").getByText("Overweight; healthy is 18.5 to under 23")).toBeInTheDocument();
  });
});

describe("Body: the waist", () => {
  it("leads to the tape form while there is no measurement, with a full touch target", async () => {
    await openBody();
    const link = fact("Waist to height").getByRole("link", { name: "Add a tape measurement" });
    expect(link).toHaveAttribute("href", "/record#measure");
    // The class makes it 44 px to the touch.
    expect(link.className).toMatch(/tapLink/);
  });

  it("shows a ratio over the line in the colour of its state", async () => {
    await openBody({ waist: { cm: 92, date: "2026-12-01", ratio: 0.53, band: "increased", tone: "out" } });
    const waist = fact("Waist to height");
    expect(waist.getByText("0.53")).toHaveAttribute("data-tone", "out");
    expect(
      waist.getByText("92.0 cm midway between rib and hip, 1 Dec. Healthy is under 0.50"),
    ).toBeInTheDocument();
  });

  it("gives a waist taken elsewhere as a ratio without a colour, and says what the line needs", async () => {
    await openBody({
      waistOther: [
        { site: "stomach", cm: 90, date: "2026-10-03", ratio: 0.529 },
        { site: "waist", cm: 84, date: "2026-10-03", ratio: 0.494 },
      ],
    });
    const waist = fact("Waist to height");
    expect(waist.getByText("0.49-0.53")).not.toHaveAttribute("data-tone");
    expect(
      waist.getByText(
        "90.0 cm at the navel, 84.0 cm at the narrowest point. The 0.50 line needs a tape midway between rib and hip",
      ),
    ).toBeInTheDocument();
  });
});

describe("Body: the plan", () => {
  it("lists the phases with the one that runs now", async () => {
    await openBody({
      phases: [
        { start: "2026-10-01", end: "2026-11-15", kind: "cut", label: "First cut", state: "done" },
        { start: "2026-11-16", end: "2026-12-31", kind: "maintenance", label: "Pause", state: "now" },
      ],
    });
    const plan = await panel("Your plan");
    expect(plan.getByText("1 Oct to 31 Dec 2026")).toBeInTheDocument();
    expect(plan.getByText("1 Oct to 15 Nov. Done")).toBeInTheDocument();
    expect(plan.getByText("16 Nov to 31 Dec. Now. A break from the deficit")).toBeInTheDocument();
  });

  it("has no card for a person without a plan", async () => {
    await openBody();
    expect(screen.queryByText("Your plan")).toBeNull();
  });
});
