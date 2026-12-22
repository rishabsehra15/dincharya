import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  call,
  HttpError,
  importExport,
  page,
  readExport,
  useAddPerson,
  useDisconnect,
  useKnownPerson,
  useLogin,
  useProfile,
  useStatus,
  useSync,
  useTogether,
  useView,
} from "./api.ts";
import { SignInBar } from "./components/SignInBar.tsx";
import { forgetSignedIn, getPerson, setPerson, setSignedIn } from "./person.ts";
import { session } from "./session.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  session.forgetEdits();
  session.setSignedOut(false);
  document.body.replaceChildren();
  setPerson(null);
  // Back to a tab that the portal has told nothing yet.
  forgetSignedIn();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("call", () => {
  it("asks under the base path and says it is a script, so an ended sign-in answers 401", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => json({}));
    vi.stubGlobal("fetch", fetchMock);
    await call("/api/status");
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe("/api/status");
    expect(init.headers).toMatchObject({ "X-Requested-With": "XMLHttpRequest", "X-Dincharya-Request": "1" });
  });

  it("sends a request for the person it was made for, not for the person on screen", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => json({}));
    vi.stubGlobal("fetch", fetchMock);
    setPerson("maya");
    await call("/api/sleep", {}, "me");
    // null is the portal's default person: no person is named, whoever is on screen.
    await call("/api/sleep", {}, null);
    await call("/api/sleep");
    const who = fetchMock.mock.calls.map(
      (c) => (c[1] as { headers: Record<string, string> }).headers["X-Dincharya-Person"],
    );
    expect(who).toEqual(["me", undefined, "maya"]);
  });

  it("says with every request which login it knows to be signed in, once the portal has said so", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => json({}));
    vi.stubGlobal("fetch", fetchMock);
    const word = () => {
      const [, init] = fetchMock.mock.calls.at(-1) as [string, { headers: Record<string, string> }];
      return init.headers["X-Dincharya-Login"];
    };
    // Before the portal has answered, the tab knows no login and names none.
    await call("/api/people");
    expect(word()).toBeUndefined();
    // The word of the login goes out, not the person: two logins that belong to nobody differ.
    setSignedIn(null, "word-1");
    await call("/api/status");
    expect(word()).toBe("word-1");
    // Where the portal names no login at all (a local server), the value is empty.
    setSignedIn(null, null);
    await call("/api/status");
    expect(word()).toBe("");
  });

  it("loads the page again when the portal says another person is signed in now", async () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    setSignedIn("me", "login-of-me");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "Another person is signed in now.", kind: "SignedInChanged" }, 409)),
    );
    await expect(call("/api/records/measurement", { method: "POST", body: "{}" })).rejects.toMatchObject({
      status: 409,
      kind: "SignedInChanged",
    });
    expect(reload).toHaveBeenCalledTimes(1);
    // Any other 409 is an ordinary error.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "taken", kind: "Conflict" }, 409)),
    );
    await expect(call("/api/people", { method: "POST", body: "{}" })).rejects.toMatchObject({
      kind: "Conflict",
    });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads the page once when the website's sign-in has ended", async () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    // The website's login answers 401 with no portal error in it.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>sign in</html>", { status: 401 })),
    );
    await expect(call("/api/status")).rejects.toMatchObject({ status: 401, kind: "SignedOut" });
    expect(reload).toHaveBeenCalledTimes(1);
    // The reload did not help: the second 401 does not reload again.
    await expect(call("/api/status")).rejects.toBeInstanceOf(HttpError);
    expect(reload).toHaveBeenCalledTimes(1);
    // After a good answer a later ended sign-in reloads again.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ ok: true })),
    );
    await call("/api/status");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 401 })),
    );
    await expect(call("/api/status")).rejects.toMatchObject({ kind: "SignedOut" });
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("keeps the page when something was typed, and says the sign-in has ended", async () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    const form = document.createElement("form");
    const field = document.createElement("input");
    form.append(field);
    document.body.append(form);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    expect(session.hasEdits()).toBe(true);
    // A write somewhere else that goes through (the Sync button) does not make the form saved.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ started: true })),
    );
    await call("/api/sync", { method: "POST" });
    expect(session.hasEdits()).toBe(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 401 })),
    );
    await expect(call("/api/status")).rejects.toMatchObject({ kind: "SignedOut" });
    // No reload: it would lose what was typed. The app shows the way to sign in instead.
    expect(reload).not.toHaveBeenCalled();
    expect(session.signedOut()).toBe(true);
    // Signed in again in another tab: the next good answer clears the notice.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ ok: true })),
    );
    await call("/api/status");
    expect(session.signedOut()).toBe(false);
  });

  it("stops counting a form as typed in once it is reset or has left the page", () => {
    const make = () => {
      const form = document.createElement("form");
      const field = document.createElement("input");
      form.append(field);
      document.body.append(form);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      return form;
    };
    const reset = make();
    reset.dispatchEvent(new Event("reset", { bubbles: true }));
    expect(session.hasEdits()).toBe(false);
    // A saved form is drawn again from the saved values: the one that was typed in is gone.
    const saved = make();
    expect(session.hasEdits()).toBe(true);
    saved.remove();
    expect(session.hasEdits()).toBe(false);
    // Picking a file is not typing.
    const file = document.createElement("input");
    file.type = "file";
    document.body.append(file);
    file.dispatchEvent(new Event("input", { bubbles: true }));
    expect(session.hasEdits()).toBe(false);
  });

  it("treats the portal's own 401 as an ordinary error", async () => {
    const reload = vi.spyOn(page, "reload").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "Connect Google first.", kind: "LoginRequired" }, 401)),
    );
    await expect(call("/api/sync", { method: "POST" })).rejects.toMatchObject({
      status: 401,
      kind: "LoginRequired",
      message: "Connect Google first.",
    });
    expect(reload).not.toHaveBeenCalled();
  });
});

