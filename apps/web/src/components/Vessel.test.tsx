import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Vessel } from "./Vessel.tsx";

const vessel = (props: Partial<Parameters<typeof Vessel>[0]>) =>
  render(<Vessel score={72} verdict="go" provisional={null} isToday {...props} />).container;
const root = () => screen.getByRole("img");
/** How much of the glass is full, in percent. */
const level = () => Number.parseFloat(root().style.getPropertyValue("--level"));

describe("Vessel", () => {
  it("says the score in words, and shows the number once above and once below the surface", () => {
    const container = vessel({});
    expect(root()).toHaveAccessibleName("Headroom 72 out of 100");
    expect(root()).toHaveAttribute("data-verdict", "go");
    const numbers = [...container.querySelectorAll("b")];
    expect(numbers.map((n) => n.textContent)).toEqual(["72", "72"]);
    // The picture's own text is hidden: the name says it once.
    for (const n of numbers) expect(n.closest("[aria-hidden]")).not.toBeNull();
  });

  it("is fuller for a higher score, and keeps the surface in sight at both ends", () => {
    const levels = [0, 40, 72, 100].map((score) => {
      const { unmount } = render(<Vessel score={score} verdict="go" provisional={null} isToday />);
      const at = level();
      unmount();
      return at;
    });
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(new Set(levels).size).toBe(4);
    expect(levels[0]).toBeGreaterThan(0);
    expect(levels[3]).toBeLessThan(100);
  });

  it("gives a provisional score no colour of a verdict, and says that it is provisional", () => {
    vessel({ provisional: { nights: 5, needed: 14 }, verdict: "go" });
    expect(root()).toHaveAccessibleName("Headroom 72 out of 100, provisional");
    expect(root()).toHaveAttribute("data-verdict", "provisional");
    expect(screen.getAllByText("Provisional")).toHaveLength(2);
  });

  it("is empty without a score, and says whether one can still come", () => {
    const { rerender, container } = render(<Vessel score={null} verdict={null} provisional={null} isToday />);
    expect(root()).toHaveAccessibleName("Headroom: not yet");
    expect(root()).toHaveAttribute("data-verdict", "none");
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.getByText("Not yet")).toBeInTheDocument();
    // A day that is over has no score to wait for.
    rerender(<Vessel score={null} verdict={null} provisional={null} isToday={false} />);
    expect(root()).toHaveAccessibleName("Headroom: no score");
  });

  it("has no colour of a verdict for a score that comes without one", () => {
    vessel({ verdict: null });
    expect(root()).toHaveAttribute("data-verdict", "none");
  });

  it("follows the score when the day changes", () => {
    const { rerender, container } = render(<Vessel score={72} verdict="go" provisional={null} isToday />);
    const before = level();
    rerender(<Vessel score={35} verdict="rest" provisional={null} isToday={false} size="medium" />);
    expect(container.querySelector("b")).toHaveTextContent("35");
    expect(level()).toBeLessThan(before);
    expect(root()).toHaveAttribute("data-verdict", "rest");
    expect(root()).toHaveAttribute("data-size", "medium");
  });
});
