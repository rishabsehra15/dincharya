import type { HeartView } from "@dincharya/engine";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { chart, DATES, heartView, shrRow, signal } from "./fixtures.ts";
import { fact, open, panel, reset } from "./testing.ts";

afterEach(reset);

const resting = (over: Partial<HeartView["resting"]>) => ({ ...heartView().resting, ...over });

describe("Heart: the night that opens the page", () => {
  it("takes its lead, and the colour and words of each signal, from the view", async () => {
    // Arrange: six nights above the range, with a 28-night median level with the month before.
    const heart = heartView({
      lead: "Sleeping heart rate has been above your range for 6 nights running. 28-night median 57 bpm.",
      states: {
        shr: signal("out", "out", "63 bpm", "Above your range"),
        hrv: signal("forming", "mute", "34 ms", "Range: 5 of 14 nights so far"),
      },
      resting: resting({ tonight: 62.8, tracker: 63, trackerBy: "Test Band", runAbove: 6 }),
      hrv: { roll7: null, band: null, nights: 5, forming: 9 },
    });

    // Act
    open("/heart", { heart });

    // Assert: the lead names the run; the first card is orange and says where the night stands.
    expect(await screen.findByText(heart.lead)).toBeInTheDocument();
    expect(screen.queryByText(/level with the month before/)).toBeNull();
    const night = await panel("Sleeping heart rate");
    expect(night.getByText("63")).toHaveAttribute("data-tone", "out");
    expect(night.getByText("Above your range")).toHaveAttribute("data-tone", "out");
    expect(
      night.getByRole("img", {
        name: "Sleeping heart rate 63 bpm. Above your range. Your range is 54 to 60 bpm.",
      }),
    ).toBeInTheDocument();
    expect(fact("Test Band's resting rate").getByText("63 bpm")).toBeInTheDocument();
    expect(fact("Heart-rate variability").getByText("Range: 5 of 14 nights so far")).toBeInTheDocument();
  });

  it("keeps a value inside the range in plain ink", async () => {
    // Arrange and act
    open("/heart", { heart: heartView() });
    const night = await panel("Sleeping heart rate");

    // Assert
    expect(night.getByText("57")).not.toHaveAttribute("data-tone");
    expect(night.getByText("In your range")).not.toHaveAttribute("data-tone");
    expect(night.getByText("Your range, 54 to 60 bpm")).toBeInTheDocument();
    const hrv = fact("Heart-rate variability");
    expect(hrv.getByText("44 ms")).not.toHaveAttribute("data-tone");
    expect(hrv.getByText("In your range: 40-50 ms. 7-night mean")).toBeInTheDocument();
    // Without a number of the tracker's own there is no cell for one.
    expect(screen.queryByText(/resting rate$/)).toBeNull();
  });

  it("shows a dash and says what is missing for a night without a reading", async () => {
    // Arrange: a new person: no night, no range.
    const heart = heartView({
      states: {
        shr: signal("none", "mute", null, "No night recorded"),
        hrv: signal("none", "mute", null, "No night recorded"),
      },
      resting: resting({ tonight: null, median28: null, median28Wait: "0 of 10 nights so far" }),
      hrv: { roll7: null, band: null, nights: 0, forming: 14 },
      chart: { dates: DATES, rows: [{ ...shrRow, value: null, points: [] }] },
    });

    // Act
    open("/heart", { heart });
    const night = await panel("Sleeping heart rate");

    // Assert
    expect(night.getByText("-")).toBeInTheDocument();
    expect(night.getByRole("img", { name: "No night recorded" })).toBeInTheDocument();
    expect(night.getByText("Your range")).toBeInTheDocument();
    expect(night.queryByText("bpm")).toBeNull();
    expect(fact("Heart-rate variability").getByText("No night recorded")).toBeInTheDocument();
  });
});

