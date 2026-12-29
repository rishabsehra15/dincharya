import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "../api.ts";
import { profile } from "../pages/fixtures.ts";
import { json, open, reset, type Setup, SURFACES, show } from "../pages/testing.ts";
import { getPerson } from "../person.ts";

afterEach(reset);

/** Settings with this group open. */
async function openGroup(name: string, setup: Setup = {}) {
  const app = open("/settings", { profile: profile() }, setup);
  await screen.findByLabelText("Steps a day");
  show(name, setup.on);
  return { ...app, user: userEvent.setup() };
}

describe("Settings: the people", () => {
  const people = [
    { id: "me", name: "Alex", connected: true, tone: "p1" },
    { id: "maya", name: "Maya", connected: false, tone: "p2" },
  ];
  const item = (name: string) =>
    within(screen.getByText(name, { selector: "li b" }).closest("li") as HTMLElement);

  it("lists everyone with their Google account, and shows another person on a tap", async () => {
    // Arrange
    const { user } = await openGroup("People", { people: { people } });
    expect(item("Alex").getByText("On screen")).toBeVisible();
    expect(item("Alex").getByText("Google connected")).toBeVisible();
    expect(item("Alex").queryByRole("button")).toBeNull();
    expect(item("Maya").getByText("Google not connected")).toBeVisible();

    // Act
    await user.click(item("Maya").getByRole("button", { name: "Show Maya" }));

    // Assert
    expect(getPerson()).toBe("maya");
  });

  it("offers no form when nobody more can be added", async () => {
    await openGroup("People", { people: { people, canAdd: false } });
    expect(item("Maya").getByText("Google not connected")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add a person" })).toBeNull();
  });
});

describe("Settings: adding a person", () => {
  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    const form = within(screen.getByRole("dialog", { name: "Add a person" }));
    await user.type(form.getByLabelText("Name"), "Kit");
    fireEvent.change(form.getByLabelText("Date of birth"), { target: { value: "1992-03-04" } });
    await user.click(form.getByRole("radio", { name: "Female" }));
    await user.type(form.getByLabelText("Height"), "165");
    return form;
  };

  it.each(SURFACES)("has its form in a sheet on the %s, then shows the new person", async (on) => {
    // Arrange: a portal that holds the new person once they are added.
    const people = [{ id: "me", name: "Alex", connected: true, tone: "p1" }];
    const { user, sent } = await openGroup("People", {
      on,
      answers: {
        "GET /api/people": () => json({ people, defaultId: "me" }),
        "POST /api/people": () => {
          people.push({ id: "kit", name: "Kit", connected: false, tone: "p2" });
          return json({ id: "kit" });
        },
      },
    });
    expect(screen.queryByLabelText("Sign-in email, optional")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add a person" }));
    const form = await fill(user);

    // Act
    await user.type(form.getByLabelText("Sign-in email, optional"), "kit@example.com");
    await user.click(form.getByRole("button", { name: "Add person" }));

    // Assert
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent()).toMatchObject([
      {
        path: "/api/people",
        body: {
          name: "Kit",
          birthDate: "1992-03-04",
          sex: "female",
          heightCm: 165,
          email: "kit@example.com",
        },
      },
    ]);
    expect(getPerson()).toBe("kit");
  });

  it("sends no address when none was given", async () => {
    const { user, sent } = await openGroup("People", {
      answers: { "POST /api/people": () => json({ id: "kit" }) },
    });
    await user.click(screen.getByRole("button", { name: "Add a person" }));
    const form = await fill(user);
    await user.click(form.getByRole("button", { name: "Add person" }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.body).not.toHaveProperty("email");
  });

  it("is for adults only here too, and sends nothing", async () => {
    // Arrange
    const { user, sent } = await openGroup("People");
    await user.click(screen.getByRole("button", { name: "Add a person" }));
    const form = await fill(user);
    fireEvent.change(form.getByLabelText("Date of birth"), { target: { value: "2020-01-01" } });

    // Act
    await user.click(form.getByRole("button", { name: "Add person" }));

    // Assert
    expect(form.getByRole("alert")).toHaveTextContent("Dincharya is for adults");
    expect(sent()).toEqual([]);
  });

  it("stays open with what was typed when the portal refuses", async () => {
    const { user } = await openGroup("People", {
      answers: { "POST /api/people": () => json({ error: "Four people are the most." }, 409) },
    });
    await user.click(screen.getByRole("button", { name: "Add a person" }));
    const form = await fill(user);
    await user.click(form.getByRole("button", { name: "Add person" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Four people are the most.");
    expect(form.getByLabelText("Name")).toHaveValue("Kit");
  });
});

describe("Settings: the invitations", () => {
  const owner = { signedIn: { email: "alex@example.com", owner: true } };
  const invited = [
    { email: "a@example.com", invitedAt: 1, joinedAt: 2 },
    { email: "b@example.com", invitedAt: 1, joinedAt: null },
  ];
  const item = (email: string) => within(screen.getByText(email).closest("li") as HTMLElement);

  it("says who has joined and nothing more about them", async () => {
    // Arrange and act
    await openGroup("Invited people", { people: owner, answers: { "/api/invites": () => json(invited) } });

    // Assert
    expect((await screen.findByText("a@example.com")).closest("li")).toHaveTextContent(
      /^Aa@example\.comJoinedRemove$/,
    );
    expect(item("b@example.com").getByText("Invited, not signed up yet")).toBeVisible();
    expect(screen.getByText(/you do not see them, and they do not see yours/)).toBeVisible();
    expect(screen.queryByText("Delete my account")).toBeNull();
  });

  it("invites an address, says so, and empties the field for the next one", async () => {
    // Arrange
    const { user, sent } = await openGroup("Invited people", {
      people: owner,
      answers: {
        "GET /api/invites": () => json([]),
        "POST /api/invites": () => json([{ email: "c@example.com", invitedAt: 1, joinedAt: null }]),
      },
    });
    expect(screen.getByRole("button", { name: "Invite" })).toBeDisabled();

    // Act
    await user.type(screen.getByLabelText("Email address to invite"), "c@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));

    // Assert
    expect(await screen.findByRole("button", { name: "Invited" })).toBeVisible();
    expect(sent()).toMatchObject([{ path: "/api/invites", body: { email: "c@example.com" } }]);
    expect(screen.getByLabelText("Email address to invite")).toHaveValue("");
    expect(item("c@example.com").getByText("Invited, not signed up yet")).toBeVisible();
  });

  it("asks before it deletes someone's data, for one person at a time", async () => {
    // Arrange
    const { user, sent } = await openGroup("Invited people", {
      people: owner,
      answers: {
        "GET /api/invites": () => json(invited),
        "POST /api/invites/remove": () => json([invited[1]]),
      },
    });
    await screen.findByText("a@example.com");

    // Act: the first tap says what goes, and Cancel takes it back.
    await user.click(screen.getByRole("button", { name: "Remove a@example.com" }));
    expect(item("a@example.com").getByRole("alert")).toHaveTextContent(
      "Their account and all of its data here are deleted. This cannot be undone.",
    );
    expect(sent()).toEqual([]);
    await user.click(item("a@example.com").getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove a@example.com" }));
    await user.click(screen.getByRole("button", { name: "Remove and delete their data" }));

    // Assert
    await waitFor(() => expect(screen.queryByText("a@example.com")).toBeNull());
    expect(sent()).toMatchObject([{ path: "/api/invites/remove", body: { email: "a@example.com" } }]);
    expect(screen.getByText("b@example.com")).toBeVisible();
  });

  it("speaks of no data for an invitation that nobody has used", async () => {
    const { user } = await openGroup("Invited people", {
      people: owner,
      answers: { "/api/invites": () => json(invited) },
    });
    await screen.findByText("b@example.com");
    await user.click(screen.getByRole("button", { name: "Remove b@example.com" }));
    expect(item("b@example.com").getByText("They can no longer sign up.")).toBeVisible();
    expect(item("b@example.com").getByRole("button", { name: "Take the invitation back" })).toBeVisible();
    expect(item("b@example.com").queryByText(/deleted/)).toBeNull();
  });

  it("says why an invitation could not be made, and keeps the address", async () => {
    const { user } = await openGroup("Invited people", {
      people: owner,
      answers: {
        "GET /api/invites": () => json([]),
        "POST /api/invites": () => json({ error: "This address has an account." }, 409),
      },
    });
    await user.type(screen.getByLabelText("Email address to invite"), "a@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This address has an account.");
    expect(screen.getByLabelText("Email address to invite")).toHaveValue("a@example.com");
  });

  it("copies the message to send, for a person who has not joined", async () => {
    // Arrange
    const { user } = await openGroup("Invited people", {
      people: { signedIn: { ...owner.signedIn, opensLogin: true } },
      answers: { "/api/invites": () => json(invited) },
    });
    await screen.findByText("b@example.com");
    expect(screen.queryByRole("link", { name: "Cloudflare Access" })).toBeNull();
    expect(item("a@example.com").queryByRole("button", { name: /message/ })).toBeNull();

    // Act
    await user.click(screen.getByRole("button", { name: "Copy the message for b@example.com" }));

    // Assert
    expect(await screen.findByRole("button", { name: "Copied the message for b@example.com" })).toBeVisible();
    const text = await navigator.clipboard.readText();
    expect(text).toContain("I have invited you to Dincharya: http://localhost:3000/");
    expect(text).toContain("1. Sign in with b@example.com.");
    expect(text).toContain("I run the server, so I could reach the stored data");
  });

  it("shows the message where the browser does not let a page copy", async () => {
    const { user } = await openGroup("Invited people", {
      people: owner,
      answers: { "/api/invites": () => json(invited) },
    });
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("not allowed"));
    await user.click(await screen.findByRole("button", { name: "Copy the message for b@example.com" }));
    expect(await screen.findByText(/^I have invited you to Dincharya/)).toBeVisible();
    // Without a policy for guests the address is added by hand.
    expect(screen.getByRole("link", { name: "Cloudflare Access" })).toBeVisible();
  });

  it("says on the row that a person is being removed, and invites nobody meanwhile", async () => {
    // Arrange
    const { user } = await openGroup("Invited people", {
      people: owner,
      answers: {
        "GET /api/invites": () => json(invited),
        "POST /api/invites/remove": () => new Promise<Response>(() => {}),
      },
    });

    // Act
    await user.click(await screen.findByRole("button", { name: "Remove a@example.com" }));
    await user.click(screen.getByRole("button", { name: "Remove and delete their data" }));

    // Assert
    expect(await item("a@example.com").findByText("Removing")).toBeVisible();
    expect(item("b@example.com").getByText("Invited, not signed up yet")).toBeVisible();
    expect(screen.queryByText("Inviting")).toBeNull();
  });

  it("shows who is left when a removal is done here and Cloudflare says no", async () => {
    // Arrange
    let list = invited;
    const { user } = await openGroup("Invited people", {
      people: owner,
      answers: {
        "GET /api/invites": () => json(list),
        "POST /api/invites/remove": () => {
          list = invited.slice(1);
          return json({ error: "Cloudflare said no (HTTP 403)." }, 502);
        },
      },
    });

    // Act
    await user.click(await screen.findByRole("button", { name: "Remove a@example.com" }));
    await user.click(screen.getByRole("button", { name: "Remove and delete their data" }));

    // Assert
    expect(await screen.findByRole("alert")).toHaveTextContent("Cloudflare said no (HTTP 403).");
    await waitFor(() => expect(screen.queryByText("a@example.com")).toBeNull());
  });
});

describe("Settings: an account of one's own", () => {
  const alone = {
    people: [{ id: "me", name: "Alex", connected: true, tone: "p1" }],
    canAdd: false,
    signedIn: { email: "alex@example.com", owner: false },
  };

  it("deletes everything only after a second step, then starts the app again", async () => {
    // Arrange
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    const { user, sent } = await openGroup("Your account", {
      people: alone,
      answers: { "POST /api/account/delete": () => json({ deleted: true }) },
    });
    expect(screen.getByText(/^Signed in as alex@example\.com\. Nobody else sees your pages/)).toBeVisible();

    // Act: asked, taken back, asked again and done.
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This cannot be undone.");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
    expect(sent()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Delete everything" }));

    // Assert
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject([{ path: "/api/account/delete" }]);
  });

  it("says why the account could not be deleted, and stays", async () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    const { user } = await openGroup("Your account", {
      people: alone,
      answers: { "POST /api/account/delete": () => json({ error: "Try again in a minute." }, 503) },
    });
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
    await user.click(screen.getByRole("button", { name: "Delete everything" }));
    expect(await screen.findByText("Try again in a minute.")).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("Settings: removing a person", () => {
  const people = [
    { id: "me", name: "Alex", connected: true, tone: "p1" },
    { id: "maya", name: "Maya", connected: true, tone: "p2" },
  ];

  it.each(SURFACES)(
    "asks first, deletes them, and never offers it for the first person on the %s",
    async (on) => {
      // Arrange
      const { user, sent } = await openGroup("People", {
        on,
        people: { people },
        answers: { "DELETE /api/people/maya": () => json({ removed: true }) },
      });
      expect(screen.queryByRole("button", { name: "Remove Alex" })).toBeNull();

      // Act: once with a second thought, then for good.
      await user.click(screen.getByRole("button", { name: "Remove Maya" }));
      expect(screen.getByText(/Maya's pages go, with everything synced and typed in/)).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(sent()).toEqual([]);
      await user.click(screen.getByRole("button", { name: "Remove Maya" }));
      await user.click(screen.getByRole("button", { name: "Delete Maya's data" }));

      // Assert
      await waitFor(() =>
        expect(sent().map((x) => `${x.method} ${x.path}`)).toEqual(["DELETE /api/people/maya"]),
      );
    },
  );

  it("goes back to the first person when the one on screen was removed, and says when it failed", async () => {
    // Arrange: Maya is on screen; the first try fails.
    let works = false;
    const { user } = await openGroup("People", {
      people: { people },
      answers: {
        "DELETE /api/people/maya": () =>
          works ? json({ removed: true }) : json({ error: "That did not work. Try again." }, 500),
      },
    });
    await user.click(screen.getByRole("button", { name: "Show Maya" }));
    expect(getPerson()).toBe("maya");
    const remove = async () => {
      await user.click(await screen.findByRole("button", { name: "Remove Maya" }));
      await user.click(screen.getByRole("button", { name: "Delete Maya's data" }));
    };

    // Act and assert
    await remove();
    expect(await screen.findByText("That did not work. Try again.")).toBeInTheDocument();
    expect(getPerson()).toBe("maya");
    works = true;
    await remove();
    await waitFor(() => expect(getPerson()).toBeNull());
  });
});
