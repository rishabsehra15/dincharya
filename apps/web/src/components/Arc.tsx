import { type ReactNode, useId } from "react";
import s from "./Arc.module.css";

/** The gauge opens at the bottom: it runs from here over the top, this many degrees. */
const FROM = 150;
const SWEEP = 240;
const C = 130;
const R = 104;

const polar = (deg: number, r: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)];
};
const path = (a: number, b: number, r: number) => {
  const [x0, y0] = polar(a, r);
  const [x1, y1] = polar(b, r);
  return `M${x0.toFixed(2)},${y0.toFixed(2)}A${r},${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
};

/**
 * A number on an open ring. It either fills the ring up to the number, as for steps on the way to
 * a goal, or, with a `band`, puts a knob where the number stands against the person's range.
 */
export function Arc({
  lo,
  hi,
  value,
  band,
  marks = [],
  tone,
  label,
  children,
}: {
  lo: number;
  hi: number;
  value: number | null;
  /** The range the number is read against. */
  band?: readonly [number, number] | null | undefined;
  /** Points on the ring with a word: a goal, a usual value, a percentile. */
  marks?: ReadonlyArray<{ at: number; text: string }>;
  tone?: "out" | "good" | "ink" | undefined;
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  const deg = (v: number) => FROM + Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1))) * SWEEP;
  const knob = band !== undefined;
  const [kx, ky] = polar(deg(value ?? lo), R);
  return (
    <div className={s.arc}>
      <svg viewBox="0 0 260 214" className={s.svg} role="img" aria-label={label}>
        <defs>
          <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="var(--grow-1)" />
            <stop offset="0.55" stopColor="var(--grow-2)" />
            <stop offset="1" stopColor="var(--grow-3)" />
          </linearGradient>
        </defs>
        <path d={path(FROM, FROM + SWEEP, R)} className={s.track} />
        {band && <path d={path(deg(band[0]), deg(band[1]), R)} className={s.band} />}
        {!knob && value !== null && value > lo && (
          <path d={path(FROM, deg(value), R)} className={s.fill} stroke={`url(#${id})`} pathLength={1} />
        )}
        {marks.map((m) => {
          const a = deg(m.at);
          const [x0, y0] = polar(a, R - 13);
          const [x1, y1] = polar(a, R + 13);
          const [tx, ty] = polar(a, R + 21);
          const cos = Math.cos((a * Math.PI) / 180);
          return (
            <g key={m.text}>
              <line x1={x0} y1={y0} x2={x1} y2={y1} className={s.mark} />
              <text
                x={tx}
                y={ty + 4}
                textAnchor={cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle"}
                className={s.text}
              >
                {m.text}
              </text>
            </g>
          );
        })}
        {knob && value !== null && <circle cx={kx} cy={ky} r={14} className={s.knob} data-tone={tone} />}
      </svg>
      <div className={s.middle}>{children}</div>
    </div>
  );
}
