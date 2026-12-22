import { Moon, Sun } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useId, useRef } from "react";
import s from "./SleepDial.module.css";

const SIZE = 260;
const C = SIZE / 2;
/** The middle of the thick ring, and of the thin one around it. */
const R = 96;
const OUTER = 118;
const DAY = 1440;
/** A drag or an arrow key moves a time by this many minutes. */
const STEP = 5;

const mod = (m: number) => ((m % DAY) + DAY) % DAY;
const point = (min: number, r: number): [number, number] => {
  const a = (min / DAY) * 2 * Math.PI - Math.PI / 2;
  return [C + r * Math.cos(a), C + r * Math.sin(a)];
};
/** The arc from one minute of the day on to another, on the 24-hour dial. */
export function arc(from: number, to: number, r: number): string {
  const long = mod(to - from);
  const [x0, y0] = point(from, r);
  const [x1, y1] = point(to, r);
  return `M${x0.toFixed(2)},${y0.toFixed(2)}A${r},${r} 0 ${long > DAY / 2 ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
}
export const clockText = (min: number) => {
  const m = mod(Math.round(min));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/**
 * Sleep on a 24-hour dial, midnight at the top. It shows a night against the person's target
 * window or, with `onChange`, sets that window: the moon and the sun are dragged round the ring,
 * or moved with the arrow keys.
 */
export function SleepDial({
  target,
  night,
  onChange,
  label,
  children,
}: {
  /** The target window, in minutes of the day. */
  target: { bed: number; wake: number };
  /** The night, in minutes of the day, with the stretches awake in it. */
  night?: { start: number; end: number; awake: Array<readonly [number, number]> } | undefined;
  onChange?: (next: { bed: number; wake: number }) => void;
  label: string;
  /** What stands in the middle. */
  children: ReactNode;
}) {
  const id = useId();
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<"bed" | "wake" | null>(null);
  const [from, to] = night ? [night.start, night.end] : [target.bed, target.wake];

  const minuteAt = (e: PointerEvent) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return null;
    const a = Math.atan2(e.clientY - box.top - box.height / 2, e.clientX - box.left - box.width / 2);
    return mod(Math.round((((a + Math.PI / 2) / (2 * Math.PI)) * DAY) / STEP) * STEP);
  };
  const move = (which: "bed" | "wake", min: number) => {
    const next = { ...target, [which]: mod(min) };
    // The two ends never pass each other: a night is one to eighteen hours.
    const long = mod(next.wake - next.bed);
    if (long >= 60 && long <= 18 * 60) onChange?.(next);
  };
  const onKey = (which: "bed" | "wake") => (e: KeyboardEvent) => {
    const by = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP }[e.key];
    if (!by) return;
    e.preventDefault();
    move(which, target[which] + by * (e.shiftKey ? 6 : 1));
  };
  const end = (which: "bed" | "wake", min: number) => {
    const [x, y] = point(min, R);
    const Icon = which === "bed" ? Moon : Sun;
    const face = (
      <>
        <circle cx={x} cy={y} r={onChange ? 15 : 11} className={s.end} />
        <Icon x={x - 7} y={y - 7} width={14} height={14} strokeWidth={2.4} className={s.icon} aria-hidden />
      </>
    );
    if (!onChange) return <g key={which}>{face}</g>;
    return (
      <g
        key={which}
        className={s.handle}
        role="slider"
        tabIndex={0}
        aria-label={which === "bed" ? "Bedtime" : "Wake time"}
        aria-valuemin={0}
        aria-valuemax={DAY - 1}
        aria-valuenow={min}
        aria-valuetext={clockText(min)}
        onKeyDown={onKey(which)}
        onPointerDown={(e) => {
          drag.current = which;
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const m = drag.current === which ? minuteAt(e) : null;
          if (m !== null) move(which, m);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <circle cx={x} cy={y} r={26} fill="transparent" />
        {face}
      </g>
    );
  };

  return (
    <div className={s.dial}>
      <svg
        ref={svg}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role={onChange ? "group" : "img"}
        aria-label={label}
        className={s.svg}
      >
        <defs>
          <linearGradient id={`${id}-sleep`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--sleep-1)" />
            <stop offset="1" stopColor="var(--sleep-2)" />
          </linearGradient>
        </defs>
        <circle cx={C} cy={C} r={R} className={s.ring} />
        {Array.from({ length: 24 }, (_, h) => {
          const [x0, y0] = point(h * 60, R - 22);
          const [x1, y1] = point(h * 60, R - (h % 6 ? 25 : 28));
          // biome-ignore lint/suspicious/noArrayIndexKey: the 24 hours of the dial
          return <line key={h} x1={x0} y1={y0} x2={x1} y2={y1} className={s.tick} data-main={h % 6 === 0} />;
        })}
        {[0, 6, 12, 18].map((h) => {
          const [x, y] = point(h * 60, R - 37);
          return (
            <text key={h} x={x} y={y + 4} textAnchor="middle" className={s.hour}>
              {String(h).padStart(2, "0")}
            </text>
          );
        })}
        {night && <path d={arc(target.bed, target.wake, OUTER)} className={s.target} />}
        <path d={arc(from, to, R)} className={s.sleep} stroke={`url(#${id}-sleep)`} pathLength={1} />
        {night?.awake.map(([a, b]) => (
          <path key={`${a}-${b}`} d={arc(a, a + Math.max(3, mod(b - a)), R)} className={s.awake} />
        ))}
        {end("bed", from)}
        {end("wake", to)}
      </svg>
      <div className={s.middle}>{children}</div>
    </div>
  );
}
