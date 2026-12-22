import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PersonExport } from "../api.ts";
import { profile } from "../pages/fixtures.ts";
import { json, open, reset, type Setup, show } from "../pages/testing.ts";
import { setPerson } from "../person.ts";

afterEach(reset);

const kept = (person: string, name: string): PersonExport => ({
  format: "dincharya-export",
  version: 1,
  exportedAt: "2026-12-01T09:00:00Z",
  person,
  profile: profile({ name }),
  records: [{ id: "m1", kind: "measurement", date: "2026-10-03", json: { cm: 88 } }],
});
const fileOf = (data: unknown) =>
  new File([typeof data === "string" ? data : JSON.stringify(data)], "dincharya-me.json", {
    type: "application/json",
  });

/** Settings with "Your records" open, for Alex. */
async function openRecords(answers: Setup["answers"] = {}) {
  const app = open("/settings", { profile: profile() }, { people: { you: "me" }, answers });
  await screen.findByLabelText("Steps a day");
  show("Your records");
  return { ...app, user: userEvent.setup() };
}

describe("Settings: keeping the file", () => {
  it("saves everything that was typed in as one file, named after the person", async () => {
    // Arrange: a browser that keeps what it is given to save.
    const saved: Array<{ name: string; blob: Blob | undefined }> = [];
    let blob: Blob | undefined;
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: (b: Blob) => {
          blob = b;
          return "blob:dincharya";
        },
        revokeObjectURL: vi.fn(),
      }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, blob });
    });
    const { user, asked } = await openRecords({ "/api/export": () => json(kept("me", "Alex")) });
    expect(screen.getByText(/The synced data is not in it/)).toBeVisible();

    // Act
    await user.click(screen.getByRole("button", { name: /^Download the file/ }));

    // Assert
    expect(await screen.findByText("Saved 1 record and the profile.")).toBeVisible();
    expect(saved.map((s) => s.name)).toEqual(["dincharya-me.json"]);
    expect(JSON.parse((await saved[0]?.blob?.text()) ?? "")).toEqual(kept("me", "Alex"));
    expect(asked.find((a) => a.path === "/api/export")?.person).toBe("me");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:dincharya");
  });

  it("says why there is no file", async () => {
    const { user } = await openRecords({ "/api/export": () => json({ error: "The store is locked." }, 503) });
    await user.click(screen.getByRole("button", { name: /^Download the file/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The store is locked.");
  });
});

describe("Settings: loading a file", () => {
  it("loads the person's own file at once, and says what came in", async () => {
    // Arrange
    const { user, sent } = await openRecords({
      "POST /api/import": () => json({ profileFields: 14, records: 1 }),
    });

    // Act
    await user.upload(screen.getByLabelText("Load a file"), fileOf(kept("me", "Alex")));

    // Assert
    expect(await screen.findByText("Loaded 1 record and 14 profile settings for Alex.")).toBeVisible();
    expect(sent()).toMatchObject([{ path: "/api/import", person: "me", body: { person: "me" } }]);
  });

  it("asks before it puts another person's file into this one", async () => {
    // Arrange: the portal refuses Maya's file for Alex until it is told that this is meant.
    const { user, sent } = await openRecords({
      "POST /api/import": () => json({ error: "Another person's file.", kind: "WrongPerson" }, 409),
      "POST /api/import?into=me": () => json({ profileFields: 14, records: 1 }),
    });

    // Act
    await user.upload(screen.getByLabelText("Load a file"), fileOf(kept("maya", "Maya")));

    // Assert: whose file it is and whose data it would change.
    const ask = within(await screen.findByRole("alert"));
    expect(
      ask.getByText(
        "This file was made from another person (Maya). Loading it puts their profile and records into Alex.",
      ),
    ).toBeVisible();
    expect(sent()).toHaveLength(1);
    await user.click(ask.getByRole("button", { name: "Load it into Alex" }));
    expect(await screen.findByText(/^Loaded 1 record .* for Alex\.$/)).toBeVisible();
    expect(sent().map((a) => a.path)).toEqual(["/api/import", "/api/import?into=me"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("loads nothing when the question is taken back", async () => {
    const { user, sent } = await openRecords({
      "POST /api/import": () => json({ error: "Another person's file.", kind: "WrongPerson" }, 409),
    });
    await user.upload(screen.getByLabelText("Load a file"), fileOf(kept("maya", "Maya")));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sent()).toHaveLength(1);
  });

  it("drops an open question when another person comes on screen", async () => {
    // Arrange: the question about Maya's file is open for Alex.
    const status = (person: string, name: string) => ({
      person,
      profile: { name, timeZone: "Europe/London", offset: 0, today: "2026-12-02" },
      login: { connected: true, daysLeft: null, refreshExpiresAt: null, sameAccountAs: null },
      sync: { running: false, errors: {} },
      lastSync: null,
      version: 1,
    });
    let on = status("me", "Alex");
    const { user } = await openRecords({
      "/api/status": () => json(on),
      "POST /api/import": () => json({ error: "Another person's file.", kind: "WrongPerson" }, 409),
    });
    await user.upload(screen.getByLabelText("Load a file"), fileOf(kept("maya", "Maya")));
    await screen.findByRole("button", { name: "Load it into Alex" });

    // Act
    on = status("maya", "Maya");
    act(() => setPerson("maya"));

    // Assert
    await waitFor(() => expect(screen.getByText(/body scans and measurements Maya typed in/)).toBeVisible());
    expect(screen.queryByRole("button", { name: /^Load it into/ })).toBeNull();
  });

  it.each([
    ["no file of Dincharya", "a list of things", "This file is not a Dincharya export."],
    ["another kind of file", { format: "other", records: [] }, "This file is not a Dincharya export."],
    [
      "a file of a newer Dincharya",
      { ...kept("me", "Alex"), version: 2 },
      "This export was made by a newer Dincharya. Update this one first.",
    ],
  ])("says what is wrong with %s, and sends nothing", async (_, data, text) => {
    const { user, sent } = await openRecords();
    await user.upload(screen.getByLabelText("Load a file"), fileOf(data));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(sent()).toEqual([]);
  });
});
