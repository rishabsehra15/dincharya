import { describe, expect, it } from "vitest";
import { CHECK, fileName, fitsOneWindow, parseArgs } from "./shot.mjs";

describe("shot", () => {
  it("reads the size, the person and the pages", () => {
    const o = parseArgs([
      "--out",
      "/tmp/x",
      "--viewport",
      "360x780",
      "--dpr",
      "3",
      "--touch",
      "--person",
      "maya",
      "--full",
      "--check",
      "http://127.0.0.1:5173/",
      "http://127.0.0.1:5173/sleep",
    ]);
    expect(o).toMatchObject({
      out: "/tmp/x",
      width: 360,
      height: 780,
      dpr: 3,
      touch: true,
      person: "maya",
      full: true,
      check: true,
      click: null,
      scroll: 0,
    });
    expect(o.urls).toEqual(["http://127.0.0.1:5173/", "http://127.0.0.1:5173/sleep"]);
  });

  it("starts from a phone-size screen and refuses what it cannot use", () => {
    expect(parseArgs(["--out", "d", "http://x.test/"])).toMatchObject({
      width: 390,
      height: 844,
      wait: 1200,
    });
    expect(() => parseArgs(["http://x.test/"])).toThrow("--out <dir> is required");
    expect(() => parseArgs(["--out", "d"])).toThrow("at least one URL");
    expect(() => parseArgs(["--out", "d", "--viewport", "wide", "http://x.test/"])).toThrow("390x844");
    expect(() => parseArgs(["--out", "d", "--speed", "http://x.test/"])).toThrow("unknown option --speed");
    expect(() => parseArgs(["--out"])).toThrow("--out needs a value");
  });

  it("names a picture after the size, the person and the page", () => {
    const o = parseArgs(["--out", "d", "--person", "me", "http://x.test/"]);
    expect(fileName(o, "http://127.0.0.1:5173/")).toBe("390x844-me-today.png");
    expect(fileName(o, "http://127.0.0.1:5173/health/sleep")).toBe("390x844-me-health-sleep.png");
    expect(fileName(o, "http://127.0.0.1:5173/?date=2026-11-30")).toBe(
      "390x844-me-today-date-2026-11-30.png",
    );
    expect(fileName({ ...o, person: null, click: "button" }, "http://x.test/more")).toBe(
      "390x844-default-more-open.png",
    );
  });

  it("takes a selector of the details to open before the picture", () => {
    const o = parseArgs(["--out", "d", "--open", "details.table", "http://x.test/sleep"]);
    expect(o.open).toBe("details.table");
    expect(parseArgs(["--out", "d", "http://x.test/"]).open).toBeNull();
    expect(fileName(o, "http://x.test/sleep")).toBe("390x844-default-sleep-open.png");
    expect(() => parseArgs(["--out", "d", "--open"])).toThrow("--open needs a value");
  });

  it("takes a whole page in one window as tall as the page, while Chrome can draw that size", () => {
    // A picture is at most 16,384 device pixels high.
    expect(fitsOneWindow(5584, 2)).toBe(true);
    expect(fitsOneWindow(8192, 2)).toBe(true);
    expect(fitsOneWindow(8193, 2)).toBe(false);
    expect(fitsOneWindow(12000, 1)).toBe(true);
    expect(fitsOneWindow(0, 2)).toBe(false);
  });

  it("measures sideways overflow against the layout width, not the window that grows with the page", () => {
    // Arrange: a phone page 83 px too wide. Under phone emulation the window's inner width grows
    // to the page's width, so only the document's own client width still says 390.
    const page = (scrollWidth, clientWidth, innerWidth) => {
      const run = new Function("document", "window", "getComputedStyle", `return ${CHECK};`);
      const doc = {
        documentElement: { scrollWidth, clientWidth },
        body: {},
        querySelectorAll: () => [],
      };
      return JSON.parse(run(doc, { innerWidth }, () => ({})));
    };

    // Act and assert
    expect(page(473, 390, 473).overflow).toBe(83);
    expect(page(390, 390, 390).overflow).toBe(0);
  });
});
