import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

/** The content width of an element in pixels; `fallback` until it has been measured. */
export function useWidth<T extends HTMLElement>(fallback: number, min = 0): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setW(Math.max(min, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return [ref, w];
}

/** The font of a piece of chart text, as its style sheet sets it. */
export interface TextFont {
  px: number;
  weight: number;
}

/** The width of a text in pixels, rounded up. */
export type Ruler = (text: string, font: TextFont) => number;

/**
 * Where nothing can measure a text (a test without a screen, or a chart that is not on the page
 * yet), a character is taken to be this wide, in ems. No font of the app is wider on average, so
 * a text is never given too little room.
 */
const SAFE_EM = 0.66;

/**
 * The charts draw numbers with tabular figures, and a canvas knows only the proportional ones. A
 * tabular digit is as wide as a zero, so every digit is measured as a zero. A mark between the
 * digits (a comma, a point, a colon) is wider too in a font with tabular figures: by this much,
 * in ems, at most.
 */
const TABULAR_MARK_EM = 0.08;

let pen: CanvasRenderingContext2D | null = null;

/** The width of `text` on a canvas, in `font` at `px`; null where there is no canvas. */
function onCanvas(text: string, font: string, px: number): number | null {
  if (typeof CanvasRenderingContext2D === "undefined") return null;
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return null;
  pen.font = font;
  const marks = text.match(/\d[.,:](?=\d)/g)?.length ?? 0;
  return pen.measureText(text.replace(/\d/g, "0")).width + marks * px * TABULAR_MARK_EM;
}

/**
 * Measures text as the element draws it, so that a chart can keep room for its labels from their
 * real widths: on a canvas, in the element's own font family. The family is read again when
 * `redo` changes, and the chart is drawn again when a web font has loaded, because the same text
 * is wider or narrower in the font that stood in for it.
 */
export function useRuler(ref: RefObject<Element | null>, redo: unknown): Ruler {
  /** Null until the element is on the page. */
  const [face, setFace] = useState<string | null>(null);
  const [, setLoaded] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `redo` says when to read the family again
  useLayoutEffect(() => {
    if (ref.current) setFace(getComputedStyle(ref.current).fontFamily);
  }, [ref, redo]);
  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;
    const again = () => setLoaded((n) => n + 1);
    fonts.addEventListener("loadingdone", again);
    return () => fonts.removeEventListener("loadingdone", again);
  }, []);
  return (text, font) => {
    const measured = face === null ? null : onCanvas(text, `${font.weight} ${font.px}px ${face}`, font.px);
    return Math.ceil(measured ?? text.length * font.px * SAFE_EM);
  };
}