function Who() {
  const st = useStatus();
  return <p>{st.data ? `showing ${st.data.person}` : "waiting"}</p>;
}

/** A portal of two people that says who is signed in. */
function portal(you: string | null | undefined) {
  const asked: Array<string | undefined> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      const who = init.headers["X-Dincharya-Person"];
      if (url.startsWith("/api/people"))
        return json({
          people: [
            { id: "me", name: "Alex", connected: true },
            { id: "maya", name: "Maya", connected: true },
          ],
          defaultId: "me",
          ...(you === undefined ? {} : { you }),
        });
      asked.push(who);
      return json({ person: who ?? "me", sync: { running: false }, version: 1 });
    }),
  );
  return asked;
}

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Who />
    </QueryClientProvider>,
  );

describe("the signed-in person", () => {
  it("is shown when nobody was picked, and never after the default person", async () => {
    const asked = portal("maya");
    show();
    await screen.findByText("showing maya");
    // The status was not asked for the default person first.
    expect(asked).toEqual(["maya"]);
    expect(getPerson()).toBe("maya");
  });

  it("gives way to a person picked in this browser", async () => {
    setPerson("me");
    const asked = portal("maya");
    show();
    await screen.findByText("showing me");
    expect(asked).toEqual(["me"]);
  });

  it("falls back to the default person when the portal names nobody, or somebody it does not hold", async () => {
    const asked = portal(undefined);
    show();
    await screen.findByText("showing me");
    expect(asked).toEqual([undefined]);
    expect(getPerson()).toBeNull();
  });

  it("drops a picked person who is no longer in the portal", async () => {
    setPerson("gone");
    portal("nobody");
    show();
    await screen.findByText("showing me");
    expect(getPerson()).toBeNull();
  });
});

/** A page that shows one view, and says so when its last request failed. */
function Sleep() {
  const q = useView<{ n: number }>("sleep");
  return (
    <p>
      {q.data ? `nights ${q.data.n}${q.isError ? ", refresh failed" : ""}` : q.isError ? "failed" : "loading"}
    </p>
  );
}

