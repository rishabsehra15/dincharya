import { describe, expect, it } from "vitest";
import { type Design, PAPERS } from "./papers.ts";
import { METHODS } from "./science.ts";

const papers = Object.entries(PAPERS);
const methods = Object.values(METHODS);
const sources = methods.flatMap((m) => m.sources.map((s) => ({ method: m.id, s })));

/** The kinds of study that weigh the whole field, and not one group of people. */
const SUMS: Design[] = ["meta-analysis", "systematic review", "guideline"];

describe("papers", () => {
  it("lists each paper once, under an id made of its cite", () => {
    for (const [key, p] of papers) {
      expect(p.id, key).toBe(key);
      expect(p.cite, key).toMatch(new RegExp(` ${p.year}$`));
      expect(p.cite.toLowerCase().replace(/[^a-z0-9]+/g, "-"), key).toBe(key);
    }
    const refs = papers.map(([, p]) => p.ref);
    expect(new Set(refs).size).toBe(refs.length);
  });

  it("gives every paper what a reader needs to find and to weigh it", () => {
    for (const [key, p] of papers) {
      expect(p.ref, key).toMatch(/^(PMID \d+|DOI 10\.\S+|https:\/\/\S+)$/);
      for (const text of [p.authors, p.title, p.journal]) expect(text.length, key).toBeGreaterThan(2);
      expect(p.year, key).toBeGreaterThanOrEqual(1990);
      if (p.people !== null) {
        expect(Number.isInteger(p.people) && p.people > 0, key).toBe(true);
        expect(p.who, key).not.toBe("");
      }
      expect(Object.values(p).join(" "), key).toMatch(/^[\x20-\x7e]*$/);
    }
  });

  it("is used, each of them, by a method", () => {
    const used = new Set(sources.map((x) => x.s.id));
    expect(papers.map(([key]) => key).filter((key) => !used.has(key))).toEqual([]);
  });
});

describe("the sources of a method", () => {
  it("are papers of the list, each at most once in a method", () => {
    for (const { method, s } of sources) {
      const { finding, ...paper } = s;
      expect(paper, `${method}: ${s.id}`).toEqual(PAPERS[s.id]);
      expect(finding, `${method}: ${s.id}`).not.toBe("");
    }
    for (const m of methods) expect(new Set(m.sources.map((s) => s.id)).size, m.id).toBe(m.sources.length);
  });

  it("say what was found in one short plain sentence", () => {
    for (const { method, s } of sources) {
      const at = `${method}: ${s.id}`;
      expect(s.finding, at).toMatch(/^[\x20-\x7e]+\.$/);
      expect(s.finding.split(/\s+/).length, at).toBeLessThanOrEqual(35);
      expect(s.finding, at).not.toMatch(/\bprove[sdn]?\b/i);
    }
  });

  it("call the result of a cohort an association", () => {
    for (const { method, s } of sources)
      if (s.design === "cohort")
        expect(s.finding, `${method}: ${s.id}`).not.toMatch(/\b(lowers|lowered|prevent|reduce|cause)/i);
  });
});

describe("the grade of a method", () => {
  it("is there for every method, with its reason in one sentence and at least one source", () => {
    for (const m of methods) {
      expect(["strong", "moderate", "early", "design choice"], m.id).toContain(m.evidence.grade);
      expect(m.evidence.why, m.id).toMatch(/^[A-Z][\x20-\x7e]+\.$/);
      expect(m.sources.length, m.id).toBeGreaterThan(0);
    }
  });

  it("is strong only on a sum of studies, a guideline or a cohort of 10,000 people or more", () => {
    for (const m of methods.filter((x) => x.evidence.grade === "strong"))
      expect(
        m.sources.some(
          (s) => SUMS.includes(s.design) || (s.design === "cohort" && (s.people ?? 0) >= 10_000),
        ),
        m.id,
      ).toBe(true);
  });
});
