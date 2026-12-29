// Core 3.4.0 (code check 23, build-notes "Options rows that never showed"): the five-tile Options sheet's order, kept
// free of React so a test can prove that every row Core builds is in the list it returns. Before 3.4.0 only Game
// settings, DLC and Walkthrough came back from `first`; Saves, Quick Resume, RomM versions, lights, the second screen
// and the arcade choice were dropped.

export type OrderItem = { id: string; sub?: string };
export type OrderGroups<I> = { first: I[]; last: I[]; top: I[]; mods: I[]; end: I[] };

const LOOK = ["artwork", "theme", "curtain"];
const PLACED_FIRST = ["core-game-settings", "core-dlc", "core-walkthrough"];

/** Aster's `list` merged with Core's rows: top, Game settings, Customization, DLC, mods, Walkthrough, Core's other first
 * rows, Aster's favourites and the rest, then `last` and `end`. `look` makes the one Customization row that stands for
 * Aster's three look rows; `subFor` gives an Aster row its second line. */
export function orderOptionSheet<I extends OrderItem>(core: OrderGroups<I>, list: I[], look: () => I, subFor: (id: string) => string | undefined): I[] {
  const by = new Map(list.map((item) => [item.id, item]));
  const pick = (id: string): I[] => {
    const item = by.get(id);
    if (!item) return [];
    by.delete(id);
    return [{ ...item, sub: item.sub ?? subFor(id) }];
  };
  const lookIds = LOOK.filter((id) => by.has(id));
  lookIds.forEach((id) => by.delete(id));
  const lookRow = lookIds.length ? [look()] : [];
  for (const item of [...core.first, ...core.last, ...core.top, ...core.mods, ...core.end]) by.delete(item.id);
  const firstOf = (id: string) => core.first.filter((item) => item.id === id);
  const otherFirst = core.first.filter((item) => !PLACED_FIRST.includes(item.id));
  const rest = [...pick("favorite"), ...pick("home-pin"), ...pick("emulator"), ...pick("enhancements"), ...pick("properties")];
  return [...core.top, ...firstOf("core-game-settings"), ...lookRow, ...firstOf("core-dlc"), ...core.mods, ...firstOf("core-walkthrough"),
    ...otherFirst, ...rest, ...by.values(), ...core.last, ...core.end];
}