describe("useView", () => {
  /** A portal whose status and view answers the test sets one by one. */
  function serve() {
    const state = { version: 1, account: "g1", view: () => json({ n: 14 }) };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/people"))
          return json({ people: [{ id: "me", name: "Me" }], defaultId: "me" });
        if (url.startsWith("/api/status"))
          return json({
            person: "me",
            login: { connected: true, account: state.account },
            sync: { running: false },
            version: state.version,
          });
        return state.view();
      }),
    );
    return state;
  }

  const mount = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <Sleep />
      </QueryClientProvider>,
    );
    return client;
  };

  it("keeps what the page showed when the request after a sync fails", async () => {
    const state = serve();
    const client = mount();
    await screen.findByText("nights 14");
    // A sync finished: the view is asked again, and that request fails.
    state.version = 2;
    state.view = () => json({ error: "boom" }, 500);
    await act(() => client.invalidateQueries({ queryKey: ["status"] }));
    await screen.findByText("nights 14, refresh failed");
  });

  it("asks again for the person a view belongs to, after the tab moved to another person", async () => {
    // A request of person A that waited (a phone that was offline) goes out when B is on screen.
    const asked: Array<[string, string | undefined]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
        const who = init.headers["X-Dincharya-Person"];
        if (url.startsWith("/api/people"))
          return json({ people: [{ id: "me" }, { id: "maya" }], defaultId: "me" });
        if (url.startsWith("/api/status"))
          return json({
            person: who,
            login: { connected: true, account: "g" },
            sync: { running: false },
            version: 1,
          });
        asked.push([url, who]);
        return json({ n: who === "me" ? 14 : 20 });
      }),
    );
    setPerson("me");
    const client = mount();
    await screen.findByText("nights 14");
    act(() => setPerson("maya"));
    await screen.findByText("nights 20");
    asked.length = 0;
    // Every cached view is asked again, the one of the person no longer on screen too.
    await act(() => client.refetchQueries({ queryKey: ["sleep"], type: "all" }));
    expect(asked.map((a) => a[1]).sort()).toEqual(["maya", "me"]);
    const kept = client
      .getQueryCache()
      .findAll({ queryKey: ["sleep"] })
      // A view that was never asked for (made while the status was still loading) holds nothing.
      .filter((q) => q.state.data !== undefined)
      .map((q) => [q.queryKey[3], (q.state.data as { n: number }).n]);
    expect(kept.sort()).toEqual([
      ["maya", 20],
      ["me", 14],
    ]);
  });

  it("does not keep a view of an earlier Google sign-in", async () => {
    const state = serve();
    const client = mount();
    await screen.findByText("nights 14");
    // The person signed in with another account elsewhere; the new view cannot be read yet.
    state.version = 2;
    state.account = "g2";
    state.view = () => json({ error: "boom" }, 500);
    await act(() => client.invalidateQueries({ queryKey: ["status"] }));
    await screen.findByText("failed");
  });
});

/** Everyone's scores, as the Together view gives them. */
function Scores() {
  const q = useTogether();
  const people = (q.data as { people?: Array<{ today: { score: number } }> } | undefined)?.people;
  return <p>{people ? `scores ${people.map((x) => x.today.score).join(" ")}` : "loading"}</p>;
}

describe("useTogether", () => {
  it("never reuses a view made before one of its people signed in to Google again", async () => {
    const state = { account: "g1", score: 43 };
    let release: (() => void) | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/people"))
          return json({
            people: [
              { id: "me", name: "Me", account: "x1" },
              { id: "maya", name: "Maya", account: state.account },
            ],
            defaultId: "me",
          });
        // The view after the new sign-in is held back, so the moment in between can be looked at.
        if (state.account === "g2") await new Promise<void>((r) => (release = r));
        return json({ people: [{ today: { score: 80 } }, { today: { score: state.score } }] });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <Scores />
      </QueryClientProvider>,
    );
    await screen.findByText("scores 80 43");
    // Maya signs in with another account on another device; this tab learns it from the list.
    state.account = "g2";
    state.score = 61;
    await act(() => client.invalidateQueries({ queryKey: ["people"] }));
    await screen.findByText("loading");
    expect(screen.queryByText("scores 80 43")).toBeNull();
    await act(async () => release?.());
    await screen.findByText("scores 80 61");
  });
});

/** The button that starts a sync, and the profile's name once it is known. */
function SyncButton() {
  const sync = useSync();
  return (
    <button type="button" onClick={() => sync.mutate()}>
      Sync
    </button>
  );
}

function ProfileName() {
  const q = useProfile();
  return <p>{q.data ? `profile of ${q.data.name}` : "no profile yet"}</p>;
}

/** A page of one person's settings: its form is drawn only while the app knows whose pages it shows. */
function SettingsLike() {
  const who = useKnownPerson();
  const profile = useProfile();
  if (!who.known) return <p>who is signed in is not known</p>;
  return <p>{profile.data ? `form for ${profile.data.name}` : "no form"}</p>;
}

function ConnectButton() {
  const login = useLogin();
  return (
    <button type="button" onClick={() => login.mutate()}>
      Connect Google
    </button>
  );
}

describe("a write for one person", () => {
  afterEach(() => onlineManager.setOnline(true));

  it("stays with the person it was started for while it waits and the page moves on", async () => {
    const sent: Array<[string, string | undefined]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { method?: string; headers: Record<string, string> }) => {
        if (init.method === "POST") sent.push([url, init.headers["X-Dincharya-Person"]]);
        return json({ started: true });
      }),
    );
    setSignedIn(null, null);
    setPerson("me");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SyncButton />
      </QueryClientProvider>,
    );
    // The phone is offline: the write is started for "me" and waits.
    act(() => onlineManager.setOnline(false));
    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    // The page moves to Maya, which draws the button again, and the phone comes back.
    act(() => setPerson("maya"));
    expect(sent).toEqual([]);
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual(["/api/sync", "me"]);
  });
});

