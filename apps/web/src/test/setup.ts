import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has no ResizeObserver; charts only need it to exist.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

// jsdom's own window is narrow and moves. A test that says nothing of the reader has the website on a
// wide screen, with no motion to wait for; one that does stubs this itself.
window.matchMedia = ((media: string) => ({
  media,
  matches: true,
  addEventListener() {},
  removeEventListener() {},
})) as unknown as typeof window.matchMedia;

afterEach(cleanup);
