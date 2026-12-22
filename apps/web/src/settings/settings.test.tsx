import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { profile } from "../pages/fixtures.ts";
import {
  json,
  listed,
  open,
  reset,
  row,
  rowNames,
  rows,
  type Setup,
  SURFACES,
  show,
} from "../pages/testing.ts";

afterEach(reset);

/** Settings, once the profile is on the page. */
async function openSettings(setup: Setup = {}, path = "/settings", over: Parameters<typeof profile>[0] = {}) {
  const app = open(path, { profile: profile(over) }, setup);
  await screen.findByLabelText("Steps a day");
  return { ...app, user: userEvent.setup() };
}

const ALL = ["Targets", "Your week", "Weight goal", "You", "Google", "People", "Your records"];
const page = () => within(screen.getByRole("main"));
/** A control of each group: it can be used only while that group is open. */
const FIELD = {
  Targets: () => page().getByLabelText("Steps a day"),
  "Your week": () => page().getByRole("group", { name: "Monday", hidden: true }),
  "Weight goal": () => page().getByLabelText("Goal weight"),
  You: () => page().getByLabelText("Height"),
  Google: () => page().getByRole("button", { name: "Sync now", hidden: true }),
  People: () => page().getByRole("button", { name: "Add a person", hidden: true }),
  "Your records": () => page().getByLabelText("Load a file"),
};
type Name = keyof typeof FIELD;
/** The groups whose controls are on screen now. */
const seen = () => (Object.keys(FIELD) as Name[]).filter((k) => !FIELD[k]().closest("[hidden]"));

describe("Settings on the website", () => {
  it("lists every group beside the one that is open, the targets first", async () => {
    // Arrange and act
    await openSettings();

    // Assert
    const list = within(screen.getByRole("navigation", { name: "Settings" }));
    expect(list.getAllByRole("button").map((b) => b.textContent)).toEqual(ALL);
    expect(listed("Targets")).toHaveAttribute("aria-current", "true");
    expect(seen()).toEqual(["Targets"]);
    expect(rows()).toHaveLength(0);
  });

  it.each(ALL as Name[])("shows '%s' and nothing else once it is picked", async (name) => {
    // Arrange
    const { user } = await openSettings();

    // Act: picked twice, because one group is always open here.
    await user.click(listed(name));
    await user.click(listed(name));

    // Assert
    expect(seen()).toEqual([name]);
    expect(FIELD[name]()).toBeVisible();
    const marked = screen
      .getByRole("navigation", { name: "Settings" })
      .querySelectorAll("button[aria-current]");
    expect([...marked].map((b) => b.textContent)).toEqual([name]);
  });

  it("names the Google card with the person whose account it is", async () => {
    const { user } = await openSettings();
    await user.click(listed("Google"));
    expect(screen.getByRole("heading", { level: 2, name: "Google Health for Alex" })).toBeVisible();
  });
});

describe("Settings on a phone", () => {
  it("lists the groups as rows, all closed, each with its values in a few words", async () => {
    // Arrange and act
    await openSettings({ on: "phone" });

    // Assert
    expect(rowNames()).toEqual(ALL);
    expect(rows().every((b) => b.getAttribute("aria-expanded") === "false")).toBe(true);
    expect(seen()).toEqual([]);
    expect(row("Targets")).toHaveTextContent("8 h sleep, 23:30 to 07:30, 10,000 steps");
    expect(row("Your week")).toHaveTextContent("3 gym, 1 run");
    expect(row("Weight goal")).toHaveTextContent("71 to 72 kg");
    expect(row("You")).toHaveTextContent("Alex, 170 cm");
    expect(row("Google")).toHaveTextContent("Connected");
    expect(row("People")).toHaveTextContent("Alex, Maya");
    expect(screen.queryByRole("navigation", { name: "Settings" })).toBeNull();
  });

  it("words the rows of a person who has set nothing", async () => {
    const rest = { 0: "rest", 1: "rest", 2: "rest", 3: "rest", 4: "rest", 5: "rest", 6: "rest" } as const;
    await openSettings({ on: "phone" }, "/settings", { weekly: rest, goal: null, sleepNeedH: 7.5 });
    expect(row("Targets")).toHaveTextContent("7 h 30 sleep");
    expect(row("Your week")).toHaveTextContent("Rest every day");
    expect(row("Weight goal")).toHaveTextContent("No goal weight");
  });

  it("opens one group at a time, and closes it on a second tap", async () => {
    // Arrange
    const { user } = await openSettings({ on: "phone" });

    // Act and assert
    await user.click(row("Targets"));
    expect(row("Targets")).toHaveAttribute("aria-expanded", "true");
    expect(seen()).toEqual(["Targets"]);
    await user.click(row("People"));
    expect(row("Targets")).toHaveAttribute("aria-expanded", "false");
    expect(seen()).toEqual(["People"]);
    await user.click(row("People"));
    expect(seen()).toEqual([]);
  });
});

