import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Status } from "../api.ts";
import { setPerson, setSignedIn } from "../person.ts";
import { SyncBanner } from "./SyncBanner.tsx";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const nowS = () => Math.round(Date.now() / 1000);
type Sync = Status["sync"];
const step = { n: 3, of: 16, name: "daily-resting-heart-rate", upTo: "2026-08-14", share: 0.424 };

/** The banner while the portal says `sync`; `before` is the sync that ended last. Waits for the answer. */
async function open(sync: Partial<Sync>, before: Status["lastSync"] = null) {
  let answered = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("/api/people"))
        return json({ people: [{ id: "me", name: "Alex", connected: true }], defaultId: "me" });
      answered = true;
      return json({
        person: "me",
        profile: { name: "Alex", timeZone: "Europe/London", today: "2026-12-02" },
        login: { connected: true, refreshExpiresAt: null, daysLeft: null, sameAccountAs: null },
        sync: {
          running: true,
          startedAt: nowS(),
          finishedAt: null,
          current: null,
          errors: {},
          step,
          ...sync,
        },
        lastSync: before,
        version: 1,
      });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={client}>
      <SyncBanner />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(answered).toBe(true));
  await waitFor(() => expect(client.isFetching()).toBe(0));
  return container;
}

afterEach(() => {
  setPerson(null);
  setSignedIn(null, null);
  vi.unstubAllGlobals();
});

const yesterday = { finishedAt: nowS() - 86_400, errors: {} };

describe("SyncBanner", () => {
  it("says at once that the first sync reads the history, what it reads and how far it is", async () => {
    await open({});
    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent("Reading your history from Google");
    // The kind of data goes by its plain name, never by Google's.
    expect(banner).toHaveTextContent(
      "Part 3 of 16: resting heart rate, up to 14 Aug. The pages fill in as it comes.",
    );
    expect(screen.getByText("42%")).toBeInTheDocument();
  });

  it("does not name a day while the part has not reached one", async () => {
    await open({ step: { ...step, name: "steps", upTo: null } });
    expect(screen.getByRole("status")).toHaveTextContent("Part 3 of 16: steps. The pages");
  });

  it("says nothing of a later sync that has only begun: the sidebar shows it", async () => {
    expect(await open({ startedAt: nowS() - 20 }, yesterday)).toBeEmptyDOMElement();
  });

  it("says a later sync that takes long, in words that do not promise a history", async () => {
    await open({ startedAt: nowS() - 90 }, yesterday);
    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent("Syncing with Google");
    expect(banner).toHaveTextContent("Part 3 of 16: resting heart rate, up to 14 Aug.");
    expect(banner).not.toHaveTextContent("history");
    expect(banner).not.toHaveTextContent("The pages fill in");
  });

  it("says nothing while no sync runs, or while a sync has not said what it reads", async () => {
    expect(await open({ running: false })).toBeEmptyDOMElement();
    expect(await open({ step: null })).toBeEmptyDOMElement();
  });
});
