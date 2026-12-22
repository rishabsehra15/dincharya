import type { DayTrace as Trace, TraceState } from "@dincharya/engine";
import { hm, int } from "../format.ts";
import s from "./DayHours.module.css";
import { clockOf, type TraceOf, unusual } from "./DayTrace.tsx";
import { TableButton } from "./SheetButton.tsx";

/** One person in one hour, or in the hours of a row that holds several. */
interface Part {
  lo: number | null;
  hi: number | null;
  usual: [number, number] | null;
  steps: number | null;
  state: TraceState;
  /** True where the heart rate was above usual and nothing explains it. */
  above: boolean;
  session: string | null;
}

export interface HourRow {
  from: number;
  to: number;
  parts: Part[];
}

/** A shorter time above usual does not colour the whole hour. */
const ABOVE_MIN = 15;

const mid = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

/** The part of a day from hour `from` up to hour `to`. */
function partOf(t: Trace, from: number, to: number): Part {
  const [a, b] = [(from * 60) / t.bucket, (to * 60) / t.bucket];
  const at = Array.from({ length: b - a }, (_, i) => a + i).filter((i) => i * t.bucket < t.upTo);
  const hr = at.map((i) => t.hr[i]).filter((v): v is number => v != null);
  const usual = at.map((i) => t.usual[i]).filter((u): u is [number, number] => u != null);
  const n = new Map<TraceState, number>();
  for (const i of at) n.set(t.states[i] as TraceState, (n.get(t.states[i] as TraceState) ?? 0) + 1);
  return {
    lo: hr.length ? Math.min(...hr) : null,
    hi: hr.length ? Math.max(...hr) : null,
    usual: usual.length ? [mid(usual.map((u) => u[0])), mid(usual.map((u) => u[1]))] : null,
    steps: at.length ? at.reduce((sum, i) => sum + (t.steps[i] ?? 0), 0) : null,
    state: [...n].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "unknown",
    above: at.filter((i) => unusual(t, i)).length * t.bucket >= ABOVE_MIN,
    session: t.sessions.find((x) => x.start < to * 60 && x.end > from * 60)?.label ?? null,
  };
}

/**
 * The hours of a day that have been, for one person or several. Hours in which everyone slept are
 * one row: they say the same thing.
 */
export function hourRows(traces: Trace[]): HourRow[] {
  const end = Math.ceil(Math.max(...traces.map((t) => t.upTo)) / 60);
  const rows: HourRow[] = [];
  for (let h = 0; h < end; h++) {
    const parts = traces.map((t) => partOf(t, h, h + 1));
    const last = rows.at(-1);
    const slept = (r: HourRow | undefined) => r?.parts.every((p) => p.state === "asleep");
    const row = { from: h, to: h + 1, parts };
    if (last && slept(last) && slept(row)) {
      last.to = h + 1;
      last.parts = traces.map((t) => partOf(t, last.from, h + 1));
    } else rows.push(row);
  }
  return rows;
}

const SAY: Partial<Record<TraceState, string>> = { asleep: "Asleep", unknown: "Not worn" };

/** The day hour by hour, in a sheet: each hour's heart rate against its usual range, and its steps. */
export function DayHours({ title, people }: { title: string; people: TraceOf[] }) {
  const traces = people.map((p) => p.trace);
  const rows = hourRows(traces);
  const all = rows.flatMap((r) => r.parts);
  const lo = Math.min(...all.flatMap((p) => [p.lo ?? 999, p.usual?.[0] ?? 999])) - 3;
  const hi = Math.max(...all.flatMap((p) => [p.hi ?? 0, p.usual?.[1] ?? 0])) + 3;
  const most = Math.max(1, ...all.map((p) => p.steps ?? 0));
  const x = (v: number) => `${(((v - lo) / Math.max(1, hi - lo)) * 100).toFixed(1)}%`;
  const wide = (a: number, b: number) => ({ left: x(a), width: `calc(${x(b)} - ${x(a)})` });
  const many = people.length > 1;
  const own = many ? null : traces[0];
  const t = own?.totals;
  const trained = own?.sessions.reduce((sum, x) => sum + x.end - x.start, 0) ?? 0;
  return (
    <TableButton title={title}>
      {t && (
        <dl className={s.sums}>
          {(
            [
              ["Asleep", t.asleep],
              ["Still", t.still],
              ["Light movement", t.light],
              ["Brisk walking", t.brisk],
              ["Training", trained],
            ] as const
          )
            .filter(([, min]) => min >= 1)
            .map(([k, min]) => (
              <div key={k} data-state={k.split(" ")[0]?.toLowerCase()}>
                <dt>{k}</dt>
                <dd className="num">{hm(min)}</dd>
              </div>
            ))}
        </dl>
      )}
      <table className={s.hours} data-many={many || undefined}>
        <thead>
          <tr>
            <th scope="col">Hour</th>
            <th scope="col">Heart rate</th>
            {people.map((p) => (
              <th key={`b${p.name}`} scope="col">
                {p.name ? `${p.name}, bpm` : "bpm"}
              </th>
            ))}
            {people.map((p) => (
              <th key={`s${p.name}`} scope="col">
                {p.name ? `${p.name}, steps` : "Steps"}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const word =
              r.parts.map((p) => p.session).find(Boolean) ??
              (r.parts.every((p) => p.state === r.parts[0]?.state)
                ? SAY[r.parts[0]?.state ?? "still"]
                : undefined);
            return (
              <tr key={r.from} data-tall={r.to - r.from > 1 || undefined}>
                <th scope="row">
                  {clockOf(r.from * 60)}
                  {r.to - r.from > 1 && ` to ${clockOf(r.to * 60)}`}
                  {word && <small>{word}</small>}
                </th>
                <td className={s.plot} aria-hidden="true">
                  {r.parts.map((p, i) => (
                    <span key={people[i]?.name ?? "one"}>
                      {!many && p.usual && <i className={s.usual} style={wide(p.usual[0], p.usual[1])} />}
                      {p.lo !== null && p.hi !== null && (
                        <i
                          className={s.bar}
                          data-state={p.above && !many ? "above" : p.state}
                          style={{
                            ...wide(p.lo, p.hi),
                            ...(many ? { background: `var(--${people[i]?.tone})` } : {}),
                          }}
                        />
                      )}
                    </span>
                  ))}
                </td>
                {r.parts.map((p, i) => (
                  <td key={`b${people[i]?.name}`} data-out={(p.above && !many) || undefined}>
                    {p.lo === null ? "" : p.lo === p.hi ? p.lo : `${p.lo} to ${p.hi}`}
                  </td>
                ))}
                {r.parts.map((p, i) => (
                  <td key={`s${people[i]?.name}`} className={s.steps}>
                    {!many && <i style={{ width: `${((p.steps ?? 0) / most) * 100}%` }} aria-hidden="true" />}
                    <b>{p.steps === null ? "" : int(p.steps)}</b>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!many && all.some((p) => p.usual) && (
        <p className={s.key}>
          <i aria-hidden="true" /> Your usual range at that hour
        </p>
      )}
    </TableButton>
  );
}