describe("Settings: nothing typed is lost", () => {
  it.each(SURFACES)("keeps on the %s what was typed while other groups are opened", async (on) => {
    // Arrange: a step goal in Targets, a goal weight and a name, each in a group of its own.
    const { user } = await openSettings({ on });
    show("Targets", on);
    await user.clear(screen.getByLabelText("Steps a day"));
    await user.type(screen.getByLabelText("Steps a day"), "12000");
    show("Weight goal", on);
    await user.clear(screen.getByLabelText("Goal weight"));
    await user.type(screen.getByLabelText("Goal weight"), "63");
    show("You", on);
    await user.type(screen.getByLabelText("Name"), " B");

    // Act: a group outside the form, then back.
    show("People", on);
    show("Targets", on);

    // Assert: every value is there, and the bar says that they wait to be saved.
    expect(screen.getByLabelText("Steps a day")).toHaveValue(12_000);
    expect(screen.getByLabelText("Goal weight")).toHaveValue(63);
    expect(screen.getByLabelText("Name")).toHaveValue("Alex B");
    expect(screen.getByText("Changes are not saved yet.")).toBeVisible();
  });

  it("shows a value that is not saved yet in the row of its group", async () => {
    const { user } = await openSettings({ on: "phone" });
    await user.click(row("Targets"));
    await user.click(screen.getByRole("button", { name: "Steps a day: more" }));
    expect(row("Targets")).toHaveTextContent("10,500 steps");
    await user.clear(screen.getByLabelText("Steps a day"));
    expect(row("Targets")).toHaveTextContent("no steps");
  });
});

