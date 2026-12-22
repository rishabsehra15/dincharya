import type { Analysis } from "../analysis.ts";
import { type LabFlag, labFlag, rangePosition } from "../records.ts";
import type { IsoDate } from "../time.ts";
import type { BodyScan, LabReport, LabResult, Measurement } from "../types.ts";

export interface LabRow extends LabResult {
  flag: LabFlag;
  /** 0 at the low edge of the lab's range, 1 at the high edge. */
  position: number | null;
}

export interface RecordView {
  date: IsoDate;
  labs: Array<
    Omit<LabReport, "results"> & {
      panels: Array<{ panel: string; comment: string | null; rows: LabRow[] }>;
      /** Results outside the lab's range, results inside it but near an edge, and all results. */
      outside: number;
      near: number;
      /** Results inside the lab's range and away from its edges. */
      inside: number;
      /** Results that came without a range, or without a number: nothing is said about them. */
      unjudged: number;
      total: number;
      /** The rows of both kinds, outside first, each with its panel's recorded comment. */
      flagged: Array<LabRow & { comment: string | null }>;
    }
  >;
  scans: BodyScan[];
  measurements: Measurement[];
  coverage: Array<{ label: string; first: IsoDate | null; last: IsoDate | null; days: number }>;
}

function span(dates: IsoDate[]): { first: IsoDate | null; last: IsoDate | null; days: number } {
  const s = [...new Set(dates)].sort();
  return { first: s[0] ?? null, last: s[s.length - 1] ?? null, days: s.length };
}

export function recordView(a: Analysis): RecordView {
  const { ds } = a;
  const labs = [...ds.records.labs]
    .sort((x, y) => y.date.localeCompare(x.date))
    .map((r) => {
      const panels = new Map<string, LabRow[]>();
      const flagged: Array<LabRow & { comment: string | null }> = [];
      for (const res of r.results) {
        const flag = labFlag(res);
        const row = { ...res, flag, position: rangePosition(res) };
        if (flag !== "in range" && flag !== "no range")
          flagged.push({ ...row, comment: r.comments[res.panel] ?? null });
        const rows = panels.get(res.panel) ?? [];
        rows.push(row);
        panels.set(res.panel, rows);
      }
      const judged = [...panels.values()].flat();
      const isOut = (x: LabRow) => x.flag === "low" || x.flag === "high";
      flagged.sort((x, y) => Number(isOut(y)) - Number(isOut(x)));
      const { results: _results, ...rest } = r;
      return {
        ...rest,
        panels: [...panels].map(([panel, rows]) => ({ panel, comment: r.comments[panel] ?? null, rows })),
        outside: flagged.filter(isOut).length,
        near: flagged.filter((x) => !isOut(x)).length,
        inside: judged.filter((x) => x.flag === "in range").length,
        unjudged: judged.filter((x) => x.flag === "no range").length,
        total: r.results.length,
        flagged,
      };
    });

  return {
    date: ds.date,
    labs,
    scans: [...ds.records.scans].sort((x, y) => y.date.localeCompare(x.date)),
    measurements: [...ds.records.measurements].sort((x, y) => y.date.localeCompare(x.date)),
    coverage: [
      { label: "Sleep", ...span([...a.nights.keys()]) },
      { label: "Sleeping heart rate", ...span([...a.shr.keys()]) },
      { label: "HRV (tracker)", ...span([...a.hrv.keys()]) },
      { label: "Steps", ...span([...a.steps.keys()]) },
      { label: "Workouts", ...span(a.sessions.map((s) => s.date)) },
      { label: "Weigh-ins", ...span([...a.weight.keys()]) },
      { label: "Breathing rate", ...span([...a.breathing.keys()]) },
      { label: "Blood oxygen", ...span([...a.spo2.keys()]) },
      { label: "Skin temperature", ...span([...a.skinTemp.keys()]) },
      { label: "VO2 max estimate", ...span([...a.vo2.keys()]) },
    ],
  };
}
