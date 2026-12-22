import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "../api.ts";
import { profile } from "../pages/fixtures.ts";
import { json, open, reset, type Setup, show } from "../pages/testing.ts";

afterEach(reset);

const now = () => Math.floor(Date.now() / 1000);

/** The Google card of Alex, open. */
async function openGoogle(setup: Setup = {}, search = "?login=ok") {
  const app = open(`/settings${search}`, { profile: profile() }, setup);
  const head = await screen.findByRole("heading", { level: 2, name: "Google Health for Alex", hidden: true });
  if (head.closest("[hidden]")) show("Google");
  return {
    ...app,
    user: userEvent.setup(),
    card: within(head.closest("section") as HTMLElement),
  };
}
/** The same without a sign-in that has just finished. */
const openCard = (setup: Setup = {}) => openGoogle(setup, "");

describe("the Google card: a connected account", () => {
  it("says when the last sync ended and how often one runs, with one main button", async () => {
    // Arrange and act
    const { card } = await openCard({ lastSync: { finishedAt: now() - 300, errors: {} } });

    // Assert
    expect(card.getByText("Connected")).toBeVisible();
    expect(card.getByText("Synced 5 min ago. Dincharya syncs every 15 minutes.")).toBeVisible();
    expect(card.getByRole("button", { name: "Sync now" })).toBeEnabled();
    expect(card.queryByRole("button", { name: "Connect Google" })).toBeNull();
    expect(card.queryByRole("alert")).toBeNull();
    // A login that does not end says nothing of an end.
    expect(card.queryByText(/Google ends this login/)).toBeNull();
  });

  it("gives the time of an older sync on the clock of the person", async () => {
    // Arrange: a sync of three hours ago, and a person whose clock is five and a half hours ahead of UTC.
    const at = now() - 3 * 3600;
    const status = {
      person: "me",
      profile: { name: "Alex", timeZone: "Asia/Kolkata", offset: 19_800, today: "2026-12-02" },
      login: { connected: true, daysLeft: null, refreshExpiresAt: null, sameAccountAs: null },
      sync: { running: false, errors: {} },
      lastSync: { finishedAt: at, errors: {} },
      version: 1,
    };

    // Act
    const { card } = await openCard({ answers: { "/api/status": () => json(status) } });

    // Assert
    const there = new Date((at + 19_800) * 1000).toISOString().slice(11, 16);
    expect(card.getByText(`Synced at ${there}. Dincharya syncs every 15 minutes.`)).toBeVisible();
  });

  it("starts a sync for the person on screen, and says that it started", async () => {
    // Arrange
    const { card, user, sent } = await openCard({
      people: { you: "me" },
      answers: { "POST /api/sync": () => json({ started: true }) },
    });
    expect(card.getByText(/^Not synced yet\./)).toBeVisible();

    // Act
    await user.click(card.getByRole("button", { name: "Sync now" }));

    // Assert
    expect(await card.findByRole("button", { name: "Started" })).toBeVisible();
    expect(sent()).toMatchObject([{ path: "/api/sync", person: "me" }]);
  });

  it("shows how far a sync is, and offers no second one", async () => {
    // Arrange and act: the third of twelve kinds, read up to 1 December.
    const { card } = await openCard({
      sync: {
        running: true,
        startedAt: now() - 20,
        step: { n: 3, of: 12, name: "heart-rate", upTo: "2026-12-01", share: 0.25 },
      },
      lastSync: { finishedAt: now() - 900, errors: { steps: "HTTP 500 for https://example.com/x: busy" } },
    });

    // Assert: the failure of the sync before it is not said while a new one runs.
    expect(card.getByText("Reading heart rate, up to 1 Dec. Part 3 of 12.")).toBeVisible();
    expect(card.getByRole("button", { name: "Syncing" })).toBeDisabled();
    expect(card.queryByText(/did not sync/)).toBeNull();
    const track = card.getByText(/^Reading heart rate/).parentElement?.querySelector("i");
    expect(track?.style.getPropertyValue("--v")).toBe("0.25");
  });

  it("says why a sync could not start", async () => {
    const { card, user } = await openCard({
      answers: { "POST /api/sync": () => json({ error: "Google does not answer." }, 502) },
    });
    await user.click(card.getByRole("button", { name: "Sync now" }));
    expect(await card.findByText("Google does not answer.")).toBeVisible();
  });
});

describe("the Google card: data that did not sync", () => {
  it("gives each reason once, with the kinds that share it, and without Google's address", async () => {
    // Arrange
    const refused = "Request had insufficient authentication scopes.";
    const errors = {
      "heart-rate": `HTTP 403 for https://health.example.com/v4/heart: ${refused}`,
      "daily-vo2-max": `HTTP 403 for https://health.example.com/v4/vo2: ${refused}`,
      sleep: "network error: the connection was closed",
    };

    // Act
    const { card } = await openCard({ lastSync: { finishedAt: now(), errors } });

    // Assert
    const said = within(card.getByRole("alert"));
    expect(said.getByRole("heading", { name: "3 kinds of data did not sync" })).toBeVisible();
    expect(said.getAllByRole("listitem").map((x) => [...x.children].map((c) => c.textContent))).toEqual([
      [refused, "heart rate, cardio fitness"],
      ["the connection was closed", "sleep"],
    ]);
    expect(said.queryByText(/https?:/)).toBeNull();
  });

  it("says one kind in the singular", async () => {
    const { card } = await openCard({ lastSync: { finishedAt: now(), errors: { sleep: "busy" } } });
    expect(card.getByRole("heading", { name: "1 kind of data did not sync" })).toBeVisible();
  });

  it("names the failures of the sync that runs, as they come", async () => {
    const { card } = await openCard({ sync: { running: true, errors: { sleep: "busy" } } });
    expect(card.getByRole("heading", { name: "1 kind of data did not sync" })).toBeVisible();
  });
});