describe("Settings: what opens a group by itself", () => {
  const off = { login: { connected: false } };

  it.each(SURFACES)("opens the Google group on the %s for a person who is not connected", async (on) => {
    // Arrange and act
    await openSettings({ on, ...off });

    // Assert
    expect(await screen.findByRole("button", { name: "Connect Google" })).toBeVisible();
    expect(screen.getByLabelText("Steps a day")).not.toBeVisible();
  });

  it("marks Google in the list for a person who is not connected, for those who do not see the mark too", async () => {
    await openSettings(off);
    await waitFor(() =>
      expect(within(listed(/^Google/)).getByRole("img", { name: "Needs you" })).toBeVisible(),
    );
  });

  it("carries no mark while the account is in order", async () => {
    await openSettings();
    expect(within(listed("Google")).queryByRole("img")).toBeNull();
  });

  it("opens it for a login that belongs to another person's account", async () => {
    await openSettings({ on: "phone", login: { sameAccountAs: "Maya" } });
    await waitFor(() => expect(row("Google")).toHaveAttribute("aria-expanded", "true"));
  });

  it("leaves a group closed that the person closed", async () => {
    // Arrange
    const { user, client } = await openSettings({
      on: "phone",
      login: { connected: false, needsLogin: true },
    });
    await waitFor(() => expect(row("Google")).toHaveAttribute("aria-expanded", "true"));
    expect(row("Google")).toHaveTextContent("Sign in again");

    // Act: it is closed, and the status is asked for again.
    await user.click(row("Google"));
    await client.invalidateQueries({ queryKey: ["status"] });

    // Assert
    expect(row("Google")).toHaveAttribute("aria-expanded", "false");
  });

  it.each(SURFACES)("does not take the person away on the %s from the group they picked", async (on) => {
    // Arrange: the week is open, and the login is in order.
    let connected = true;
    const status = () => ({
      person: "me",
      profile: { name: "Alex", timeZone: "Europe/London", offset: 0, today: "2026-12-02" },
      login: { connected, daysLeft: null, refreshExpiresAt: null, sameAccountAs: null },
      sync: { running: false, errors: {} },
      lastSync: null,
      version: 1,
    });
    const { client } = await openSettings({ on, answers: { "/api/status": () => json(status()) } });
    show("Your week", on);

    // Act: Google ends the login while the person is there.
    connected = false;
    await client.invalidateQueries({ queryKey: ["status"] });

    // Assert: the group says so in its place, and the week stays open.
    if (on === "phone") await waitFor(() => expect(row("Google")).toHaveTextContent("Not connected"));
    else await screen.findByRole("img", { name: "Needs you" });
    expect(FIELD["Your week"]()).toBeVisible();
    expect(screen.getByRole("button", { name: "Connect Google", hidden: true })).not.toBeVisible();
  });

  it.each(SURFACES)(
    "opens the people with the form for a new one on the %s from a link to them",
    async (on) => {
      await openSettings({ on }, "/settings#people");
      const form = within(screen.getByRole("dialog", { name: "Add a person" }));
      expect(form.getByLabelText("Sign-in email, optional")).toBeVisible();
      fireEvent.click(form.getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(seen()).toEqual(["People"]);
    },
  );

  it.each(SURFACES)("opens the Google group on the %s on the way back from a sign-in", async (on) => {
    await openSettings({ on }, "/settings?login=ok");
    expect(screen.getByText("Connected. A sync has started.")).toBeVisible();
    expect(seen()).toEqual(["Google"]);
  });
});

describe("Settings: which groups there are", () => {
  const alone = {
    people: [{ id: "me", name: "Alex", connected: true, tone: "p1" }],
    canAdd: false,
    signedIn: { email: "alex@example.com", owner: false },
  };

  it.each(SURFACES)("has no people and no invitations on the %s for an account of one's own", async (on) => {
    // Arrange and act
    const { asked } = await openSettings({ on, people: alone });

    // Assert: a way to delete the account instead, and the invitations are not even asked for.
    const names = [...ALL.filter((x) => x !== "People"), "Your account"];
    expect(
      on === "phone"
        ? rowNames()
        : within(screen.getByRole("navigation", { name: "Settings" }))
            .getAllByRole("button")
            .map((b) => b.textContent),
    ).toEqual(names);
    expect(asked.map((a) => a.path)).not.toContain("/api/invites");
    expect(screen.queryByText("Add a person")).toBeNull();
    // Nobody is to be told apart, so there is no address to open the pages on.
    expect(screen.queryByLabelText("Sign-in email")).toBeNull();
  });

  it("has the people for one person who can still add others, also when the portal does not say so", async () => {
    // Arrange and act: a portal that names no limit.
    await openSettings({ people: { people: alone.people } });

    // Assert
    fireEvent.click(listed("People"));
    expect(screen.getByRole("button", { name: "Add a person" })).toBeVisible();
  });

  it("has the invitations for the person who runs the site, and no account to delete", async () => {
    await openSettings({
      people: { signedIn: { email: "alex@example.com", owner: true } },
      answers: { "/api/invites": () => json([]) },
    });
    expect(listed("Invited people")).toBeInTheDocument();
    expect(screen.getByLabelText("Sign-in email")).toBeInTheDocument();
    // The account can be signed out of, and not deleted.
    fireEvent.click(listed("Your account"));
    expect(screen.getByRole("link", { name: "Sign out" })).toHaveAttribute("href", "/cdn-cgi/access/logout");
    expect(screen.queryByText("Delete my account")).toBeNull();
  });

  it("shows nobody's settings while the app could not learn who is signed in", async () => {
    // Arrange: the first lookup fails, then works.
    let down = true;
    const people = { people: [{ id: "me", name: "Alex", connected: true, tone: "p1" }], defaultId: "me" };
    const { asked } = open(
      "/settings",
      { profile: profile() },
      {
        answers: { "/api/people": () => (down ? json({ error: "The server is busy." }, 500) : json(people)) },
      },
    );

    // Act and assert
    const failed = await screen.findByRole("alert");
    expect(failed).toHaveTextContent("The page could not be loaded.");
    expect(screen.queryByLabelText("Steps a day")).toBeNull();
    expect(asked.map((a) => a.path)).not.toContain("/api/profile");
    down = false;
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Steps a day")).toBeVisible();
  });

  it("keeps the other groups when the profile could not be loaded", async () => {
    // Arrange
    let down = true;
    open(
      "/settings",
      {},
      { answers: { "/api/profile": () => (down ? json({ error: "No disk." }, 500) : json(profile())) } },
    );
    const failed = await screen.findByRole("alert");

    // Act and assert: Google can still be set right; the profile comes with a second try.
    show("Google");
    expect(page().getByRole("button", { name: "Sync now" })).toBeVisible();
    down = false;
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Steps a day")).toBeInTheDocument();
  });
});
