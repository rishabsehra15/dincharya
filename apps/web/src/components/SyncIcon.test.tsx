import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncIcon } from "./SyncIcon.tsx";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** What the mark shows: a check, or the sync's arrows, turning or at rest. */
const shown = (container: HTMLElement) => {
  const icon = container.querySelector("svg");
  if (icon?.classList.contains("lucide-check")) return "check";
  return /turning/.test(icon?.getAttribute("class") ?? "") ? "turning" : "at rest";
};

describe("SyncIcon", () => {
  it("turns while a sync runs, is a check for a moment when it is done, then rests", () => {
    const { container, rerender } = render(<SyncIcon running={false} size={16} />);
    expect(shown(container)).toBe("at rest");
    rerender(<SyncIcon running size={16} />);
    expect(shown(container)).toBe("turning");
    rerender(<SyncIcon running={false} size={16} />);
    expect(shown(container)).toBe("check");
    act(() => void vi.advanceTimersByTime(1500));
    expect(shown(container)).toBe("check");
    act(() => void vi.advanceTimersByTime(200));
    expect(shown(container)).toBe("at rest");
  });

  it("shows no check for a sync that it did not see run", () => {
    const { container, rerender } = render(<SyncIcon running={false} size={16} />);
    rerender(<SyncIcon running={false} size={20} />);
    expect(shown(container)).toBe("at rest");
  });

  it("turns at once when the next sync starts while the check is still there", () => {
    const { container, rerender } = render(<SyncIcon running size={16} />);
    rerender(<SyncIcon running={false} size={16} />);
    expect(shown(container)).toBe("check");
    rerender(<SyncIcon running size={16} />);
    expect(shown(container)).toBe("turning");
    // The timer of the first check does not end the second one early.
    act(() => void vi.advanceTimersByTime(1500));
    rerender(<SyncIcon running={false} size={16} />);
    act(() => void vi.advanceTimersByTime(1500));
    expect(shown(container)).toBe("check");
  });

  it("is a picture only: the button around it says what it does", () => {
    const { container } = render(<SyncIcon running size={16} />);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("svg")).toHaveAttribute("width", "16");
  });
});
