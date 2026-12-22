import type { Profile } from "@dincharya/engine";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { profile } from "../pages/fixtures.ts";
import { json, open, reset, row, type Setup, SURFACES, show } from "../pages/testing.ts";

afterEach(reset);

/** Settings on a portal that keeps the profile it is sent. */
async function openForm(over: Partial<Profile> = {}, setup: Setup = {}) {
  let kept = profile(over);
  const app = open(
    "/settings",
    {},
    {
      ...setup,
      answers: {
        "GET /api/profile": () => json(kept),
        "PUT /api/profile": (body) => {
          kept = { ...kept, ...(body as Partial<Profile>) };
          return json(kept);
        },
        ...setup.answers,
      },
    },
  );
  await screen.findByLabelText("Steps a day");
  return { ...app, user: userEvent.setup() };
}
const save = () => screen.getByRole("button", { name: "Save settings", hidden: true });
/** The bar with the save button. */
const bar = () => save().parentElement as HTMLElement;
/** Types this value in place of the one that is there. */
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** The words a field is tied to. */
const said = (label: string) =>
  document.getElementById(screen.getByLabelText(label).getAttribute("aria-describedby") ?? "")?.textContent ??
  null;

describe("Settings: the save bar", () => {
  it("waits on the website with the groups of the profile, and leaves the others alone", async () => {
    // Arrange and act
    await openForm();

    // Assert: nothing to save, and no bar beside a group that saves by itself.
    expect(bar()).toBeVisible();
    expect(save()).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Nothing to save.");
    show("People");
    expect(bar()).not.toBeVisible();
    show("Weight goal");
    expect(bar()).toBeVisible();
  });

  it("comes up on a phone with the first change, and stays whichever group is open", async () => {
    // Arrange
    const { user } = await openForm({}, { on: "phone" });
    await user.click(row("Targets"));
    expect(bar()).not.toBeVisible();

    // Act
    await user.click(screen.getByRole("button", { name: "Steps a day: more" }));

    // Assert
    expect(bar()).toBeVisible();
    expect(save()).toBeEnabled();
    await user.click(row("People"));
    expect(bar()).toBeVisible();
    // The change is taken back: there is nothing to save.
    await user.click(row("Targets"));
    await user.click(screen.getByRole("button", { name: "Steps a day: less" }));
    expect(bar()).not.toBeVisible();
  });

  it.each(SURFACES)("saves every group at once on the %s, and says so", async (on) => {
    // Arrange: changes in four groups, saved from a group outside the form.
    const { user, sent } = await openForm({}, { on });
    type("Steps a day", "12000");
    type("Goal weight", "62.5");
    type("Up to, for a range", "");
    type("Name", "Alexa");
    fireEvent.click(
      within(screen.getByRole("group", { name: "Monday", hidden: true })).getByLabelText("Gym"),
    );
    show("People", on);

    // Act
    await user.click(save());

    // Assert: one write, with the values that were not touched as they were.
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({
      method: "PUT",
      path: "/api/profile",
      body: {
        ...profile(),
        stepGoal: 12_000,
        name: "Alexa",
        weekly: { ...profile().weekly, 0: "gym" },
        goal: { weightLowKg: 62.5, weightHighKg: 62.5, label: "Goal" },
      },
    });
    expect(await screen.findByText("Every page now uses these values.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Saved", hidden: true })).toBeDisabled();
    expect(screen.getByLabelText("Steps a day")).toHaveValue(12_000);
  });

  it("says why the settings were not saved, and keeps what was typed to try again", async () => {
    // Arrange
    let down = true;
    const { user, sent } = await openForm(
      {},
      {
        answers: {
          "PUT /api/profile": (body) => (down ? json({ error: "The server is busy." }, 503) : json(body)),
        },
      },
    );
    type("Steps a day", "12000");

    // Act
    await user.click(save());

    // Assert
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Settings were not saved: The server is busy.",
    );
    expect(screen.getByLabelText("Steps a day")).toHaveValue(12_000);
    expect(save()).toBeEnabled();
    down = false;
    await user.click(save());
    await waitFor(() => expect(sent()).toHaveLength(2));
  });

  it("goes to the person on screen", async () => {
    const { user, sent } = await openForm({}, { people: { you: "maya" } });
    type("Steps a day", "9000");
    await user.click(save());
    await waitFor(() => expect(sent()).toMatchObject([{ person: "maya" }]));
  });
});

