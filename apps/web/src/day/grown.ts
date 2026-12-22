/**
 * A tile on Today grows into the first card of the page it opens, and that card shrinks back into
 * the tile on the way back. The browser does it for two elements that carry one name, and only one
 * may carry it at a time: the tile that was tapped.
 */
const NAME = "hero";
/** The way back is drawn once, and only right after the page was opened from its tile. */
const LAND_MS = 700;

let last: string | null = null;
/** The tile that has the name. It is still on screen when a tap opened its page in another tab. */
let named: HTMLElement | null = null;

const take = (el: HTMLElement): void => {
  if (named) named.style.viewTransitionName = "";
  named = el;
  el.style.viewTransitionName = NAME;
};

/** The tapped tile takes the name, just before the page changes. */
export function from(key: string, el: HTMLElement): void {
  last = key;
  take(el);
}

/** The tile that was opened last takes the name when Today comes back, and gives it up after. */
export const landing =
  (key: string) =>
  (el: HTMLElement | null): void => {
    if (!el || last !== key) return;
    last = null;
    take(el);
    window.setTimeout(() => {
      el.style.viewTransitionName = "";
    }, LAND_MS);
  };
