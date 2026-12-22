import { createHashHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { usePeople } from "./api.ts";
import { routerBase } from "./base.ts";
import { Air, Backdrop } from "./components/Air.tsx";
import { Shell } from "./components/Shell.tsx";
import { SignInBar } from "./components/SignInBar.tsx";
import { DayPage } from "./day/Day.tsx";
import { BodyPage } from "./pages/Body.tsx";
import { HeartPage } from "./pages/Heart.tsx";
import { MovePage } from "./pages/Move.tsx";
import { PatternsPage } from "./pages/Patterns.tsx";
import { RecordPage } from "./pages/Record.tsx";
import { ResearchPage } from "./pages/Research.tsx";
import { SettingsPage } from "./pages/Settings.tsx";
import { Door, isDoor } from "./pages/SignUp.tsx";
import { SleepPage } from "./pages/Sleep.tsx";
import { TogetherPage } from "./pages/Together.tsx";
import { TrainingPage } from "./pages/Training.tsx";
import { WeekPage } from "./pages/Week.tsx";
import { Welcome } from "./pages/Welcome.tsx";
import { usePerson } from "./person.ts";
import { MorePage } from "./phone/More.tsx";
import { PhoneShell } from "./phone/PhoneShell.tsx";
import { useRouteFocus, useRouteTitle } from "./route.tsx";
import { useWide } from "./useWide.ts";

const isDate = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);

/** One app, two surfaces: the website view on a wide screen, the phone app on a narrow one. */
function Frame() {
  const wide = useWide();
  const people = usePeople();
  const person = usePerson();
  // The title names the page on screen, and a new page takes the focus.
  useRouteTitle(wide);
  useRouteFocus();
  // A login without an account gets the door and nothing behind it.
  if (isDoor(people.error))
    return (
      <>
        <Backdrop />
        <Door error={people.error} />
      </>
    );
  const shown = people.data?.people.find((x) => x.id === (person ?? people.data.defaultId));
  if (shown?.factsKnown === false)
    return (
      <>
        <Backdrop />
        <Welcome connected={shown.connected} />
      </>
    );
  return (
    <>
      <Air />
      <SignInBar />
      {wide ? <Shell /> : <PhoneShell />}
    </>
  );
}

const root = createRootRoute({ component: Frame });

export const todayRoute = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: (s: Record<string, unknown>): { date?: string } => (isDate(s.date) ? { date: s.date } : {}),
  component: DayPage,
});

export const settingsRoute = createRoute({
  getParentRoute: () => root,
  path: "/settings",
  validateSearch: (s: Record<string, unknown>): { login?: string; person?: string } => ({
    ...(typeof s.login === "string" ? { login: s.login } : {}),
    ...(typeof s.person === "string" ? { person: s.person } : {}),
  }),
  component: SettingsPage,
});

/** The week page takes the same `date` as Today, so a finished week can be reopened and linked. */
export const weekRoute = createRoute({
  getParentRoute: () => root,
  path: "/week",
  validateSearch: (s: Record<string, unknown>): { date?: string } => (isDate(s.date) ? { date: s.date } : {}),
  component: WeekPage,
});

/** Together takes the same `date` as Today, so both people's day before can be opened and linked. */
export const togetherRoute = createRoute({
  getParentRoute: () => root,
  path: "/together",
  validateSearch: (s: Record<string, unknown>): { date?: string } => (isDate(s.date) ? { date: s.date } : {}),
  component: TogetherPage,
});

const page = <P extends string>(path: P, component: () => React.JSX.Element) =>
  createRoute({ getParentRoute: () => root, path, component });

const routes = [
  todayRoute,
  weekRoute,
  page("/sleep", SleepPage),
  page("/heart", HeartPage),
  page("/training", TrainingPage),
  page("/body", BodyPage),
  page("/move", MovePage),
  page("/patterns", PatternsPage),
  togetherRoute,
  page("/record", RecordPage),
  page("/research", ResearchPage),
  page("/more", MorePage),
  settingsRoute,
];

export const routeTree = root.addChildren(routes);

/** The sample is a set of plain files on any web server, so its pages are told apart after the "#". */
const sample = import.meta.env.MODE === "sample";

export const router = createRouter({
  routeTree,
  basepath: sample ? "/" : routerBase(),
  ...(sample ? { history: createHashHistory() } : {}),
  defaultPreload: "intent",
  // Where the browser can, one screen turns into the next; the bars stay where they are.
  defaultViewTransition: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

/** Sections shown in the sidebar, in order. */
export const SECTIONS: Array<{ to: string; label: string }> = [
  { to: "/", label: "Today" },
  { to: "/week", label: "Week" },
  { to: "/sleep", label: "Sleep" },
  { to: "/heart", label: "Heart" },
  { to: "/training", label: "Training" },
  { to: "/body", label: "Body" },
  { to: "/move", label: "Move" },
  { to: "/patterns", label: "Patterns" },
  { to: "/record", label: "Record" },
  { to: "/research", label: "Research" },
];
