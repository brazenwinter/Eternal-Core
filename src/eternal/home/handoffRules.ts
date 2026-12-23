// Core 2.5.0 (2.4.0 tour, "Opening up game view and closing makes steam linger next to suspended for a second"). Going back
// from a game page to Home, Aster's hand-off (src/heroHandoff.ts `back()`) glides the page's line over the logo onto Home's,
// lining up the first tag of each. Home hides the store's name by default (Settings › Home info), so the page's first tag,
// "Steam", was lined up with Home's first, "Suspended", and glided across with it. This picks the pair to line up: the
// first tag both lines show. Tags only the page shows (the store's name among them) fade out at the start. Leaf file.

export type HandoffPair = { home: number; page: number; storeOff: boolean } | null;

/** `home` and `page` are the tags' texts in order (the page's first one is the store's name). */
export function handoffPair(home: readonly (string | null)[], page: readonly (string | null)[]): HandoffPair {
  if (!home.length || !page.length) return null;
  const homeSet = new Set(home);
  const storeOff = !homeSet.has(page[0]);
  const at = page.findIndex((text) => homeSet.has(text));
  if (at < 0) return null;
  return { home: home.indexOf(page[at]), page: at, storeOff };
}
