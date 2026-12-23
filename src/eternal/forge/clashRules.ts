// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Forge): the clash view's rules (ForgePage.tsx), kept apart for node's
// runner (clashRules.test.mjs). A mod's clashes are grouped by the other mod in each, so moving down the list walks one
// pair at a time; the pair under the focus is shown side by side. Leaf file: no imports.

export type ClashLike = { rel: string; mods: string[]; winner: string };

/** The other mod in a clash, seen from `mine` (the winner when `mine` isn't in it). */
export const otherOf = (clash: ClashLike, mine: string) => clash.mods.find((id) => id !== mine) ?? clash.winner;

/** The clashes grouped by the other mod (in the order each other mod first appears), files in name order within a pair. */
export function sortClashes<T extends ClashLike>(clashes: readonly T[], mine: string): T[] {
  const order: string[] = [];
  for (const clash of clashes) { const other = otherOf(clash, mine); if (!order.includes(other)) order.push(other); }
  return [...clashes].sort((a, b) => order.indexOf(otherOf(a, mine)) - order.indexOf(otherOf(b, mine)) || a.rel.localeCompare(b.rel));
}

/** The pair under the focus: the other mod and every file the two share, with who wins each. */
export function clashPair<T extends ClashLike>(clashes: readonly T[], at: number | null, mine: string): { other: string; files: T[]; mineWins: number; otherWins: number } | null {
  if (at === null || !clashes[at]) return null;
  const other = otherOf(clashes[at], mine);
  const files = clashes.filter((clash) => otherOf(clash, mine) === other);
  const mineWins = files.filter((clash) => clash.winner === mine).length;
  return { other, files, mineWins, otherWins: files.length - mineWins };
}
