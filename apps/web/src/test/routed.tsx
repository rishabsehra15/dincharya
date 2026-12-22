import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

/** A piece of a page on its own, with a router around it, for a part that holds a link. */
export function Routed({ children }: { children: ReactNode }) {
  const root = createRootRoute({ component: () => children });
  const rest = createRoute({ getParentRoute: () => root, path: "$" });
  const router = createRouter({ routeTree: root.addChildren([rest]), history: createMemoryHistory() });
  return <RouterProvider router={router as never} />;
}