describe("Heart: the medians and their waits", () => {
  it("states the wait of the 28-night median as the count the view gives, and says one wait once", async () => {
    // Arrange
    const heart = heartView({
      resting: resting({
        median28: null,
        median28Wait: "9 of 10 nights so far",
        median90: null,
        median90Wait: "90-night median: 9 of 30 nights so far",
      }),
    });

    // Act
    open("/heart", { heart });
    await screen.findByText(heart.lead);

    // Assert
    const median = fact("28-night median");
    expect(median.getByText("9 of 10 nights so far")).toBeInTheDocument();
    expect(median.queryByText(/90-night/)).toBeNull();
    expect(screen.queryByText(/needs \d+ nights/i)).toBeNull();
  });

  it("gives the wait of the 90-night median under a 28-night median that is there", async () => {
    const heart = heartView({
      resting: resting({ median90: null, median90Wait: "90-night median: 12 of 30 nights so far" }),
    });
    open("/heart", { heart });
    await screen.findByText(heart.lead);
    const median = fact("28-night median");
    expect(median.getByText("57 bpm")).toBeInTheDocument();
    expect(median.getByText("90-night median: 12 of 30 nights so far")).toBeInTheDocument();
  });

  it("gives the 90-night median once it is there", async () => {
    open("/heart", { heart: heartView() });
    await screen.findByRole("heading", { level: 1, name: "Heart" });
    expect(fact("28-night median").getByText("90 nights: 58 bpm")).toBeInTheDocument();
  });

  it("shows as many nights as the range that is picked", async () => {
    // Arrange
    open("/heart", { heart: heartView() });
    await screen.findByRole("application", { name: /^Your last 30 nights/ });

    // Act
    fireEvent.click(screen.getByRole("button", { name: "90 days" }));

    // Assert
    expect(screen.getByRole("application", { name: /^Your last 90 nights/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "90 days" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Heart: the zones", () => {
  const limits = {
    rest: 52,
    max: 186.4,
    maxSource: "formula",
    observedMax: 181,
    zones: [106, 119, 133, 146, 166],
  };

  it("lists the five zones with their limits, and says what they are made from", async () => {
    // Arrange and act
    open("/heart", { heart: heartView({ limits }) });
    const zones = await panel("Heart-rate zones");

    // Assert: a zone ends one beat under the next; the last one ends at the maximum.
    expect(zones.getAllByRole("listitem").map((x) => x.textContent)).toEqual([
      "1 Very easy106-118 bpm",
      "2 Easy119-132 bpm",
      "3 Moderate133-145 bpm",
      "4 Hard146-165 bpm",
      "5 Maximum166-186 bpm",
    ]);
    expect(
      zones.getByText(
        "Dincharya uses resting 52 bpm (your lowest 2 hours of sleep) and maximum 186 bpm (estimated from your age; highest seen 181).",
      ),
    ).toBeInTheDocument();
    // The tracker gave no limits, so nothing is compared.
    expect(zones.queryByText("Where each activity level starts")).toBeNull();
  });

  it("says what the zones wait for while there is no resting rate", async () => {
    open("/heart", { heart: heartView() });
    const zones = await panel("Heart-rate zones");
    expect(zones.getByText("Zones need a few nights of sleeping heart rate.")).toBeInTheDocument();
  });

  it("draws each limit as Dincharya's dot and the tracker's ring, with no difference in words", async () => {
    // Arrange and act
    const heart = heartView({
      thresholds: [
        { label: "Moderate", share: 0.4, portal: 110, tracker: 113, gap: 3 },
        { label: "Vigorous", share: 0.6, portal: 135, tracker: 135, gap: 0 },
        { label: "Peak", share: 0.85, portal: 168, tracker: 166, gap: -2 },
      ],
    });
    open("/heart", { heart });
    const zones = await panel("Heart-rate zones");

    // Assert: each picture holds both numbers; nothing says the gap in words.
    expect(
      zones.getAllByRole("img", { name: /^Dincharya / }).map((x) => x.getAttribute("aria-label")),
    ).toEqual([
      "Dincharya 110 bpm, Test Band 113 bpm",
      "Dincharya 135 bpm, Test Band 135 bpm",
      "Dincharya 168 bpm, Test Band 166 bpm",
    ]);
    expect(zones.queryByText(/^[+-]\d+ bpm$/)).toBeNull();
    expect(zones.queryByText("same")).toBeNull();
    expect(zones.queryByText("Difference")).toBeNull();
  });

  it("gives Dincharya's limit alone where the tracker has none, and says what a missing one needs", async () => {
    const heart = heartView({
      thresholds: [
        { label: "Moderate", share: 0.4, portal: null, tracker: 113, gap: null },
        { label: "Vigorous", share: 0.6, portal: 135, tracker: null, gap: null },
      ],
    });
    open("/heart", { heart });
    const zones = await panel("Heart-rate zones");
    expect(fact("Moderate", zones).getByText("needs a resting rate")).toBeInTheDocument();
    expect(fact("Vigorous", zones).getByText("135 bpm")).toBeInTheDocument();
    expect(zones.queryByRole("img", { name: /^Dincharya / })).toBeNull();
  });
});

describe("Heart: cardio fitness", () => {
  it("says how to get an estimate while there is none", async () => {
    open("/heart", { heart: heartView() });
    const fitness = await panel("Cardio fitness");
    expect(
      fitness.getByText("No estimate yet. Run outdoors for 10 minutes with phone GPS."),
    ).toBeInTheDocument();
    expect(fact("Cardio fitness").getByText("Needs an outdoor GPS run")).toBeInTheDocument();
  });

  it("gives the estimate with its error, against people of the same age and sex", async () => {
    // Arrange
    const heart = heartView({
      fitness: {
        vo2: 41.4,
        band: [36.4, 46.4],
        bucket: "50th-75th",
        among: "your age and sex",
        ref: { p25: 35.8, median: 40.1, p75: 45.2, p90: 50 },
        estimated: true,
        mets: 11.8,
        asOf: "2026-11-29",
        latest: 42,
      },
      charts: [chart("vo2", "VO2 max")],
    });

    // Act
    open("/heart", { heart });
    const fitness = await panel("Cardio fitness");

    // Assert
    expect(
      fitness.getByRole("img", {
        name: "Estimate 41.4, likely between 36 and 46. Median for your age and sex 40.1.",
      }),
    ).toBeInTheDocument();
    expect(fitness.getByText("50th-75th percentile")).toBeInTheDocument();
    expect(fitness.getByText(/^41\.4 ml\/kg\/min, the median of the last 28 days\./)).toHaveTextContent(
      "Latest reading 42.0 on 29 Nov. Read the band, not the decimal: the estimate can be 10 out either way, and the tracker marks it low confidence.",
    );
    await waitFor(() => expect(fitness.getByText("6 months")).toBeInTheDocument());
  });
});
