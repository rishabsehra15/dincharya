import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { profile } from "./fixtures.ts";
import { json, open, reset, SURFACES, type Surface } from "./testing.ts";

afterEach(reset);

/** A new installation: its first person, whose facts are only assumed until they are saved. */
function installed(on: Surface = "website", connected = false, saves = true) {
  let known = false;
  return open(
    "/",
    { profile: profile() },
    {
      on,
      login: { connected },
      answers: {
        "/api/people": () =>
          json({
            people: [{ id: "me", name: known ? "Sam" : "Me", factsKnown: known, connected, tone: "p1" }],
            defaultId: "me",
          }),
        "PUT /api/profile": () => {
          if (!saves) return json({ error: "The disk is full." }, 500);
          known = true;
          return json(profile());
        },
      },
    },
  );
}

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Name"), "Sam");
  fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "1974-02-03" } });
  await user.click(screen.getByRole("radio", { name: "Female" }));
  await user.type(screen.getByLabelText("Height"), "164");
}

describe("a new installation", () => {
  it.each(SURFACES)("asks for the four facts before it shows a page on the %s", async (on) => {
    // Arrange and act
    const { asked } = installed(on);

    // Assert: the form, and nothing that is worked out from facts nobody gave.
    expect(await screen.findByRole("heading", { name: "Set up Dincharya" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(asked.map((a) => a.path)).not.toContain("/api/home");
  });

  it("saves them with the browser's time zone, then opens Settings to connect Google", async () => {
    // Arrange
    const user = userEvent.setup();
    const { sent, router } = installed();
    await fill(user);

    // Act
    await user.click(screen.getByRole("button", { name: "Continue" }));

    // Assert
    await waitFor(() => expect(router.state.location.pathname).toBe("/settings"));
    expect(sent()).toMatchObject([
      {
        method: "PUT",
        path: "/api/profile",
        body: {
          name: "Sam",
          birthDate: "1974-02-03",
          sex: "female",
          heightCm: 164,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      },
    ]);
    expect(await screen.findByRole("navigation", { name: "Settings" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Set up Dincharya" })).toBeNull();
  });

  it("opens Today when Google is connected already", async () => {
    const user = userEvent.setup();
    const { router } = installed("website", true);
    await fill(user);
    expect(screen.queryByText(/Next you connect Google/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Set up Dincharya" })).toBeNull());
    expect(router.state.location.pathname).toBe("/");
  });

  it("stays where it is and says why when the facts could not be saved", async () => {
    const user = userEvent.setup();
    const { router } = installed("website", false, false);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The disk is full.");
    expect(router.state.location.pathname).toBe("/");
  });

  it("asks for a sex when none is chosen, and sends nothing", async () => {
    const user = userEvent.setup();
    const { sent } = installed();
    await user.type(await screen.findByLabelText("Name"), "Sam");
    fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "1974-02-03" } });
    await user.type(screen.getByLabelText("Height"), "164");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a sex for the reference ranges.");
    expect(sent()).toEqual([]);
  });
});
