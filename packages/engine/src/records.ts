import type { BodyScan, LabResult } from "./types.ts";

/** The cells of one line: split at tabs, or at commas where a cell in quotes may hold a comma. */
function cellsOf(line: string, tabs: boolean): string[] {
  if (tabs) return line.split("\t");
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cell);
      cell = "";
    } else cell += ch;
  }
  out.push(cell);
  return out;
}

/**
 * Parses an InBody export, header row first: the tab-separated text copied from the website, or
 * the .csv file the app saves (commas, with a byte-order mark first). Dates come as
 * YYYYMMDDhhmmss; the export's clock zone is unknown, so only the date is kept. Missing values
 * are "-".
 */
export function parseInBody(text: string): BodyScan[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const tabs = (lines[0] ?? "").includes("\t");
  const head = cellsOf(lines[0] ?? "", tabs).map((h) => h.trim());
  const col = (name: string) => head.findIndex((h) => h.toLowerCase().startsWith(name.toLowerCase()));
  const idx = {
    date: col("Date"),
    device: col("Measurement device"),
    weight: col("Weight(kg)"),
    muscle: col("Skeletal Muscle Mass"),
    fatKg: col("Body Fat Mass"),
    fatPct: col("Percent Body Fat"),
    bmr: col("Basal Metabolic Rate"),
    visceral: col("Visceral Fat Level"),
    ecw: col("ECW Ratio"),
    phase: col("Whole Body Phase Angle"),
  };
  if (idx.date < 0 || idx.weight < 0) throw new Error("not an InBody export: no Date or Weight column");
  const num = (cells: string[], i: number) => {
    if (i < 0) return null;
    const v = Number.parseFloat(cells[i] ?? "");
    return Number.isFinite(v) ? v : null;
  };
  const out: BodyScan[] = [];
  for (const line of lines.slice(1)) {
    const cells = cellsOf(line, tabs);
    const raw = (cells[idx.date] ?? "").trim();
    if (!/^\d{14}$/.test(raw)) continue;
    const weight = num(cells, idx.weight);
    if (weight === null) continue;
    out.push({
      id: `inbody-${raw}`,
      date: `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`,
      device: `InBody ${(cells[idx.device] ?? "").trim()}`.trim(),
      weightKg: weight,
      fatPct: num(cells, idx.fatPct),
      fatKg: num(cells, idx.fatKg),
      muscleKg: num(cells, idx.muscle),
      visceral: num(cells, idx.visceral),
      bmrKcal: num(cells, idx.bmr),
      ecwRatio: num(cells, idx.ecw),
      phaseAngle: num(cells, idx.phase),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export type LabFlag = "low" | "high" | "in range" | "near low" | "near high" | "no range";

/** Flag against the lab's own range; within 10% of the range width from an edge is "near". */
export function labFlag(r: LabResult): LabFlag {
  if (r.value === null || r.low === null || r.high === null) {
    if (r.value !== null && r.high !== null && r.low === null) return r.value > r.high ? "high" : "in range";
    if (r.value !== null && r.low !== null && r.high === null) return r.value < r.low ? "low" : "in range";
    return "no range";
  }
  if (r.value < r.low) return "low";
  if (r.value > r.high) return "high";
  const w = r.high - r.low;
  if (r.value - r.low < 0.1 * w) return "near low";
  if (r.high - r.value < 0.1 * w) return "near high";
  return "in range";
}

/** Position of a value in its range, 0 at the low edge and 1 at the high edge (may fall outside). */
export function rangePosition(r: LabResult): number | null {
  if (r.value === null || r.low === null || r.high === null || r.high === r.low) return null;
  return (r.value - r.low) / (r.high - r.low);
}
