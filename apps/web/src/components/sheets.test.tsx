import type { Method as MethodText, StripDay } from "@dincharya/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPerson, setSignedIn } from "../person.ts";
import { Routed } from "../test/routed.tsx";
import { Air, Backdrop } from "./Air.tsx";
import { Method, MethodBody } from "./Method.tsx";
import { InfoButton, SheetButton, TableButton } from "./SheetButton.tsx";
import { Turn } from "./Turn.tsx";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const query = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

afterEach(() => {
  setPerson(null);
  setSignedIn(null, null);
  delete document.documentElement.dataset.mood;
  vi.unstubAllGlobals();
});

describe("SheetButton", () => {
  it("opens what it holds in a sheet, and gives the focus back when the sheet closes", () => {
    // Arrange
    render(
      <SheetButton label="Add a measurement" title="A tape measurement">
        <p>The form</p>
      </SheetButton>,
    );
    const button = screen.getByRole("button", { name: "Add a measurement" });
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.queryByText("The form")).toBeNull();

    // Act
    button.focus();
    fireEvent.click(button);

    // Assert
    const sheet = screen.getByRole("dialog", { name: "A tape measurement" });
    expect(within(sheet).getByText("The form")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("closes when what it holds asks for it, as a form does that is saved", () => {
    render(
      <SheetButton label="Add">
        {(close) => (
          <button type="button" onClick={close}>
            Save
          </button>
        )}
      </SheetButton>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("goes by its own text where it has one, else by its label", () => {
    render(
      <>
        <SheetButton label="Add a blood test" text="Blood test" kind="pill">
          -
        </SheetButton>
        <InfoButton label="How this is made">-</InfoButton>
      </>,
    );
    expect(screen.getByRole("button", { name: "Blood test" })).not.toHaveAttribute("title");
    expect(screen.getByRole("button", { name: "How this is made" })).toHaveAttribute(
      "title",
      "How this is made",
    );
  });

  it("names a table's button and its sheet by what the picture shows", () => {
    render(<TableButton title="Steps a day">the table</TableButton>);
    fireEvent.click(screen.getByRole("button", { name: "Steps a day: show as a table" }));
    expect(screen.getByRole("dialog", { name: "Steps a day" })).toHaveTextContent("the table");
  });
});

describe("Method", () => {
  const steps: MethodText = {
    id: "steps",
    name: "Steps",
    what: "The steps your tracker counted.",
    how: ["Add up the day.", "Compare it with your goal."],
    evidence: { grade: "strong", why: "Many cohorts agree." },
    limits: ["A pushed trolley hides steps."],
    sources: [
      {
        id: "a-2020",
        cite: "Walker 2020",
        authors: "Walker A",
        title: "A study of walking",
        journal: "Lancet",
        year: 2020,
        ref: "PMID 123",
        design: "cohort",
        people: 78_500,
        who: "UK adults",
        finding: "More steps went with better health.",
      },
      {
        id: "b-2005",
        cite: "Book 2005",
        authors: "Book B",
        title: "A book on walking",
        journal: "Press",
        year: 2005,
        ref: "A textbook",
        design: "method",
        people: null,
        who: "",
        finding: "Walking counts.",
      },
    ],
  };

  const open = async (methods: Record<string, MethodText>, ui: React.ReactNode, status = 200) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(methods), { status })),
    );
    const client = query();
    render(
      <QueryClientProvider client={client}>
        <Routed>{ui}</Routed>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(client.getQueryState(["methods"])?.fetchStatus).toBe("idle"));
  };

  it("says on the card how many studies stand behind the number, and how good the evidence is", async () => {
    await open({ steps }, <Method id="steps" />);
    const button = screen.getByRole("button", { name: "How this is made: 2 studies, strong evidence" });
    expect(button).toHaveTextContent("2 studies");
  });

  it("is a plain i beside a small number", async () => {
    await open({ steps }, <Method id="steps" small />);
    expect(screen.getByRole("button", { name: "How this is made" })).toHaveTextContent("");
  });

  it("shows the evidence, today's own numbers, the studies, the way it is made and its limits", async () => {
    // Arrange
    await open(
      { steps },
      <Method id="steps">
        <p>9,200 steps today.</p>
      </Method>,
    );

    // Act
    fireEvent.click(screen.getByRole("button", { name: /^How this is made/ }));

    // Assert
    const sheet = screen.getByRole("dialog", { name: "How this is made" });
    const order = [
      "The steps your tracker counted.",
      "Strong evidence",
      "Many cohorts agree.",
      "9,200 steps today.",
      "The 2 studies behind it",
      "More steps went with better health.",
      "How it is made",
      "Add up the day.",
      "Limits",
      "A pushed trolley hides steps.",
      "All the research",
    ].map((x) => sheet.textContent?.indexOf(x) as number);
    expect(order.every((x) => x >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    expect(within(sheet).getByRole("link", { name: "All the research" })).toHaveAttribute(
      "href",
      "/research",
    );
  });

  it("gives each study its kind, its people and a link to the paper", async () => {
    await open({ steps }, <Method id="steps" />);
    fireEvent.click(screen.getByRole("button", { name: /^How this is made/ }));
    const [walker, book] = screen
      .getAllByRole("listitem")
      .filter((x) => /Walker|Book/.test(x.textContent ?? "")) as [HTMLElement, HTMLElement];
    expect(walker).toHaveTextContent("Cohort");
    expect(walker).toHaveTextContent("78,500 people");
    expect(walker).toHaveTextContent("UK adults");
    // A paper with an address is a link that opens beside the app; another source is plain text.
    const link = within(walker).getByRole("link", { name: "Walker 2020 Lancet (opens the paper)" });
    expect(link).toHaveAttribute("href", "https://pubmed.ncbi.nlm.nih.gov/123/");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(book).not.toHaveTextContent("people");
    expect(within(book).queryByRole("link")).toBeNull();
  });

  it("has a label of its own where the card needs one, and no heading for limits it does not have", async () => {
    const one = { ...steps, limits: [], sources: steps.sources.slice(0, 1) };
    await open({ steps: one }, <Method id="steps" label="How steps are counted" />);
    fireEvent.click(screen.getByRole("button", { name: "How steps are counted: 1 study, strong evidence" }));
    const sheet = screen.getByRole("dialog", { name: "How steps are counted" });
    expect(within(sheet).queryByRole("heading", { name: "Limits" })).toBeNull();
    expect(within(sheet).getByRole("heading", { name: "The study behind it" })).toBeInTheDocument();
  });

  it("offers no button for a method that the portal does not know", async () => {
    await open({ steps }, <Method id="unknown" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says so in an open sheet when the research could not be loaded", async () => {
    await open({}, <MethodBody id="steps" />, 500);
    expect(await screen.findByRole("alert")).toHaveTextContent("The research could not be loaded.");
  });
});

describe("Turn", () => {
  const turn = (atNow: boolean) => {
    const on = { onBefore: vi.fn(), onAfter: vi.fn(), onNow: vi.fn() };
    render(
      <Turn label="Day" before="The day before" after="The day after" now="Today" atNow={atNow} {...on} />,
    );
    return on;
  };
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it("goes back, on, and to now", () => {
    const on = turn(false);
    press("The day before");
    press("The day after");
    press("Today");
    expect(screen.getByRole("group", { name: "Day" })).toBeInTheDocument();
    expect([on.onBefore, on.onAfter, on.onNow].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it("goes only back from now: nothing comes after it", () => {
    const on = turn(true);
    expect(screen.getByRole("button", { name: "The day after" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Today" })).toBeDisabled();
    press("The day before");
    expect(on.onBefore).toHaveBeenCalledOnce();
  });
});

describe("Air", () => {
  const days: StripDay[] = [
    { date: "2026-11-30", score: 30, verdict: "rest", provisional: false },
    { date: "2026-12-01", score: null, verdict: null, provisional: false },
    { date: "2026-12-02", score: 74, verdict: "go", provisional: false },
  ];
  const mood = () => document.documentElement.dataset.mood;

  const open = async (path: string) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/people"))
          return json({ people: [{ id: "me", name: "Alex", connected: true }], defaultId: "me" });
        if (url.startsWith("/api/status"))
          return json({ person: "me", profile: { today: "2026-12-02" }, login: {}, sync: {}, version: 1 });
        return json({ days });
      }),
    );
    const router = createRouter({
      routeTree: createRootRoute({ component: Air }),
      history: createMemoryHistory({ initialEntries: [path] }),
    });
    render(
      <QueryClientProvider client={query()}>
        <RouterProvider router={router as never} />
      </QueryClientProvider>,
    );
    return router;
  };

  it("takes its colour from the newest day, and from another day when that one is on screen", async () => {
    const router = await open("/");
    await waitFor(() => expect(mood()).toBe("go"));
    await act(() => router.navigate({ to: "/", search: { date: "2026-11-30" } as never }));
    await waitFor(() => expect(mood()).toBe("rest"));
  });

  it("has no mood for a day without a verdict, or a day that the portal does not hold", async () => {
    const router = await open("/?date=2026-12-02");
    await waitFor(() => expect(mood()).toBe("go"));
    await act(() => router.navigate({ to: "/", search: { date: "2026-12-01" } as never }));
    await waitFor(() => expect(mood()).toBe("none"));
    await act(() => router.navigate({ to: "/", search: { date: "2024-01-01" } as never }));
    await waitFor(() => expect(mood()).toBe("none"));
  });

  it("is hidden from a screen reader: the page says the same in words", () => {
    const { container } = render(<Backdrop />);
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
    expect(container).toHaveTextContent("");
  });
});
