import { METHODS } from "@dincharya/engine";
import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { crowd, GRADE, KINDS } from "../components/Study.tsx";
import { allStudies, GRADES, QUESTIONS } from "./research.ts";
import { open } from "./testing.ts";

const all = allStudies(METHODS);

describe("allStudies", () => {
  it("lists every study once, with each number it stands behind", () => {
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
    const uses = Object.values(METHODS).flatMap((m) => m.sources.map((s) => `${s.id} ${m.name}`));
    expect(all.flatMap((x) => x.uses.map((name) => `${x.id} ${name}`)).sort()).toEqual(uses.sort());
  });

  it("starts with the kinds that settle most, and with the largest of a kind", () => {
    const rank = all.map((x) => KINDS.findIndex((k) => k.id === x.design));
    expect(rank).toEqual([...rank].sort((a, b) => a - b));
    const sums = all.filter((x) => x.design === "meta-analysis").map((x) => x.people ?? 0);
    expect(sums).toEqual([...sums].sort((a, b) => b - a));
  });
});

describe("the questions", () => {
  it("hold every number once, and only numbers that exist", () => {
    expect(QUESTIONS.flatMap((q) => q.methods).sort()).toEqual(Object.keys(METHODS).sort());
  });

  it("have a name for every grade and every kind of study", () => {
    expect(Object.keys(GRADE).sort()).toEqual([...GRADES].sort());
    const kinds = new Set(KINDS.map((k) => k.id));
    expect(all.filter((x) => !kinds.has(x.design))).toEqual([]);
  });
});

describe("crowd", () => {
  it("grows with each tenfold and stays inside its track", () => {
    const at = [1, 10, 1000, 100_000, 30_000_000].map(crowd);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(Math.min(...at)).toBeGreaterThan(0);
    expect(Math.max(...at)).toBeLessThanOrEqual(1);
  });
});

describe("the Research page", () => {
  const page = async () => {
    open("/research");
    await screen.findByRole("heading", { level: 1, name: "Research" });
    return within(screen.getByRole("main"));
  };

  it("says how many sources there are and how many numbers have each grade", async () => {
    const main = await page();
    expect(main.getByRole("heading", { name: `${all.length} sources` })).toBeInTheDocument();
    for (const g of GRADES) {
      const n = Object.values(METHODS).filter((m) => m.evidence.grade === g).length;
      expect(main.getByRole("button", { name: `${n} ${GRADE[g].name}` })).toBeInTheDocument();
    }
  });

  it("answers each question with its numbers, and opens the studies of one", async () => {
    const main = await page();
    const ready = within(main.getByRole("region", { name: "Am I ready to train hard today?" }));
    fireEvent.click(ready.getByRole("button", { name: /^Headroom/ }));
    const sheet = within(screen.getByRole("dialog", { name: "Headroom" }));
    expect(sheet.getByText(METHODS.headroom?.evidence.why as string)).toBeInTheDocument();
    expect(ready.getByRole("link", { name: "See yours on Today" })).toHaveAttribute("href", "/");
  });

  it("shows the numbers of one grade, and all of them again", async () => {
    const main = await page();
    const strong = main.getByRole("button", { name: /Strong evidence$/ });
    fireEvent.click(strong);
    expect(strong).toHaveAttribute("aria-pressed", "true");
    expect(main.getByRole("button", { name: /^Steps/ })).toBeInTheDocument();
    expect(main.queryByRole("button", { name: /^Headroom/ })).toBeNull();
    // A question without a number of that grade is left out.
    expect(main.queryByRole("heading", { name: "How fit is my heart?" })).toBeNull();
    fireEvent.click(strong);
    expect(main.getByRole("button", { name: /^Headroom/ })).toBeInTheDocument();
  });

  it("lists the studies one by one, of every kind or of one", async () => {
    const main = await page();
    fireEvent.click(main.getByRole("button", { name: "By study" }));
    const list = within(main.getByRole("region", { name: "Studies" }));
    expect(list.getAllByRole("listitem")).toHaveLength(all.length);
    fireEvent.click(list.getByRole("button", { name: /^Guideline/ }));
    const guidelines = all.filter((x) => x.design === "guideline");
    expect(list.getAllByRole("listitem")).toHaveLength(guidelines.length);
    expect(list.getAllByText(/^Behind: /)[0]).toHaveTextContent(guidelines[0]?.uses.join(", ") as string);
    fireEvent.click(list.getByRole("button", { name: /^All/ }));
    expect(list.getAllByRole("listitem")).toHaveLength(all.length);
  });

  it("explains what each kind of study can show", async () => {
    const main = await page();
    fireEvent.click(main.getByRole("button", { name: "What each kind of study can show" }));
    const sheet = within(screen.getByRole("dialog"));
    for (const k of KINDS) expect(sheet.getByText(k.about)).toBeInTheDocument();
  });
});
