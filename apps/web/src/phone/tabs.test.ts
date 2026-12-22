import { describe, expect, it } from "vitest";
import { activeTab, backTarget, isTabRoot, MORE, TABS, TITLES, tabsFor } from "./tabs.ts";

describe("phone tabs", () => {
  it("has at most five tabs, Today first, and reaches every screen in two taps", () => {
    for (const many of [false, true]) {
      const tabs = tabsFor(many);
      expect(tabs.length).toBeLessThanOrEqual(5);
      expect(tabs[0]).toMatchObject({ to: "/", label: "Today" });
      const reached = new Set([...tabs.map((t) => t.to), ...MORE.flat().map((x) => x.to)]);
      // Together exists only for two people or more.
      for (const path of Object.keys(TITLES)) expect(reached.has(path)).toBe(many || path !== "/together");
    }
  });

  it("gives Together a tab for two people, in the place of Body", () => {
    expect(activeTab("/together", tabsFor(true))).toBe("together");
    expect(activeTab("/body", tabsFor(true))).toBe("more");
    expect(isTabRoot("/together", tabsFor(true))).toBe(true);
    expect(backTarget("/together", tabsFor(true))).toEqual({ to: "/together", label: "Together" });
    expect(TABS.map((t) => t.id)).toContain("body");
  });

  it("names a tab and a tile on More as the screen that it opens names itself", () => {
    for (const x of [...tabsFor(false), ...tabsFor(true), ...MORE.flat()]) expect(TITLES[x.to]).toBe(x.label);
  });

  it("marks a screen's own tab, and More for every screen reached from there", () => {
    expect(activeTab("/")).toBe("home");
    expect(activeTab("/sleep")).toBe("sleep");
    expect(activeTab("/training/")).toBe("training");
    expect(activeTab("/body")).toBe("body");
    for (const path of [
      "/more",
      "/heart",
      "/week",
      "/move",
      "/patterns",
      "/together",
      "/record",
      "/settings",
    ])
      expect(activeTab(path)).toBe("more");
  });

  it("gives a way back from every screen that is not a tab's own", () => {
    expect(isTabRoot("/")).toBe(true);
    expect(isTabRoot("/more")).toBe(true);
    expect(isTabRoot("/heart")).toBe(false);
    // From a tile on Today the way back is Today; from a tile on More, or from nowhere, it is More.
    expect(backTarget("/")).toEqual({ to: "/", label: "Today" });
    expect(backTarget("/more")).toEqual({ to: "/more", label: "More" });
    expect(backTarget("/sleep")).toEqual({ to: "/sleep", label: "Sleep" });
    expect(backTarget("/heart")).toEqual({ to: "/more", label: "More" });
    expect(backTarget(null)).toEqual({ to: "/more", label: "More" });
  });
});
