// Core 2.2.0 (UI Tier 1): Home's "Continue" shelf. Aster's `shelf()` (src/homeGames.ts) ranks by the later of
// last-played and install-date, so a game installed today but never played outranks one played yesterday.
// This reorders only the *installed, played* games in front of the never-played ones, strictly by last
// played (most recent first, stable ties). Everything that leads the rail already — running games,
// downloads and tiles still installing — keeps its slot and its given order, and pinned games stay in the
// visible block with the played ones ranked above the unplayed.
//
// Pure, so `node --experimental-strip-types --test` checks it (continueOrder.test.mjs). It is applied in
// src/eternal/home/rail.ts, the hook src/views/Home.tsx already calls — no edit to Home.tsx.
import type { Game } from "../../types";

/** A rail download tile (RomM or My sources): never played, always leads the rail. */
const DOWNLOAD_PREFIX = "core-dl:";

/** Leading slots in `shelf()`'s output: downloads, then still-installing tiles, then running games. */
function leads(game: Game): boolean {
  return game.id.startsWith(DOWNLOAD_PREFIX) || !game.installed;
}

const when = (game: Game): number => (typeof game.lastPlayed === "number" && Number.isFinite(game.lastPlayed) && game.lastPlayed > 0 ? game.lastPlayed : 0);

/** Stable sort by last played, newest first; ties keep the order they were given in (Aster's shelf order). */
export function byLastPlayed(games: Game[]): Game[] {
  return games
    .map((game, index) => ({ game, index, played: when(game) }))
    .sort((a, b) => b.played - a.played || a.index - b.index)
    .map((entry) => entry.game);
}

/**
 * The rail with installed, played games first (most recently played at the head), then the rest of the
 * visible block in its given order, and the leading slots (downloads, installing tiles, running games)
 * untouched at the front.
 */
export function continueOrder(list: Game[]): Game[] {
  return continueOrderWithRunning(list, new Set());
}

/** As `continueOrder`, with the ids of games playing right now: their `lastPlayed` is stale until they
 *  exit, so `shelf()` already places them for their live session and they must keep that place. */
export function continueOrderWithRunning(list: Game[], runningIds: ReadonlySet<string>): Game[] {
  if (list.length < 2) return list;
  const lead: Game[] = [];
  const played: Game[] = [];
  const rest: Game[] = [];
  for (const game of list) {
    if (leads(game) || runningIds.has(game.id)) lead.push(game);
    else if (when(game) > 0) played.push(game);
    else rest.push(game);
  }
  return [...lead, ...byLastPlayed(played), ...rest];
}
