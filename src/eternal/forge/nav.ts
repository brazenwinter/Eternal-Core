// Forge's controller moves, kept apart from the page so they can be tested on their own (nav.test.mjs).
// Plain TypeScript with nothing but erasable types, so `node --experimental-strip-types` can load it.

export type Move = "up" | "down" | "left" | "right";

/** The next row of a plain list, or "edge" at either end. */
export function listMove(at: number, count: number, action: "up" | "down"): number | "edge" {
  if (count <= 0) return "edge";
  if (action === "up") return at > 0 ? at - 1 : "edge";
  return at < count - 1 ? at + 1 : "edge";
}

/** The next card of a grid `cols` wide, read left to right. Down from a row above a short last row lands on the
 *  last card, as Aster's grids do; left and right stop at the row's ends. */
export function gridMove(at: number, count: number, cols: number, action: Move): number | "edge" {
  if (count <= 0) return "edge";
  const row = Math.floor(at / cols);
  const lastRow = Math.floor((count - 1) / cols);
  if (action === "up") return row > 0 ? at - cols : "edge";
  if (action === "down") {
    if (row >= lastRow) return "edge";
    return Math.min(at + cols, count - 1);
  }
  const next = at + (action === "left" ? -1 : 1);
  if (next < 0 || next >= count || Math.floor(next / cols) !== row) return "edge";
  return next;
}

/** True once the focus reaches the grid's last row, when the next page of results should be asked for. */
export function nearEnd(at: number, count: number, cols: number): boolean {
  if (count <= 0) return false;
  return Math.floor(at / cols) >= Math.floor((count - 1) / cols);
}

/** The tab to show: the one asked for when this game has it, otherwise Installed. */
export function shownTab<T extends string>(wanted: T, tabs: readonly T[], fallback: T): T {
  return tabs.includes(wanted) ? wanted : fallback;
}

/** A further page of Browse results added under the first, without repeats. Returns the list and how many were new. */
export function appendListings<T extends { source: string; id: string }>(before: readonly T[], page: readonly T[]): { items: T[]; added: number } {
  const seen = new Set(before.map((entry) => `${entry.source}:${entry.id}`));
  const items = [...before];
  let added = 0;
  for (const entry of page) {
    const key = `${entry.source}:${entry.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(entry);
    added++;
  }
  return { items, added };
}

/** Swaps the picked row with its neighbour (Load order). Null at either end. */
export function swapped<T>(list: readonly T[], picked: number, direction: -1 | 1): T[] | null {
  const target = picked + direction;
  if (picked < 0 || picked >= list.length || target < 0 || target >= list.length) return null;
  const next = [...list];
  [next[picked], next[target]] = [next[target], next[picked]];
  return next;
}

/** Core 2.5.0 (2.4.0 tour: "From your phone shouldn't be first time on every tab", board T24Forge): where Browse's
 *  places are. The Nexus Mods key card first, only on Nexus Mods and only while there's no key; then the mods; then
 *  "From your phone" as the last tile (it's also in X and Start). `listing(at)` is the mod at a place, or -1. */
export function browseSlots(listings: number, keyCard: boolean): { count: number; key: number; phone: number; listing: (at: number) => number } {
  const first = keyCard ? 1 : 0;
  const phone = first + Math.max(0, listings);
  return {
    count: phone + 1,
    key: keyCard ? 0 : -1,
    phone,
    listing: (at) => at >= first && at < phone ? at - first : -1,
  };
}

/** Core 2.5.0 (2.4.0 tour: "If no mods installed it should start on browse page"): the tab Forge opens on. A tab the
 *  caller asked for (Find mods) wins; otherwise a game with no mods opens on Browse; otherwise null (as it was). */
export function openingTab<T extends string>(asked: T | null, mods: number, browse: T): T | null {
  if (asked) return asked;
  return mods === 0 ? browse : null;
}
