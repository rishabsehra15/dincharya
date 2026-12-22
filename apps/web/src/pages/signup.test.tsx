import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "../api.ts";
import { isBefore, json, open, reset, SURFACES, type Surface } from "./testing.ts";

const FRIEND = "friend@example.com";

afterEach(reset);

/** The app for a login that the portal refuses as a whole, for this reason. */
const openDoor = (kind: "Invited" | "NotInvited", path = "/", on: Surface = "website") =>
  open(
    path,
    {},
    {
      on,
      answers: {
        "/api/people": () => json({ error: "No.", kind, email: FRIEND }, 403),
        "POST /api/signup": () => json({ ok: true }),
      },
    },
  );

/** Fills in the four facts, each of which can be another one than the default. */
async function fill(user: ReturnType<typeof userEvent.setup>, over: { name?: string; born?: string } = {}) {
  await user.type(await screen.findByLabelText("Name"), over.name ?? "Dev");
  fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: over.born ?? "1995-02-03" } });
  await user.click(screen.getByRole("radio", { name: "Male" }));
  await user.type(screen.getByLabelText("Height"), "178");
}
const create = () => screen.getByRole("button", { name: "Create my account" });

describe("the door", () => {
  it.each(SURFACES)(
    "tells a login without an invitation which address it is on the %s, and nothing more",
    async (on) => {
      // Arrange and act
      const { asked } = openDoor("NotInvited", "/sleep", on);

      // Assert: the address and the way to use another; no page, no form and nothing of the app.
      expect(await screen.findByRole("heading", { name: "No invitation yet" })).toBeInTheDocument();
      expect(screen.getByText(/friend@example\.com has no invitation to Dincharya/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Use another account" })).toHaveAttribute(
        "href",
        "/cdn-cgi/access/logout",
      );
      expect(screen.queryByRole("navigation")).toBeNull();
      expect(screen.queryByRole("button", { name: "Create my account" })).toBeNull();
      expect(asked.map((a) => a.path)).not.toContain("/api/sleep");
    },
  );

  it("asks nothing of any person behind it", async () => {
    const { asked } = openDoor("Invited");
    await screen.findByRole("heading", { name: "Set up Dincharya" });
    // The method notes are the same for everyone; nothing else is asked for.
    expect(asked.map((a) => a.path).filter((x) => x !== "/api/methods")).toEqual(["/api/people"]);
  });
});

describe("signing up", () => {
  it("tells a new person five things before the account is made", async () => {
    // Arrange and act
    openDoor("Invited");
    const told = await screen.findByRole("heading", { level: 2, name: "Before you start" });

    // Assert: who sees it, what is read, where it is stored, how it goes away, and what it is not.
    const items = within(told.closest("section") as HTMLElement).getAllByRole("listitem");
    expect(items.map((x) => x.querySelector("b")?.textContent)).toEqual([
      "Only you see your pages",
      "It reads, it never writes",
      "Where it is stored",
      "Yours to delete",
      "Not a medical device",
    ]);
    expect(items[0]).toHaveTextContent("not even the person who invited you");
    expect(items[1]).toHaveTextContent("cannot change it");
    expect(items[2]).toHaveTextContent("Cloudflare account of the person who runs this site");
    expect(items[2]).toHaveTextContent("They could reach it there");
    expect(items[3]).toHaveTextContent("You can delete your account and all of its data in Settings");
    expect(items[4]).toHaveTextContent("If you feel unwell, see a doctor whatever the numbers say");
    // They stand on the same page as the button, with no step between.
    expect(isBefore(create(), told)).toBe(true);
  });

  it("signs up with what was typed and the browser's time zone, then goes to Settings", async () => {
    // Arrange
    const user = userEvent.setup();
    const assign = vi.spyOn(page, "assign").mockImplementation(() => {});
    const { sent } = openDoor("Invited");
    await fill(user);

    // Act
    await user.click(create());

    // Assert: Settings is where Google is connected next.
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/settings"));
    expect(sent()).toMatchObject([
      {
        path: "/api/signup",
        body: {
          email: FRIEND,
          name: "Dev",
          birthDate: "1995-02-03",
          sex: "male",
          heightCm: 178,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      },
    ]);
  });

  it("chooses no sex for the person, and asks for one", async () => {
    // Arrange: everything but the sex.
    const user = userEvent.setup();
    const { sent } = openDoor("Invited");
    await user.type(await screen.findByLabelText("Name"), "Dev");
    fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "1995-02-03" } });
    await user.type(screen.getByLabelText("Height"), "178");
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();

    // Act
    await user.click(create());

    // Assert
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a sex for the reference ranges.");
    expect(sent()).toEqual([]);
  });

  it("is for adults only, and says why", async () => {
    // Arrange: somebody who is 17 for one more day.
    const user = userEvent.setup();
    const { sent } = openDoor("Invited");
    const tomorrow = new Date(Date.now() + 86_400_000);
    tomorrow.setUTCFullYear(tomorrow.getUTCFullYear() - 18);
    await fill(user, { born: tomorrow.toISOString().slice(0, 10) });

    // Act
    await user.click(create());

    // Assert: what was typed is still there.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Dincharya is for adults: its ranges do not hold under 18.",
    );
    expect(sent()).toEqual([]);
    expect(screen.getByLabelText("Name")).toHaveValue("Dev");
  });

  it("takes no name of spaces", async () => {
    const user = userEvent.setup();
    const { sent } = openDoor("Invited");
    await fill(user, { name: "   " });
    await user.click(create());
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name.");
    expect(sent()).toEqual([]);
  });

  it("says why the portal refused it, and keeps what was typed", async () => {
    // Arrange
    const user = userEvent.setup();
    const assign = vi.spyOn(page, "assign").mockImplementation(() => {});
    open(
      "/",
      {},
      {
        answers: {
          "/api/people": () => json({ error: "No.", kind: "Invited", email: FRIEND }, 403),
          "POST /api/signup": () => json({ error: "This invitation was taken back." }, 403),
        },
      },
    );
    await fill(user);

    // Act
    await user.click(create());

    // Assert
    expect(await screen.findByRole("alert")).toHaveTextContent("This invitation was taken back.");
    expect(screen.getByLabelText("Height")).toHaveValue(178);
    expect(assign).not.toHaveBeenCalled();
  });
});
