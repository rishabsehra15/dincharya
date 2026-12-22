#!/usr/bin/env node
/**
 * Checks every study in packages/engine/src/papers.ts against its own record: the title and the
 * year on PubMed for a PMID, on Crossref for a DOI. It needs the internet, so it is run by hand
 * after a study is added or changed:
 *
 *   node tools/check-papers.mjs
 */

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const norm = (s) =>
  s
    .replace(/<[^>]+>/g, "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

/** What differs between a study and its record: nothing, or a line for each fault. */
export function faults(paper, record) {
  if (!record) return [`${paper.id}: no record for ${paper.ref}`];
  const out = [];
  const [a, b] = [norm(paper.title), norm(record.title)];
  if (!(a.startsWith(b) || b.startsWith(a))) out.push(`${paper.id}: the title there is "${record.title}"`);
  // A paper has a year online and a year in print; either will do.
  if (!record.years.includes(paper.year))
    out.push(`${paper.id}: ${paper.year} here, ${record.years.join(" or ")} there`);
  return out;
}

const year = (s) => Number(/\d{4}/.exec(s ?? "")?.[0]);

async function json(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  return r.ok ? r.json() : null;
}

async function pubmed(ids) {
  const data = await json(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(",")}`,
  );
  return new Map(
    ids.map((id) => {
      const x = data?.result?.[id];
      return [
        id,
        x?.title ? { title: x.title, years: [year(x.pubdate), year(x.epubdate)].filter(Boolean) } : null,
      ];
    }),
  );
}

async function crossref(doi) {
  const m = (await json(`https://api.crossref.org/works/${encodeURIComponent(doi)}`))?.message;
  if (!m) return null;
  const years = ["published", "published-print", "published-online", "issued", "created"]
    .map((k) => m[k]?.["date-parts"]?.[0]?.[0])
    .filter(Boolean);
  return { title: [m.title?.[0], m.subtitle?.[0]].filter(Boolean).join(": "), years };
}

async function main() {
  const { PAPERS } = await import("../packages/engine/src/papers.ts");
  const papers = Object.values(PAPERS);
  const ids = papers.flatMap((p) => /^PMID (\d+)$/.exec(p.ref)?.[1] ?? []);
  const found = await pubmed(ids);
  const bad = [];
  let other = 0;
  for (const p of papers) {
    const pmid = /^PMID (\d+)$/.exec(p.ref)?.[1];
    const doi = /^DOI (.+)$/.exec(p.ref)?.[1];
    if (pmid) bad.push(...faults(p, found.get(pmid)));
    else if (doi) bad.push(...faults(p, await crossref(doi)));
    else other++;
  }
  for (const line of bad) console.log(line);
  console.log(`${papers.length} studies, ${bad.length} faults, ${other} without a PMID or DOI to check`);
  process.exitCode = bad.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
