import { describe, expect, it } from "vitest";
import { z } from "zod";
import { plainError } from "./errors.ts";

describe("plainError", () => {
  const schema = z.object({
    name: z.string().min(1, "enter a name"),
    goal: z.object({ low: z.number(), high: z.number() }),
    a: z.number(),
    b: z.number(),
  });
  const fail = (v: unknown) => schema.safeParse(v).error as Error;

  it("names the field and what is wrong with it", () => {
    expect(plainError(fail({ name: "", goal: { low: 1, high: 2 }, a: 1, b: 1 }))).toBe("name: enter a name");
    expect(plainError(fail({ name: "x", goal: { low: "1", high: 2 }, a: 1, b: 1 }))).toMatch(/^goal\.low: /);
  });

  it("shows three problems and counts the rest", () => {
    const text = plainError(fail({ name: "", goal: {}, a: "x", b: "y" }));
    expect(text.split("; ")).toHaveLength(4);
    expect(text).toMatch(/; and 2 more$/);
    expect(text).not.toContain("{");
  });

  it("leaves every other error as it is", () => {
    expect(plainError(new Error("Google ended this login."))).toBe("Google ended this login.");
    const empty = Object.assign(new Error("odd"), { name: "ZodError", issues: [] });
    expect(plainError(empty)).toBe("odd");
  });
});
