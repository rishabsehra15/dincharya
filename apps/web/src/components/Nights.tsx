import type { ReactNode } from "react";
import { dayOfMonth, shortDate, weekdayLetter } from "../format.ts";
import s from "./Nights.module.css";
import { clockText } from "./SleepDial.tsx";
import { useReading } from "./useReading.ts";
import { useWidth } from "./useWidth.ts";

/** One night of one person: minutes after 18:00, and the stretches awake in it. */
export interface NightBar {
  start: number;
  end: number;
  awake?: ReadonlyArray<readonly [number, number]>;
  naps?: ReadonlyArray<readonly [number, number]>;
}

const LEFT = 40;
const RIGHT = 6;
const FOOT = 34;
const TOP = 8;
/** The clock starts at 18:00. */
const clock = (after18: number) => clockText(after18 + 18 * 60);

interface Props {
  nights: Array<{ date: string; free?: boolean; bars: Array<NightBar | null> }>;
  /** The window that sleep should fill, in minutes after 18:00. */
  target?: { bed: number; wake: number; bedText: string; wakeText: string };
  /** A colour a person; without it the one person's sleep has the colours of sleep. */
  colors?: string[];
  height: number;
  /** The picture in a sentence. */
  label: string;
  /** What to say about the night that is read. */
  read: (i: number) => ReactNode;
}

/**
 * Nights side by side, the evening at the top and the morning at the bottom: each is a capsule
 * from falling asleep to waking, against the target window. With several people each night holds
 * one capsule a person, in that person's colour.
 */
export function Nights(props: Props) {
  // The picture measures its place when it comes on the page: it comes with the first night.
  return props.nights.some((x) => x.bars.some((b) => b !== null)) ? <Clock {...props} /> : null;
}

function Clock({ nights, target, colors, height, label, read }: Props) {
  const [ref, W] = useWidth<HTMLDivElement>(600, 240);
  const n = nights.length;
  const per = Math.max(1, (W - LEFT - RIGHT) / Math.max(1, n));
  const { at, handlers } = useReading(n, (x) => Math.floor((x - LEFT) / per));
  const bars = nights.flatMap((x) => x.bars.filter((b): b is NightBar => b !== null));
  // A nap in the afternoon does not stretch the clock of the nights: it is said in the reading.
  const wake = target ? (target.wake < target.bed ? target.wake + 1440 : target.wake) : null;
  const from = Math.min(...bars.map((b) => b.start), target?.bed ?? Number.POSITIVE_INFINITY) - 20;
  const to = Math.max(...bars.map((b) => b.end), wake ?? 0) + 20;
  const y = (m: number) => TOP + ((m - from) / (to - from)) * (height - TOP - FOOT);
  const hours: number[] = [];
  for (let h = Math.ceil(from / 180) * 180; h <= to; h += 180) hours.push(h);
  const people = Math.max(1, ...nights.map((x) => x.bars.length));
  const room = Math.min(people > 1 ? 24 : 18, per * (people > 1 ? 0.78 : 0.62));
  const wide = people > 1 ? (room - 2 * (people - 1)) / people : room;
  // As many day labels as fit, counted from the newest night.
  const every = Math.max(1, Math.ceil(26 / per));
  const pick = colors ? null : "sleep";
  return (
    <div ref={ref} className={s.nights}>
      <svg
        width={W}
        height={height}
        role="img"
        aria-label={label}
        tabIndex={0}
        className={s.svg}
        {...handlers}
      >
        <defs>
          <linearGradient id="night-sleep" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--sleep-1)" />
            <stop offset="1" stopColor="var(--sleep-2)" />
          </linearGradient>
        </defs>
        {hours.map((h) => (
          <g key={h}>
            <line x1={LEFT} x2={W} y1={y(h)} y2={y(h)} className={s.hour} />
            <text x={0} y={y(h) + 4} className={s.tick}>
              {clock(h)}
            </text>
          </g>
        ))}
        {target && wake !== null && (
          <rect
            x={LEFT}
            width={W - LEFT}
            y={y(target.bed)}
            height={y(wake) - y(target.bed)}
            rx={10}
            className={s.target}
          />
        )}
        {at !== null && (
          <rect x={LEFT + at * per} width={per} y={0} height={height} rx={8} className={s.column} />
        )}
        {nights.map((night, i) => (
          <g
            key={night.date}
            className={s.night}
            style={{ ["--i" as string]: i }}
            opacity={at === null || at === i ? 1 : 0.5}
          >
            {night.bars.map((b, k) => {
              if (!b) return null;
              const x = LEFT + (i + 0.5) * per - room / 2 + k * (wide + 2);
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: one bar a person, always in the same order
                <g key={k}>
                  <rect
                    x={x}
                    y={y(b.start)}
                    width={wide}
                    height={Math.max(wide, y(b.end) - y(b.start))}
                    rx={wide / 2}
                    fill={pick ? "url(#night-sleep)" : colors?.[k]}
                  />
                  {b.awake?.map(([a, z]) => (
                    <rect
                      key={`${a}-${z}`}
                      x={x}
                      y={y(a)}
                      width={wide}
                      height={Math.max(1.5, y(z) - y(a))}
                      className={s.awake}
                    />
                  ))}
                  {b.naps
                    ?.filter(([a, z]) => a >= from && z <= to)
                    .map(([a, z]) => (
                      <rect
                        key={`${a}-${z}`}
                        x={x}
                        y={y(a)}
                        width={wide}
                        height={Math.max(wide, y(z) - y(a))}
                        rx={wide / 2}
                        className={s.nap}
                      />
                    ))}
                </g>
              );
            })}
            {(n - 1 - i) % every === 0 && (
              <text x={LEFT + (i + 0.5) * per} y={height - 18} textAnchor="middle" className={s.day}>
                <tspan>{weekdayLetter(night.date).charAt(0)}</tspan>
                <tspan x={LEFT + (i + 0.5) * per} dy={14} data-free={night.free || undefined}>
                  {dayOfMonth(night.date)}
                </tspan>
              </text>
            )}
          </g>
        ))}
      </svg>
      {at !== null && (
        <div
          className={s.tip}
          role="status"
          style={
            LEFT + (at + 0.5) * per > W / 2
              ? { right: W - LEFT - at * per + 8 }
              : { left: LEFT + (at + 1) * per + 8 }
          }
        >
          <b>{shortDate(nights[at]?.date ?? "")}</b>
          {read(at)}
        </div>
      )}
    </div>
  );
}
