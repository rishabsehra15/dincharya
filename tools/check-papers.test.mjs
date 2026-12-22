import { describe, expect, it } from "vitest";
import { faults } from "./check-papers.mjs";

const paper = { id: "walker-2020", title: "Steps and health", year: 2020, ref: "PMID 1" };

describe("check-papers", () => {
  it("accepts the same title in another case, with marks or cut short, and either of two years", () => {
    for (const title of ["Steps and Health.", "<i>Steps</i> and health", "Steps and health: a cohort study"])
      expect(faults(paper, { title, years: [2019, 2020] })).toEqual([]);
  });

  it("names a wrong title, a wrong year and a missing record", () => {
    expect(faults(paper, { title: "Sleep and health", years: [2020] })).toEqual([
      'walker-2020: the title there is "Sleep and health"',
    ]);
    expect(faults(paper, { title: "Steps and health", years: [2018] })).toEqual([
      "walker-2020: 2020 here, 2018 there",
    ]);
    expect(faults(paper, null)).toEqual(["walker-2020: no record for PMID 1"]);
  });
});
