import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SampleNote } from "../components/SampleNote.tsx";
import { type Answer, type Ask, startSample } from "./start.ts";

describe("startSample", () => {
  const out = vi.fn(async () => new Response("from the network"));
  let asked: Ask[] = [];
  let say: (a: Answer) => void = () => {};

  beforeEach(() => {
    asked = [];
    out.mockClear();
    vi.stubGlobal("fetch", out);
    startSample({
      postMessage: (m: Ask) => void asked.push(m),
      addEventListener: (_: string, on: (e: MessageEvent<Answer>) => void) => {
        say = (data) => on({ data } as MessageEvent<Answer>);
      },
    } as never);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("answers a request to the API from the worker, whatever the order of the answers", async () => {
    // Arrange and act
    const first = fetch("/api/home", { headers: { "X-Dincharya-Person": "maya" } });
    const second = fetch("/api/profile", { method: "PUT", body: '{"stepGoal":9000}' });
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    const [home, profile] = [asked.find((a) => a.method === "GET"), asked.find((a) => a.method === "PUT")];
    say({ id: profile?.id ?? 0, status: 400, type: "application/json", body: '{"error":"no"}' });
    say({ id: home?.id ?? 0, status: 200, type: "application/json", body: '{"score":84}' });

    // Assert
    expect(home).toMatchObject({ url: `${location.origin}/api/home`, body: null });
    expect(home?.headers["x-dincharya-person"]).toBe("maya");
    expect(profile?.body).toBe('{"stepGoal":9000}');
    expect(await (await first).json()).toEqual({ score: 84 });
    expect((await second).status).toBe(400);
    expect(out).not.toHaveBeenCalled();
  });

  it("lets every other request go out", async () => {
    await fetch("/favicon.svg");
    await fetch("https://example.com/api/home");
    expect(out).toHaveBeenCalledTimes(2);
    expect(asked).toEqual([]);
  });
});

describe("SampleNote", () => {
  it("says that the people are invented, and leads to one's own", () => {
    render(<SampleNote on />);
    expect(screen.getByRole("complementary", { name: "About this sample" })).toHaveTextContent(
      "Alex and Maya are invented.",
    );
    expect(screen.getByRole("link", { name: "Get your own" })).toHaveAttribute("href", "../#start");
  });

  it("is not in the app itself", () => {
    const { container } = render(<SampleNote />);
    expect(container).toBeEmptyDOMElement();
  });
});
