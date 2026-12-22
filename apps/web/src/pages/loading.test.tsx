/** What every section does before its view is there, when it fails, and when a later one fails. */

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  bodyView,
  heartView,
  moveView,
  patternsView,
  recordView,
  sleepView,
  togetherView,
  trainingView,
  weekView,
} from "./fixtures.ts";
import { json, open, reset } from "./testing.ts";

afterEach(reset);

const PAGES: Array<[string, string, unknown]> = [
  ["week", "This week", weekView()],
  ["sleep", "Sleep", sleepView()],
  ["heart", "Heart", heartView()],
  ["training", "Training", trainingView()],
  ["body", "Body", bodyView()],
  ["move", "Move", moveView()],
  ["patterns", "Patterns", patternsView()],
  ["record", "Record", recordView()],
  ["together", "Together", togetherView()],
];

describe.each(PAGES)("the %s page", (name, title, view) => {
  it("says that it loads, then what failed, and shows the page after a second try", async () => {
    // Arrange: the portal fails once.
    let down = true;
    open(
      `/${name}`,
      {},
      { answers: { [`/api/${name}`]: () => (down ? json({ error: "No such table." }, 500) : json(view)) } },
    );
    const main = within(await screen.findByRole("main"));
    expect(main.getByRole("status", { name: "Loading" })).toHaveAttribute("aria-busy", "true");

    // Act and assert
    const failed = await main.findByRole("alert");
    expect(failed).toHaveTextContent("The page could not be loaded.");
    expect(within(failed).getByText("No such table.")).not.toBeVisible();
    down = false;
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(await main.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    expect(main.queryByText("The page could not be loaded.")).toBeNull();
  });

  it("keeps what it shows when a refresh fails", async () => {
    // Arrange
    let down = false;
    const { client } = open(
      `/${name}`,
      {},
      { answers: { [`/api/${name}`]: () => (down ? json({ error: "Busy." }, 503) : json(view)) } },
    );
    await screen.findByRole("heading", { level: 1, name: title });

    // Act
    down = true;
    await client.invalidateQueries({ queryKey: [name] });

    // Assert
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    expect(screen.queryByText("The page could not be loaded.")).toBeNull();
  });
});
