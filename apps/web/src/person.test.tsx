import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { call, useView } from "./api.ts";
import { forgetSignedIn, getChosenPerson, getPerson, setPerson, setSignedIn, usePerson } from "./person.ts";

afterEach(() => {
  setPerson(null);
  forgetSignedIn();
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function Name() {
  return <p>person: {usePerson() ?? "default"}</p>;
}

/** A page that shows one view, the way every section page does. */
function StepsOf() {
  const q = useView<{ steps: number }>("move");
  return <p>{q.data ? `steps ${q.data.steps}` : "loading"}</p>;
}

describe("person", () => {
  it("remembers the person for this tab and for the next one, and tells the pages", () => {
    setSignedIn(null, "word-1");
    render(<Name />);
    expect(screen.getByText("person: default")).toBeInTheDocument();
    act(() => setPerson("maya"));
    expect(screen.getByText("person: maya")).toBeInTheDocument();
    expect(getPerson()).toBe("maya");
    // The choice is written down together with the login that made it, as one value.
    const kept = JSON.stringify({ id: "maya", by: "word-1" });
    expect(sessionStorage.getItem("dincharya.person")).toBe(kept);
    expect(localStorage.getItem("dincharya.person")).toBe(kept);
    act(() => setPerson(null));
    expect(screen.getByText("person: default")).toBeInTheDocument();
    expect(sessionStorage.getItem("dincharya.person")).toBeNull();
    expect(localStorage.getItem("dincharya.person")).toBeNull();
  });

  it("names the person on every request, and names nobody for the default person", async () => {
    const seen: Array<Record<string, string>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
        seen.push(init.headers);
        return new Response("{}", { status: 200 });
      }),
    );
    await call("/api/status");
    setPerson("maya");
    await call("/api/records/measurement", { method: "POST", body: "{}" });
    expect(seen[0]).not.toHaveProperty("X-Dincharya-Person");
    expect(seen[0]).toMatchObject({ "X-Dincharya-Request": "1" });
    expect(seen[1]).toMatchObject({ "X-Dincharya-Person": "maya", "Content-Type": "application/json" });
  });

  it("never shows one person's numbers while another person's are loading", async () => {
    const steps: Record<string, number> = { default: 5000, maya: 9000 };
    let release: (() => void) | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
        const who = init.headers["X-Dincharya-Person"] ?? "default";
        if (url.startsWith("/api/status"))
          return new Response(JSON.stringify({ person: who, version: 1, sync: { running: false } }));
        // The second person's view is held back, so the moment in between can be looked at.
        if (who === "maya") await new Promise<void>((r) => (release = r));
        return new Response(JSON.stringify({ steps: steps[who] }));
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <StepsOf />
      </QueryClientProvider>,
    );
    await screen.findByText("steps 5000");
    act(() => setPerson("maya"));
    // Wait until the second person's view has been asked for and is being held back.
    await waitFor(() => expect(release).not.toBeNull());
    expect(screen.getByText("loading")).toBeInTheDocument();
    expect(screen.queryByText("steps 5000")).toBeNull();
    act(() => release?.());
    await screen.findByText("steps 9000");
  });
});

describe("a picked person belongs to the login that picked them", () => {
  /** The page as it is after a load: what the browser kept, and a portal that has said nothing. */
  const load = async () => {
    vi.resetModules();
    return import("./person.ts");
  };

  it("stays while the same login is signed in, and is dropped when the portal names another", () => {
    // Alex is signed in and picks Maya's pages.
    setSignedIn("me", "word-me");
    setPerson("maya");
    setSignedIn("me", "word-me");
    expect(getPerson()).toBe("maya");
    // Somebody else signs in to the website in this browser: the pick is not theirs.
    render(<Name />);
    act(() => setSignedIn("maya", "word-maya"));
    expect(getChosenPerson()).toBeNull();
    expect(getPerson()).toBe("maya");
    expect(sessionStorage.getItem("dincharya.person")).toBeNull();
    expect(localStorage.getItem("dincharya.person")).toBeNull();
    expect(screen.getByText("person: maya")).toBeInTheDocument();
  });

  it("tells two logins apart that both belong to nobody", () => {
    // A guest whose address is linked to no person picks Maya's pages.
    setSignedIn(null, "word-guest-1");
    setPerson("maya");
    expect(getPerson()).toBe("maya");
    // Another such login signs in: it does not inherit the pick, and sees the default person.
    setSignedIn(null, "word-guest-2");
    expect(getChosenPerson()).toBeNull();
    expect(getPerson()).toBeNull();
  });

  it("does not count before the portal has said who is signed in", async () => {
    // A choice in the browser from an earlier visit. Until the portal answers, the page is
    // nobody's: the choice is not used for any request.
    localStorage.setItem("dincharya.person", JSON.stringify({ id: "maya", by: "word-me" }));
    const page = await load();
    expect(page.getPerson()).toBeNull();
    expect(page.getChosenPerson()).toBeNull();
    // The same login is signed in: the choice counts again.
    page.setSignedIn("me", "word-me");
    expect(page.getPerson()).toBe("maya");
  });

  it("is dropped at a load under another login, also when this tab and the browser disagree", async () => {
    // This tab still holds the first person's choice; the browser holds a newer one of the
    // second person. Each is one value with its own login, so they cannot be mixed up.
    sessionStorage.setItem("dincharya.person", JSON.stringify({ id: "me", by: "word-me" }));
    localStorage.setItem("dincharya.person", JSON.stringify({ id: "maya", by: "word-maya" }));
    const page = await load();
    page.setSignedIn("maya", "word-maya");
    // The tab's own choice was made by another login: it is dropped, not paired with the newer one.
    expect(page.getChosenPerson()).toBeNull();
    expect(page.getPerson()).toBe("maya");
    expect(sessionStorage.getItem("dincharya.person")).toBeNull();
  });

  it("drops a bare name left by an older version, which names no login", async () => {
    localStorage.setItem("dincharya.person", "me");
    const page = await load();
    page.setSignedIn("maya", "word-maya");
    expect(page.getChosenPerson()).toBeNull();
    expect(page.getPerson()).toBe("maya");
  });

  it("keeps a pick made on this page before the portal answered, as the pick of the login it names", () => {
    setPerson("maya");
    // Not written down yet: it has no login.
    expect(sessionStorage.getItem("dincharya.person")).toBeNull();
    setSignedIn("me", "word-me");
    expect(getPerson()).toBe("maya");
    expect(sessionStorage.getItem("dincharya.person")).toBe(JSON.stringify({ id: "maya", by: "word-me" }));
    setSignedIn("maya", "word-maya");
    expect(getChosenPerson()).toBeNull();
  });
});
