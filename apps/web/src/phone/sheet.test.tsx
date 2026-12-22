/**
 * The sheet that every note, table and form opens in: the ways to close it, the pull on its head,
 * and the focus, which it holds and gives back.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sheet } from "./Sheet.tsx";
import { rubber } from "./useSwipe.ts";

const css = readFileSync(join(import.meta.dirname, "Sheet.module.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** A screen with motion, or with motion reduced, where a sheet closes at once. */
const motion = (reduced: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce") }));

function open() {
  const onClose = vi.fn();
  const view = render(
    <Sheet title="Show" onClose={onClose}>
      <p>Inside</p>
    </Sheet>,
  );
  return { onClose, ...view };
}

const sheet = () => screen.getByRole("dialog", { name: "Show" });
const head = () => screen.getByRole("heading", { name: "Show" }).parentElement as HTMLElement;
/** Where the sheet stands, in px down from its place; 0 when it is in it. */
const shift = () => Number.parseFloat(sheet().style.translate.split(" ")[1] ?? "0");

/** A finger on the head of the sheet, at `y` px and `ms` after it came down. */
function finger(type: "pointerDown" | "pointerMove" | "pointerUp", y: number, ms: number, on = head()) {
  const e = createEvent[type](on, { clientY: y, pointerId: 1, pointerType: "touch" });
  // An event at 0 has no time for React, which then takes the clock's.
  Object.defineProperty(e, "timeStamp", { value: 1000 + ms });
  fireEvent(on, e);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the ways to close a sheet", () => {
  it("closes on a tap outside, on Close and on Escape", async () => {
    for (const close of [
      () => fireEvent.click(sheet().parentElement as HTMLElement),
      () => fireEvent.click(screen.getByRole("button", { name: "Close" })),
      () => fireEvent.keyDown(sheet(), { key: "Escape" }),
    ]) {
      // Arrange
      const { onClose, unmount } = open();

      // Act
      close();

      // Assert
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      unmount();
    }
  });

  it("stays open on a tap inside it", () => {
    const { onClose } = open();
    fireEvent.click(screen.getByText("Inside"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("slides away before it is gone, and is gone at once when motion is reduced", () => {
    // Arrange
    vi.useFakeTimers();
    motion(false);
    const { onClose, unmount } = open();

    // Act and assert
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(sheet().parentElement).toHaveAttribute("data-closing");
    expect(onClose).not.toHaveBeenCalled();
    vi.advanceTimersByTime(180);
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();

    motion(true);
    const still = open();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(still.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the pull on the head of a sheet", () => {
  it("follows the finger down, and closes when it is let go far enough down", () => {
    // Arrange
    motion(true);
    const { onClose } = open();

    // Act: slow enough to be no flick.
    finger("pointerDown", 300, 0);
    finger("pointerMove", 380, 400);

    // Assert: the sheet is where the finger is, and nothing closes while the finger is down.
    expect(shift()).toBe(80);
    expect(sheet().style.transition).toBe("none");
    finger("pointerMove", 420, 800);
    expect(shift()).toBe(120);
    expect(onClose).not.toHaveBeenCalled();
    finger("pointerUp", 420, 1000);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("goes back to its place after a short, slow pull", () => {
    motion(true);
    const { onClose } = open();

    finger("pointerDown", 300, 0);
    finger("pointerMove", 360, 400);
    finger("pointerUp", 360, 500);

    expect(onClose).not.toHaveBeenCalled();
    expect(sheet().style.translate).toBe("");
    expect(sheet().style.transition).toContain("translate");
  });

  it("closes on a short, quick flick down", () => {
    motion(true);
    const { onClose } = open();

    finger("pointerDown", 300, 0);
    finger("pointerMove", 350, 40);
    finger("pointerUp", 350, 60);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("gives way like a band when it is pulled up, and never closes from there", () => {
    motion(true);
    const { onClose } = open();

    finger("pointerDown", 300, 0);
    finger("pointerMove", 100, 40);
    expect(shift()).toBeCloseTo(rubber(-200, 40), 1);
    expect(shift()).toBeGreaterThan(-40);
    finger("pointerUp", 100, 50);

    expect(onClose).not.toHaveBeenCalled();
    expect(shift()).toBe(0);
  });

  it("goes back to its place when the browser takes the finger over", () => {
    motion(true);
    const { onClose } = open();

    finger("pointerDown", 300, 0);
    finger("pointerMove", 480, 400);
    fireEvent.pointerCancel(head());
    expect(shift()).toBe(0);
    // What the finger does after that is not a pull.
    finger("pointerMove", 500, 500);
    finger("pointerUp", 500, 600);

    expect(shift()).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("starts on the head only: not on Close, not in the text, and not with a mouse", () => {
    motion(true);
    const { onClose } = open();

    for (const on of [screen.getByRole("button", { name: "Close" }), screen.getByText("Inside")]) {
      finger("pointerDown", 300, 0, on);
      finger("pointerMove", 460, 400, on);
      expect(shift()).toBe(0);
      finger("pointerUp", 460, 500, on);
    }
    fireEvent.pointerDown(head(), { clientY: 300, pointerType: "mouse" });
    fireEvent.pointerMove(head(), { clientY: 460, pointerType: "mouse" });
    expect(shift()).toBe(0);
    fireEvent.pointerUp(head(), { clientY: 460, pointerType: "mouse" });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows a handle where the head can be pulled, and none on a wide screen", () => {
    const wide = css.indexOf("@media (min-width: 900px)");
    const handle = (text: string) => /\.head::before \{([^}]*)\}/.exec(text)?.[1];

    expect(handle(css.slice(0, wide))).toMatch(/content:\s*""/);
    expect(handle(css.slice(wide))).toMatch(/display:\s*none/);
    // The browser leaves the finger on the head to the sheet, and does not scroll with it.
    expect(/\.head \{([^}]*)\}/.exec(css.slice(0, wide))?.[1]).toMatch(/touch-action:\s*none/);
  });
});

/** A page with a button that opens a sheet, and a link outside it. */
function Card() {
  const [on, setOn] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOn(true)}>
        Open
      </button>
      <a href="/elsewhere">Elsewhere</a>
      {on && (
        <Sheet title="Show" onClose={() => setOn(false)}>
          <a href="/first">First</a>
          <button type="button">Last</button>
        </Sheet>
      )}
    </>
  );
}

describe("the focus and the page under a sheet", () => {
  it("holds the focus while it is open, in both directions, and gives it back", async () => {
    // Arrange
    motion(true);
    const user = userEvent.setup();
    render(<Card />);
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(sheet()).toHaveFocus();

    // Act and assert: Close is the first control, and Shift with Tab goes from it to the last.
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Last" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
  });

  it("keeps the page under it from scrolling, only while it is open", async () => {
    motion(true);
    const user = userEvent.setup();
    render(<Card />);
    const page = document.documentElement;

    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(page).toHaveAttribute("data-sheet");
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(page).not.toHaveAttribute("data-sheet");
  });
});
