/** The phone app's tabs and screens. */

export type TabId = "home" | "together" | "sleep" | "training" | "body" | "more";

/** The five tabs, in order. Today is the person's day; the other three are where a person acts daily. */
export const TABS: Array<{ id: TabId; to: string; label: string }> = [
  { id: "home", to: "/", label: "Today" },
  { id: "sleep", to: "/sleep", label: "Sleep" },
  { id: "training", to: "/training", label: "Training" },
  { id: "body", to: "/body", label: "Body" },
  { id: "more", to: "/more", label: "More" },
];

/**
 * The tabs once the portal holds a second person: Together takes the place of Body, which Today's
 * own tile and More still open.
 */
export const TABS_MANY: typeof TABS = [
  { id: "home", to: "/", label: "Today" },
  { id: "together", to: "/together", label: "Together" },
  { id: "sleep", to: "/sleep", label: "Sleep" },
  { id: "training", to: "/training", label: "Training" },
  { id: "more", to: "/more", label: "More" },
];

export const tabsFor = (many: boolean) => (many ? TABS_MANY : TABS);

/** Every screen's title in the bar. */
export const TITLES: Record<string, string> = {
  "/": "Today",
  "/week": "Week",
  "/sleep": "Sleep",
  "/heart": "Heart",
  "/training": "Training",
  "/body": "Body",
  "/move": "Move",
  "/patterns": "Patterns",
  "/together": "Together",
  "/record": "Record",
  "/research": "Research",
  "/settings": "Settings",
  "/more": "More",
};

/** The screens reached from More, in two groups: the data, then the upkeep. */
export const MORE: Array<Array<{ to: string; label: string }>> = [
  [
    { to: "/week", label: "Week" },
    { to: "/heart", label: "Heart" },
    { to: "/move", label: "Move" },
    { to: "/patterns", label: "Patterns" },
    { to: "/body", label: "Body" },
  ],
  [
    { to: "/research", label: "Research" },
    { to: "/record", label: "Record" },
    { to: "/settings", label: "Settings" },
  ],
];

const clean = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path);

/** The tab that is marked for a path: its own tab, or More for every screen reached from there. */
export function activeTab(path: string, tabs = TABS): TabId {
  const p = clean(path);
  return tabs.find((t) => t.to === p)?.id ?? "more";
}

/** A tab's own screen has no way back; every other screen has. */
export function isTabRoot(path: string, tabs = TABS): boolean {
  const p = clean(path);
  return tabs.some((t) => t.to === p);
}

/**
 * Where the back button goes: to the screen the person came from when that was a tab's own screen
 * (Home for a tile, More for a row), and else to More.
 */
export function backTarget(prev: string | null, tabs = TABS): { to: string; label: string } {
  const p = prev ? clean(prev) : null;
  if (p && isTabRoot(p, tabs)) return { to: p, label: TITLES[p] ?? "Back" };
  return { to: "/more", label: "More" };
}
