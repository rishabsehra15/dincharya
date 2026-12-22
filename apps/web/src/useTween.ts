import { useEffect, useRef, useState } from "react";

const MS = 420;
const still = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? true;

/**
 * A number that runs to its new value, so that the eye sees which way a score went when the day
 * or the person changes. It starts at its value, and jumps when motion is reduced.
 */
export function useTween(value: number | null): number | null {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    from.current = value;
    if (value === null || start === null || start === value || still()) return setShown(value);
    let frame = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / MS));
      setShown(Math.round(start + (value - start) * (1 - (1 - k) ** 3)));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      setShown(value);
    };
  }, [value]);
  return shown;
}