describe("the Google card: signing in", () => {
  it("opens Google's own page for a person who is not connected", async () => {
    // Arrange
    const assign = vi.spyOn(page, "assign").mockImplementation(() => {});
    const { card, user } = await openCard({
      login: { connected: false },
      answers: { "POST /api/login": () => json({ url: "https://accounts.example.com/o" }) },
    });
    expect(card.getByText("Not connected")).toBeVisible();
    expect(card.getByText(/Dincharya can read the data and never change it\.$/)).toBeVisible();
    // There is nothing to sync and nothing to disconnect.
    expect(card.queryByRole("button", { name: "Sync now" })).toBeNull();
    expect(card.queryByRole("button", { name: "Disconnect Google" })).toBeNull();

    // Act
    await user.click(card.getByRole("button", { name: "Connect Google" }));

    // Assert
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.example.com/o"));
  });

  it("says that a login has ended, whose account to use, and how to end that for good", async () => {
    const { card } = await openCard({ login: { connected: false, needsLogin: true } });
    expect(card.getByText("The login has ended")).toBeVisible();
    expect(
      card.getByText("Nothing new is read until you sign in again with Alex's own Google account."),
    ).toBeVisible();
    expect(card.getByRole("link", { name: "Google's Audience page" })).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
    expect(card.getByRole("button", { name: "Connect Google" })).toBeVisible();
    // The account can still be taken off, for the person it belongs to.
    expect(card.getByRole("button", { name: "Disconnect Google" })).toBeVisible();
  });

  it.each([
    [0.4, "today"],
    [1.9, "in 1 day"],
    [5.2, "in 5 days"],
  ])("says when Google ends a login with %d days left: %s", async (daysLeft, when) => {
    const { card } = await openCard({ login: { daysLeft } });
    expect(card.getByText(new RegExp(`^Google ends this login ${when}, because`))).toBeVisible();
  });

  it("warns that an account is another person's, and whose data these pages show", async () => {
    const { card } = await openCard({ login: { sameAccountAs: "Maya" } });
    expect(card.getByRole("alert")).toHaveTextContent(
      "This is the same Google account as Maya's, so these pages show Maya's data. Sign in again and pick Alex's own Google account.",
    );
  });

  it("says why the sign-in could not start", async () => {
    const { card, user } = await openCard({
      login: { connected: false },
      answers: { "POST /api/login": () => json({ error: "The Google app has no secret." }, 500) },
    });
    await user.click(card.getByRole("button", { name: "Connect Google" }));
    expect(await card.findByText("The Google app has no secret.")).toBeVisible();
  });
});

describe("the Google card: the way back from Google", () => {
  it.each([
    ["no_account", /^Google did not say which account this is, so nothing was saved\./],
    ["account_in_use", /^That Google account already belongs to another person here/],
    ["access_denied", "Google did not complete the login (access_denied). Try again."],
  ])("says what went wrong for '%s'", async (code, text) => {
    const { card } = await openGoogle({ login: { connected: false } }, `?login=${code}&person=me`);
    expect(card.getByText(text)).toBeVisible();
    expect(card.getByText(text)).toHaveAttribute("role", "alert");
    expect(card.queryByText(/A sync has started/)).toBeNull();
  });

  it("shows the result of another person's sign-in to nobody but that person", async () => {
    const { card } = await openGoogle({}, "?login=account_in_use&person=maya");
    expect(card.getByText(/^A Google sign-in just finished for another person\./)).toBeVisible();
    expect(card.queryByText(/already belongs to another person/)).toBeNull();
  });
});

describe("the Google card: disconnecting", () => {
  it("asks first, says what goes and what stays, and takes the question back on Cancel", async () => {
    // Arrange
    const { card, user, sent } = await openCard();

    // Act
    await user.click(card.getByRole("button", { name: "Disconnect Google" }));

    // Assert
    const ask = within(card.getByRole("alert"));
    expect(ask.getByText(/The synced data of Alex is removed from Dincharya\./)).toBeVisible();
    expect(ask.getByText(/The profile and what was typed in stay/)).toBeVisible();
    await user.click(ask.getByRole("button", { name: "Cancel" }));
    expect(card.queryByRole("alert")).toBeNull();
    expect(card.getByRole("button", { name: "Sync now" })).toBeVisible();
    expect(sent()).toEqual([]);
  });

  it("disconnects the person on screen on the second step", async () => {
    const { card, user, sent } = await openCard({
      people: { you: "me" },
      answers: { "POST /api/disconnect": () => json({ disconnected: true }) },
    });
    await user.click(card.getByRole("button", { name: "Disconnect Google" }));
    await user.click(card.getByRole("button", { name: "Disconnect Alex" }));
    await waitFor(() => expect(sent()).toMatchObject([{ path: "/api/disconnect", person: "me" }]));
  });

  it("says why it could not", async () => {
    const { card, user } = await openCard({
      answers: { "POST /api/disconnect": () => json({ error: "A sync is running." }, 409) },
    });
    await user.click(card.getByRole("button", { name: "Disconnect Google" }));
    await user.click(card.getByRole("button", { name: "Disconnect Alex" }));
    expect(await card.findByText("A sync is running.")).toBeVisible();
  });
});
