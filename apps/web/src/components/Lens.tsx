import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/** How far in from the edge the glass bends the light, and how much, in px. */
const RIM = 16;
const BEND = 34;

/** Only Chromium draws an SVG filter in `backdrop-filter`; the others would show no blur at all. */
const canBend = () => typeof navigator !== "undefined" && "userAgentData" in navigator;

/**
 * A map of how a pane of rounded glass bends what is behind it: nothing in the middle, more and
 * more towards the rim, along the normal of the edge. Red is the shift to the side, green the
 * shift up or down; half is none.
 */
function bendMap(w: number, h: number, r: number): string | null {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) return null;
  const img = g.createImageData(w, h);
  const px = img.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // The distance to the edge of a rounded box, and the direction to it.
      const dx = x + 0.5 - w / 2;
      const dy = y + 0.5 - h / 2;
      const qx = Math.abs(dx) - (w / 2 - r);
      const qy = Math.abs(dy) - (h / 2 - r);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const len = Math.hypot(ox, oy);
      const inside = r - (len + Math.min(Math.max(qx, qy), 0));
      const k = Math.max(0, 1 - inside / RIM);
      const m = k * k;
      const nx = len > 0 ? (ox / len) * Math.sign(dx) : qx > qy ? Math.sign(dx) : 0;
      const ny = len > 0 ? (oy / len) * Math.sign(dy) : qx > qy ? 0 : Math.sign(dy);
      const i = (y * w + x) * 4;
      px[i] = 128 - nx * m * 127;
      px[i + 1] = 128 - ny * m * 127;
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return c.toDataURL();
}

/**
 * Gives a glass element a real edge: what passes under its rim is bent, as through the edge of a
 * lens. Where the browser cannot, the element stays as it is, with its blur.
 */
export function Lens({ of }: { of: RefObject<HTMLElement | null> }) {
  const id = `lens-${useId().replace(/[^a-z0-9]/gi, "")}`;
  const [map, setMap] = useState<{ url: string; w: number; h: number } | null>(null);
  const size = useRef("");
  // The lens stands inside its pane, and React sets the pane's ref after the layout effects of what is in it.
  useEffect(() => {
    const el = of.current;
    if (!el || !canBend()) return;
    const measure = () => {
      const w = Math.round(el.offsetWidth);
      const h = Math.round(el.offsetHeight);
      if (!w || !h || size.current === `${w}x${h}`) return;
      size.current = `${w}x${h}`;
      const r = Math.min(Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
      const url = bendMap(w, h, r);
      if (url) setMap({ url, w, h });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [of]);
  useLayoutEffect(() => {
    const el = of.current;
    if (!el || !map) return;
    el.style.setProperty("--lens", `url(#${id})`);
    el.dataset.lens = "";
  }, [of, map, id]);
  if (!map) return null;
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <filter
        id={id}
        x="0"
        y="0"
        width={map.w}
        height={map.h}
        filterUnits="userSpaceOnUse"
        primitiveUnits="userSpaceOnUse"
        colorInterpolationFilters="sRGB"
      >
        <feImage href={map.url} x="0" y="0" width={map.w} height={map.h} result="map" />
        <feDisplacementMap
          in="SourceGraphic"
          in2="map"
          scale={BEND}
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>
    </svg>
  );
}
