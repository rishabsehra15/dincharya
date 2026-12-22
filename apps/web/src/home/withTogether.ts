import type { Home, TogetherView } from "@dincharya/engine";

/**
 * A person's Home with everyone's score added. The Home comes from one person's data; the scores
 * of the others come from the Together view, and are shown only when there are two people or more.
 */
export function withTogether(home: Home, together: TogetherView | undefined): Home {
  if (!together || together.people.length < 2) return home;
  return {
    ...home,
    together: together.people.map((p) => ({
      id: p.id,
      name: p.name,
      tone: p.tone,
      action: p.today.action,
      score: p.today.score,
      provisional: p.today.provisional !== null,
      date: together.date,
    })),
  };
}
