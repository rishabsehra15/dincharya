import type { Headroom, Verdict } from "@dincharya/engine";
import { noScore } from "../format.ts";
import { useTween } from "../useTween.ts";
import s from "./Vessel.module.css";

/** One wave, three times as wide as the vessel, so that it can run without a seam. */
const wave = (high: number) =>
  `M0 9 ${Array.from({ length: 6 }, (_, i) => `q25 ${i % 2 ? high : -high} 50 0`).join(" ")} V24 H0 Z`;

/**
 * Headroom as what it is: how full you are today. A glass vessel holds liquid up to the score, in
 * the colour of the day's verdict. A provisional score is clear water: it gives no verdict yet.
 */
export function Vessel({
  score,
  verdict,
  provisional,
  isToday,
  size = "large",
}: {
  score: number | null;
  verdict: Verdict | null;
  provisional: Headroom["provisional"];
  isToday: boolean;
  size?: "large" | "medium";
}) {
  const shown = useTween(score);
  const none = noScore(isToday);
  // A full vessel keeps a little air, so that the surface can still be seen.
  const level = 6 + (score ?? 0) * 0.86;
  return (
    <div
      className={s.vessel}
      style={{ ["--level" as string]: `${level}%` }}
      data-size={size}
      data-verdict={score === null ? "none" : provisional ? "provisional" : (verdict ?? "none")}
      role="img"
      aria-label={
        score === null
          ? `Headroom: ${none.toLowerCase()}`
          : `Headroom ${score} out of 100${provisional ? ", provisional" : ""}`
      }
    >
      <div className={s.inside} aria-hidden="true">
        {score !== null && (
          <div className={s.liquid} style={{ transform: `translateY(${100 - level}%)` }}>
            <svg viewBox="0 0 300 24" preserveAspectRatio="none" className={s.back} aria-hidden="true">
              <path d={wave(7)} />
            </svg>
            <svg viewBox="0 0 300 24" preserveAspectRatio="none" className={s.front} aria-hidden="true">
              <path d={wave(6)} />
            </svg>
          </div>
        )}
      </div>
      <div className={s.shine} aria-hidden="true" />
      {/* The number stands in the glass: ink above the surface, white below it. */}
      {(score === null ? ["dry"] : ["dry", "wet"]).map((where) => (
        <div key={where} className={s.text} data-where={where} aria-hidden="true">
          {score === null ? (
            <span className={s.wait}>{none}</span>
          ) : (
            <b className={s.n} data-provisional={provisional ? "" : undefined}>
              {shown}
            </b>
          )}
          <span className={s.of}>{provisional ? "Provisional" : "Headroom"}</span>
        </div>
      ))}
    </div>
  );
}
