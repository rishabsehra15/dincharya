import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Lens } from "./Lens.tsx";

/** A pane of glass with a lens in it, as the sidebar and the phone's tabs have. */
function Pane() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} data-testid="pane" style={{ borderTopLeftRadius: "20px" }}>
      <Lens of={ref} />
    </div>
  );
}

/** What the canvas was asked to draw: one map of the bend for each size. */
let maps: Array<{ w: number; h: number; data: Uint8ClampedArray }>;
let resized = () => {};
let stopped = false;

/** A browser that bends, or not, with the pane `w` by `h` px. */
function browser({
  bends,
  w = 80,
  h = 60,
  draws = true,
}: {
  bends: boolean;
  w?: number;
  h?: number;
  draws?: boolean;
}) {
  const size = { w, h };
  maps = [];
  stopped = false;
  if (bends) Object.defineProperty(navigator, "userAgentData", { configurable: true, value: {} });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => size.w);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => size.h);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(tell: () => void) {
        resized = tell;
      }
      observe() {}
      disconnect() {
        stopped = true;
      }
    },
  );
  const pen = {
    createImageData: (cw: number, ch: number) => ({
      data: new Uint8ClampedArray(cw * ch * 4),
      width: cw,
      height: ch,
    }),
    putImageData: (img: { data: Uint8ClampedArray; width: number; height: number }) =>
      maps.push({ w: img.width, h: img.height, data: img.data }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue((draws ? pen : null) as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(
    () => `data:image/png,${maps.length}`,
  );
  return size;
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "userAgentData");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pane = (container: HTMLElement) => container.querySelector("[data-testid='pane']") as HTMLElement;

describe("Lens: where the browser cannot bend", () => {
  it("draws nothing and leaves the pane as it is, with its blur", () => {
    browser({ bends: false });
    const { container } = render(<Pane />);
    expect(pane(container)).toBeEmptyDOMElement();
    expect(pane(container)).not.toHaveAttribute("data-lens");
    expect(pane(container).style.getPropertyValue("--lens")).toBe("");
    expect(maps).toHaveLength(0);
  });

  it("draws nothing where the browser gives no canvas to draw the bend on", () => {
    browser({ bends: true, draws: false });
    const { container } = render(<Pane />);
    expect(pane(container)).toBeEmptyDOMElement();
    expect(pane(container)).not.toHaveAttribute("data-lens");
  });

  it("draws nothing while the pane has no size, and bends it once it has", () => {
    const size = browser({ bends: true, w: 0, h: 0 });
    const { container } = render(<Pane />);
    expect(pane(container)).toBeEmptyDOMElement();
    size.w = 80;
    size.h = 60;
    act(() => resized());
    expect(pane(container)).toHaveAttribute("data-lens");
  });
});

describe("Lens: where the browser can bend", () => {
  it("ties the pane to a filter of the pane's own size", () => {
    browser({ bends: true });
    const { container } = render(<Pane />);
    const filter = container.querySelector("filter") as SVGFilterElement;
    expect(pane(container).style.getPropertyValue("--lens")).toBe(`url(#${filter.id})`);
    expect(pane(container)).toHaveAttribute("data-lens");
    expect([filter.getAttribute("width"), filter.getAttribute("height")]).toEqual(["80", "60"]);
    // The drawing takes no room and is hidden from a screen reader.
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("svg")).toHaveAttribute("width", "0");
  });

  it("bends the light at the rim along its normal, and leaves the middle alone", () => {
    // Arrange and act
    browser({ bends: true });
    render(<Pane />);
    const { data, w } = maps[0] as (typeof maps)[number];
    /** The shift at a point: to the side and up or down. 128 is none. */
    const at = (x: number, y: number) => [...data.slice((y * w + x) * 4, (y * w + x) * 4 + 2)];

    // Assert: nothing in the middle, where the text is.
    expect(at(40, 30)).toEqual([128, 128]);
    // At the left rim only to the side, at the right rim the other way.
    const [left, right, top, bottom] = [at(0, 30), at(79, 30), at(40, 0), at(40, 59)] as number[][];
    expect(left?.[0]).toBeGreaterThan(200);
    expect(right?.[0]).toBeLessThan(56);
    expect([left?.[1], right?.[1]]).toEqual([128, 128]);
    // At the top and the bottom only up or down.
    expect(top?.[1]).toBeGreaterThan(200);
    expect(bottom?.[1]).toBeLessThan(56);
    expect([top?.[0], bottom?.[0]]).toEqual([128, 128]);
    // In a round corner both ways at once.
    const [cx, cy] = at(6, 6) as [number, number];
    expect(cx).toBeGreaterThan(150);
    expect(cx).toBe(cy);
    // The bend grows towards the rim.
    expect(at(2, 30)[0]).toBeGreaterThan(at(10, 30)[0] as number);
  });

  it("draws the bend again only when the size of the pane changes", () => {
    const size = browser({ bends: true });
    const { container, unmount } = render(<Pane />);
    act(() => resized());
    expect(maps).toHaveLength(1);
    size.w = 120;
    act(() => resized());
    expect(maps).toHaveLength(2);
    expect(container.querySelector("filter")).toHaveAttribute("width", "120");
    unmount();
    expect(stopped).toBe(true);
  });
});
