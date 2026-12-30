// Core 4.0.0 (his 3.5.0 tour 28): which covers the Library decodes ahead of a tab change. Pure (no imports).

/** Core 4.0.0 (his 3.5.0 tour 28: the Library's tabs switched at 49 frames a second against Emulation's 90): the tabs either
 *  side of the one on screen, nearest first, and the first `count` games of each, the covers L1 or R1 would show at once.
 *  Library.tsx decodes them ahead (artLoader's preload, at the lowest priority, after anything on screen), so a tab change
 *  lays out covers that are ready instead of waiting on each. Pure, so libraryTabs40.test.mjs runs it. */
export function neighbourTabGames<G>(tabs: readonly { games: readonly G[] }[], at: number, count: number): G[] {
  if (count <= 0 || tabs.length < 2) return [];
  const out: G[] = [];
  const seen = new Set<G>();
  for (const index of [at + 1, at - 1]) {
    const tab = tabs[(index + tabs.length) % tabs.length];
    if (!tab || tab === tabs[at]) continue;
    for (const game of tab.games.slice(0, count)) if (!seen.has(game)) { seen.add(game); out.push(game); }
  }
  return out;
}