function AddButton() {
  const add = useAddPerson();
  return (
    <>
      <button
        type="button"
        onClick={() => add.mutate({ name: "Maya", birthDate: "1996-01-02", sex: "female", heightCm: 160 })}
      >
        Add
      </button>
      {add.isError && <p>{add.error.message}</p>}
    </>
  );
}

function DisconnectButton() {
  const disconnect = useDisconnect();
  return (
    <button type="button" onClick={() => disconnect.mutate()}>
      Disconnect
    </button>
  );
}

describe("disconnecting Google", () => {
  it("is sent for the person on screen at the click, as a write", async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init: { method?: string; headers: Record<string, string> }) =>
        json({ disconnected: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    setSignedIn("me", "word-me");
    setPerson("maya");
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DisconnectButton />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      { method?: string; headers: Record<string, string> },
    ];
    expect(url).toBe("/api/disconnect");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "X-Dincharya-Person": "maya",
      "X-Dincharya-Login": "word-me",
      "X-Dincharya-Request": "1",
    });
  });
});

describe("adding a person", () => {
  it("sends nothing before the portal has said who is signed in", async () => {
    const fetchMock = vi.fn(async () => json({ id: "maya" }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AddButton />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByText("Dincharya has not said who is signed in yet. Try again.");
    expect(fetchMock).not.toHaveBeenCalled();
    // Once the portal has answered, the request goes out with the login.
    act(() => setSignedIn(null, "word-1"));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(init.headers["X-Dincharya-Login"]).toBe("word-1");
  });
});

describe("the Google sign-in", () => {
  /** A portal whose answer to "start a login" the test lets go when it wants. */
  function serve() {
    const held: Array<() => void> = [];
    const asked: Array<string | undefined> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
        asked.push(init.headers["X-Dincharya-Person"]);
        await new Promise<void>((r) => held.push(r));
        return json({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=me.abc" });
      }),
    );
    return { held, asked };
  }
  const mount = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConnectButton />
      </QueryClientProvider>,
    );

  it("opens Google's page for the person on screen", async () => {
    const assign = vi.spyOn(page, "assign").mockImplementation(() => {});
    const { held, asked } = serve();
    setSignedIn(null, null);
    setPerson("me");
    mount();
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(held).toHaveLength(1));
    await act(async () => held[0]?.());
    await waitFor(() => expect(assign).toHaveBeenCalledWith(expect.stringContaining("accounts.google.com")));
    expect(asked).toEqual(["me"]);
  });

  it("does not open Google's page when the page moved to another person before the answer came", async () => {
    const assign = vi.spyOn(page, "assign").mockImplementation(() => {});
    const { held, asked } = serve();
    setSignedIn(null, null);
    setPerson("me");
    mount();
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(held).toHaveLength(1));
    // The answer is still on its way when Maya is put on screen.
    act(() => setPerson("maya"));
    await act(async () => held[0]?.());
    await new Promise((r) => setTimeout(r, 20));
    // The login was started for "me": Google's page for it must not open over Maya's page.
    expect(asked).toEqual(["me"]);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("who is signed in", () => {
  it("shows nobody's profile or status when the portal could not say who is signed in", async () => {
    // A new browser, nobody picked, and the list of people fails.
    const state = { fail: true };
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
        if (url.startsWith("/api/people")) {
          if (state.fail) return json({ error: "boom" }, 500);
          return json({ people: [{ id: "me" }, { id: "maya" }], defaultId: "me", you: "maya" });
        }
        asked.push(`${url} ${init.headers["X-Dincharya-Person"] ?? "default"}`);
        if (url.startsWith("/api/status"))
          return json({ person: "maya", login: { connected: true }, sync: { running: false }, version: 1 });
        return json({ name: "Maya", n: 20 });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ProfileName />
        <Who />
        <Sleep />
      </QueryClientProvider>,
    );
    // The view says what is wrong; nothing was asked for the default person.
    await screen.findByText("failed");
    expect(screen.getByText("no profile yet")).toBeInTheDocument();
    expect(screen.getByText("waiting")).toBeInTheDocument();
    expect(asked).toEqual([]);
    // The lookup works again: everything is asked for the person who is signed in.
    state.fail = false;
    await act(() => client.refetchQueries({ queryKey: ["people"] }));
    await screen.findByText("profile of Maya");
    await screen.findByText("nights 20");
    expect(asked.every((a) => a.endsWith(" maya"))).toBe(true);
    expect(asked.length).toBeGreaterThan(0);
  });
});

describe("a lookup of who is signed in that fails", () => {
  it("hides nothing later on: the page stays, and its requests carry the login for the portal to check", async () => {
    // The first lookup worked and a profile loaded. A later lookup fails.
    const state = { fail: false };
    const words: Array<string | undefined> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
        if (url.startsWith("/api/people")) {
          if (state.fail) return json({ error: "boom" }, 500);
          return json({
            people: [{ id: "me" }, { id: "maya" }],
            defaultId: "me",
            you: "me",
            login: "word-me",
          });
        }
        words.push(init.headers["X-Dincharya-Login"]);
        return json({ name: "Alex" });
      }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <SettingsLike />
      </QueryClientProvider>,
    );
    await screen.findByText("form for Alex");
    state.fail = true;
    await act(() => client.refetchQueries({ queryKey: ["people"] }));
    // The form stays. What protects another person's data now is the portal's own check: every
    // request names the login this tab was opened under.
    expect(screen.getByText("form for Alex")).toBeInTheDocument();
    words.length = 0;
    await act(() => client.refetchQueries({ queryKey: ["profile"] }));
    expect(words).toEqual(["word-me"]);
  });

  it("shows nothing personal while the first lookup has failed, also for a person found in the browser", async () => {
    // A choice left in this browser, by whoever was signed in before.
    localStorage.setItem("dincharya.person", JSON.stringify({ id: "maya", by: "word-maya" }));
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.startsWith("/api/people")) return json({ error: "boom" }, 500);
        asked.push(url);
        return json({ name: "Maya" });
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SettingsLike />
      </QueryClientProvider>,
    );
    await screen.findByText("who is signed in is not known");
    expect(asked).toEqual([]);
  });
});