describe("Settings: the health limits", () => {
  /** Saves the form as it stands and gives what the bar says is wrong. */
  const refused = async ({ user, sent }: Awaited<ReturnType<typeof openForm>>) => {
    await user.click(save());
    const text = within(bar()).getByRole("alert").textContent;
    expect(sent()).toEqual([]);
    return text;
  };

  it("takes no goal weight under a body-mass index of 18.5, and names the lowest healthy one", async () => {
    // Arrange: 170 cm tall, so 53.5 kg is the lowest healthy weight.
    const app = await openForm();
    type("Goal weight", "53.4");
    type("Up to, for a range", "");

    // Act
    const text = await refused(app);

    // Assert
    expect(text).toBe("A goal under 53.5 kg is below the healthy range for your height.");
    expect(screen.getByLabelText("Goal weight")).toHaveAttribute("aria-invalid", "true");
    expect(said("Goal weight")).toBe(text);
    expect(screen.getByLabelText("Goal weight")).toHaveFocus();
    // At the edge itself it is taken.
    type("Goal weight", "53.5");
    expect(screen.queryByRole("alert")).toBeNull();
    await app.user.click(save());
    await waitFor(() =>
      expect(app.sent()).toMatchObject([{ body: { goal: { weightLowKg: 53.5, weightHighKg: 53.5 } } }]),
    );
  });

  it("marks the lower end of a range, whichever field holds it", async () => {
    const app = await openForm();
    type("Goal weight", "60");
    type("Up to, for a range", "50");
    await refused(app);
    expect(screen.getByLabelText("Up to, for a range")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Goal weight")).not.toHaveAttribute("aria-invalid");
  });

  it("measures the goal against the height in the form, also one that was just changed", async () => {
    const app = await openForm();
    type("Height", "200");
    expect(await refused(app)).toBe("A goal under 74 kg is below the healthy range for your height.");
  });

  it("starts an empty goal at the lowest healthy weight, never under it", async () => {
    const { user } = await openForm({ goal: null });
    show("Weight goal");
    await user.click(screen.getByRole("button", { name: "Goal weight: less" }));
    expect(screen.getByLabelText("Goal weight")).toHaveValue(53.5);
  });

  it.each([
    ["Loss a week, up to", "1.5"],
    ["Loss a week, from", "-0.1"],
    ["Loss a week, from", ""],
  ])("keeps the loss between 0 and 1%% of the body weight a week: '%s' of '%s'", async (label, value) => {
    // Arrange
    const app = await openForm();
    type(label, value);

    // Act
    const text = await refused(app);

    // Assert: both ends are marked, with the reason under the first.
    expect(text).toBe("Enter the loss target as two numbers from 0 to 1, the lower one first.");
    for (const end of ["Loss a week, from", "Loss a week, up to"]) {
      expect(screen.getByLabelText(end)).toHaveAttribute("aria-invalid", "true");
      expect(said(end)).toBe(text);
    }
  });

  it("stops the plus of the loss at 1%", async () => {
    const { user } = await openForm({ lossRatePct: { min: 0.5, max: 0.9 } });
    show("Weight goal");
    const more = screen.getByRole("button", { name: "Loss a week, up to: more" });
    await user.click(more);
    await user.click(more);
    expect(screen.getByLabelText("Loss a week, up to")).toHaveValue(1);
  });

  it("is for adults only", async () => {
    // Arrange: a date of birth 17 years ago.
    const app = await openForm();
    type("Date of birth", `${new Date().getUTCFullYear() - 17}-01-01`);

    // Act and assert
    expect(await refused(app)).toBe("Dincharya is for adults: its ranges do not hold under 18.");
    expect(screen.getByLabelText("Date of birth")).toHaveFocus();
  });

  it("opens on a phone the group with the first wrong value, and says how many there are", async () => {
    // Arrange: the goal and the date of birth are wrong, and another group is open.
    const app = await openForm({}, { on: "phone" });
    type("Goal weight", "40");
    type("Date of birth", "2020-01-01");
    await app.user.click(row("Targets"));

    // Act
    const text = await refused(app);

    // Assert
    expect(text).toMatch(/^2 values need a change\. A goal under 53\.5 kg/);
    expect(row("Weight goal")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Goal weight")).toBeVisible();
    expect(screen.getByLabelText("Goal weight")).toHaveFocus();
  });
});

describe("Settings: the sleep window", () => {
  it("moves with the dial and with the two times alike", async () => {
    // Arrange
    const { user, sent } = await openForm();
    const dial = within(screen.getByRole("group", { name: /^Your sleep window/ }));

    // Act: the moon two steps back, then the wake time typed.
    fireEvent.keyDown(dial.getByRole("slider", { name: "Bedtime" }), { key: "ArrowLeft" });
    fireEvent.keyDown(dial.getByRole("slider", { name: "Bedtime" }), { key: "ArrowLeft" });
    expect(screen.getByLabelText("Bedtime", { selector: "input" })).toHaveValue("23:20");
    fireEvent.change(screen.getByLabelText("Wake time", { selector: "input" }), {
      target: { value: "07:45" },
    });

    // Assert
    expect(dial.getByRole("slider", { name: "Wake time" })).toHaveAttribute("aria-valuetext", "07:45");
    expect(screen.getByText("8 h 25")).toBeInTheDocument();
    await user.click(save());
    await waitFor(() => expect(sent()).toMatchObject([{ body: { bedtime: "23:20", wakeTime: "07:45" } }]));
  });

  it("says that a window is shorter than the need, and the time that would do, without stopping a save", async () => {
    // Arrange: a window of 8 hours.
    const { user, sent } = await openForm();
    expect(screen.queryByText(/shorter than your need/)).toBeNull();

    // Act
    type("Sleep need", "8.5");

    // Assert
    expect(
      screen.getByText(
        "This window is 30 min shorter than your need. For 8 h 30 you would be asleep by 23:00, and every page uses that time.",
      ),
    ).toBeInTheDocument();
    await user.click(save());
    await waitFor(() => expect(sent()).toMatchObject([{ body: { sleepNeedH: 8.5 } }]));
  });
});

describe("Settings: the week", () => {
  it("gives each day one plan of four, and says which days are workdays", async () => {
    // Arrange
    const { user, sent } = await openForm();
    show("Your week");
    const day = (name: string) => within(screen.getByRole("group", { name }).closest("li") as HTMLElement);
    expect(day("Tuesday").getByRole("radio", { name: "Gym" })).toBeChecked();
    expect(
      day("Tuesday")
        .getAllByRole("radio")
        .map((r) => (r as HTMLInputElement).value),
    ).toEqual(["rest", "gym", "run", "optional-run"]);
    expect(day("Saturday").getByRole("switch", { name: "Workday" })).not.toBeChecked();

    // Act
    await user.click(day("Tuesday").getByRole("radio", { name: "Easy run" }));
    await user.click(day("Saturday").getByRole("switch", { name: "Workday" }));
    await user.click(day("Monday").getByRole("switch", { name: "Workday" }));
    await user.click(save());

    // Assert
    await waitFor(() =>
      expect(sent()).toMatchObject([
        { body: { weekly: { ...profile().weekly, 1: "optional-run" }, workdays: [1, 2, 3, 4, 5] } },
      ]),
    );
  });
});

describe("Settings: the ranges", () => {
  it("shows the person's time zone, also one with an older name, and saves another", async () => {
    // Arrange: the browser's own list calls this one Asia/Calcutta or Asia/Kolkata.
    const { user, sent } = await openForm({ timeZone: "Asia/Calcutta" });
    show("You");
    const zone = screen.getByLabelText("Time zone");
    expect(zone).toHaveDisplayValue("Asia/Calcutta");

    // Act
    await user.selectOptions(zone, "America/New York");
    await user.click(save());

    // Assert
    await waitFor(() => expect(sent()).toMatchObject([{ body: { timeZone: "America/New_York" } }]));
  });

  it("names who the lower BMI bands are for, and saves the choice", async () => {
    const { user, sent } = await openForm();
    show("You");
    expect(
      screen.getByText(/^Lower is for people with an Asian, Middle Eastern, Black African/),
    ).toBeVisible();
    await user.click(within(screen.getByRole("group", { name: "BMI bands" })).getByLabelText("Lower"));
    await user.click(save());
    await waitFor(() => expect(sent()).toMatchObject([{ body: { bmiBands: "lower" } }]));
  });

  it("takes an empty maximum heart rate as one to estimate, and an empty intake as none", async () => {
    const { user, sent } = await openForm({ hrMaxOverride: 188 });
    type("Maximum heart rate, measured", "");
    type("Planned intake a day", "");
    await user.click(save());
    await waitFor(() =>
      expect(sent()).toMatchObject([{ body: { hrMaxOverride: null, plannedIntakeKcal: null } }]),
    );
  });
});
