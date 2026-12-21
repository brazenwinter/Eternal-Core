// Core 2.1.0, Quick Resume: which games are suspended, as a leaf with no imports, so src/store.ts can read it without
// a circular import (resume/api.ts keeps it up to date from Rust's events). A suspended game stays in Aster's running
// list (its processes are alive) but is parked, not played: `gamesRunning` leaves it out.

let parked = new Set<string>();
let titles: string[] = [];
let warnedAt = 0;

export function isParked(id: string): boolean {
  return parked.has(id);
}

/** Sets the suspended games; true when the set of ids changed. */
export function setParked(games: readonly { id: string; title: string }[]): boolean {
  const next = new Set(games.map((game) => game.id));
  titles = games.map((game) => game.title);
  const changed = next.size !== parked.size || [...next].some((id) => !parked.has(id));
  parked = next;
  return changed;
}

/** Before Core's own update (store.ts `installUpdate`): with games suspended, the first press says so and a second
 *  press within 20 seconds goes ahead. Null when nothing is suspended or the player already heard it. */
export function updateHold(): string | null {
  if (!titles.length) return null;
  const now = Date.now();
  if (now - warnedAt < 20_000) { warnedAt = 0; return null; }
  warnedAt = now;
  const who = titles.length === 1 ? `${titles[0]} is suspended` : `${titles.length} games are suspended`;
  return `${who}. Updating restarts Core, and a game that doesn't make it through is lost unsaved. Save first, then update again.`;
}