describe("the profile", () => {
  it("is not asked for until the portal has said who is signed in", async () => {
    // A new browser: nobody is picked, and the list of people is slow.
    let answer: (() => void) | null = null;
    const asked: Array<string | undefined> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
        if (url.startsWith("/api/people")) {
          await new Promise<void>((r) => (answer = r));
          return json({ people: [{ id: "me" }, { id: "maya" }], defaultId: "me", you: "maya" });
        }
        asked.push(init.headers["X-Dincharya-Person"]);
        return json({ name: init.headers["X-Dincharya-Person"] === "maya" ? "Maya" : "Alex" });
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProfileName />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(answer).not.toBeNull());
    // While the list is on its way the default person's profile is not loaded or shown.
    expect(screen.getByText("no profile yet")).toBeInTheDocument();
    expect(asked).toEqual([]);
    await act(async () => answer?.());
    await screen.findByText("profile of Maya");
    expect(asked).toEqual(["maya"]);
  });
});

describe("SignInBar", () => {
  it("shows the way to sign in again only while the sign-in has ended, in a new tab", async () => {
    const { container } = render(<SignInBar />);
    expect(container.textContent).toBe("");
    session.setSignedOut(true);
    const link = await screen.findByRole("link", { name: "Sign in again" });
    // A new tab keeps this page, and so what was typed on it.
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("href")).toBe("/");
    expect(screen.getByRole("alert").textContent).toContain("What you typed is still here");
  });
});

describe("importExport", () => {
  const file = {
    format: "health-portal-export",
    version: 1,
    person: "me",
    profile: {},
    records: [],
  } as never;

  it("sends the file to the person it was picked for, even after the tab moved to another person", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) =>
      json({ profileFields: 0, records: 0 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    // The tab now shows Maya; the file was picked while it showed "me".
    setPerson("maya");
    await importExport(file, "me", false);
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe("/api/import");
    expect(init.headers["X-Dincharya-Person"]).toBe("me");
  });

  it("names the person in the address only when the user said so", async () => {
    const fetchMock = vi.fn(async (_url: string) => json({ profileFields: 0, records: 0 }));
    vi.stubGlobal("fetch", fetchMock);
    await importExport(file, "maya", true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/import?into=maya");
  });
});

describe("readExport", () => {
  const good = { format: "health-portal-export", version: 1, person: "me", profile: {}, records: [] };

  it("reads a file the portal made", () => {
    expect(readExport(JSON.stringify(good))).toEqual(good);
  });

  it("refuses a file that is not an export, with a plain reason", () => {
    for (const text of [
      "not json",
      "null",
      "[]",
      JSON.stringify({ ...good, format: "other" }),
      JSON.stringify({ ...good, records: 1 }),
    ])
      expect(() => readExport(text)).toThrow("This file is not a Dincharya export.");
    expect(() => readExport(JSON.stringify({ ...good, version: 2 }))).toThrow("newer Dincharya");
  });
});
