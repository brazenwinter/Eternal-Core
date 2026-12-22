// Core 2.2.0 (Vonn's 2.1.0 tour: "surprise me is repeated"): how Surprise me draws, as pure rules (surprise.ts keeps the
// memory and the pool). No imports, so node's test runner loads it as it stands.

type SurpriseGame = { id: string; lastPlayed?: number | null };
const DAY = 86_400;
/** The last five picks sit out, or all but one game when there are fewer installed, so Roll again always changes game
 *  while there are two to choose from. */
export const SIT_OUT = 5;

/** The games a roll draws from now: the pool less the last picks (five, or all but one with fewer games) and `not`
 *  (the game showing). Empty only when the pool has nothing else to give. Pure: `history` oldest first. */
export function surpriseCandidates<T extends SurpriseGame>(pool: T[], history: readonly string[], not?: string): T[] {
  const sitOut = Math.min(SIT_OUT, Math.max(0, pool.length - 1));
  const out = new Set(sitOut ? history.slice(-sitOut) : []);
  if (history.length) out.add(history[history.length - 1]); // never the same game twice in a row
  if (not) out.add(not);
  return pool.filter((game) => !out.has(game.id));
}

/** How much a game is favoured: one point a day since it was last played (a year at most), a game never played above
 *  them all. Pure. */
export function surpriseWeight(game: SurpriseGame, at: number): number {
  if (!game.lastPlayed) return 400;
  return Math.min(365, Math.max(1, (at - game.lastPlayed) / DAY));
}

/** A weighted draw; `random` in [0, 1). Pure. */
export function weightedDraw<T>(items: T[], weight: (item: T) => number, random = Math.random): T | null {
  if (!items.length) return null;
  const weights = items.map((item) => Math.max(0, weight(item)));
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return items[Math.floor(random() * items.length)];
  let at = random() * total;
  for (let i = 0; i < items.length; i++) { at -= weights[i]; if (at < 0) return items[i]; }
  return items[items.length - 1];
}

