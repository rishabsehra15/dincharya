import "@fontsource-variable/geist";
import "./styles/tokens.css";
import "./styles/base.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { router } from "./router.tsx";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 15_000 } },
});

// The public sample has no server: a worker of the page answers in its place.
if (import.meta.env.MODE === "sample") {
  const { startSample } = await import("./sample/start.ts");
  startSample(new Worker(new URL("./sample/worker.ts", import.meta.url), { type: "module" }));
}

const el = document.getElementById("root");
if (!el) throw new Error("no root element");
createRoot(el).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
