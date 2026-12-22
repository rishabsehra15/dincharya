import { describe, expect, it } from "vitest";
import { normaliseBase, routerBase, withBase } from "./base.ts";

describe("base path", () => {
  it("gives a base one slash at each end", () => {
    expect(normaliseBase(undefined)).toBe("/");
    expect(normaliseBase("")).toBe("/");
    expect(normaliseBase("/")).toBe("/");
    expect(normaliseBase("health")).toBe("/health/");
    expect(normaliseBase("/health")).toBe("/health/");
    expect(normaliseBase("//health//")).toBe("/health/");
  });

  it("puts every API path under the base", () => {
    expect(withBase("/api/status", "/")).toBe("/api/status");
    expect(withBase("/api/status", "/health/")).toBe("/health/api/status");
    expect(withBase("api/today?date=2026-11-30", "/health/")).toBe("/health/api/today?date=2026-11-30");
  });

  it("gives the router a base with no slash at the end", () => {
    expect(routerBase("/")).toBe("/");
    expect(routerBase("/health/")).toBe("/health");
  });
});
