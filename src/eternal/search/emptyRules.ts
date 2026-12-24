// Core 3.2.0 (3.1.0 tour S1, board Tour31Search, "most of the screen is just black"): what Core Search shows before the
// first letter, so it never opens on a black void: Jump back in (real covers), the library's parts as chips, and suggested
// searches that really find something. Pure, no imports with values, so node tests load it as it is (emptyRules.test.mjs).

/** The few fields of a game this needs (types.ts Game). */
export type EmptyGame = {
  id: string; name: string; kind?: string; hidden?: boolean; installed?: boolean; lastPlayed?: number | null;
  emulationPlatform?: string | null; source?: string;
};

export type LibraryChip = { id: string; view: string; label: string; count: number };

/** The library's parts with their counts, only those with something in them: all games, installed, emulated, apps. */
export function libraryChips(games: readonly EmptyGame[], isTool: (game: EmptyGame) => boolean,
  words: { library: string; installed: string; emulation: string; apps: string }): LibraryChip[] {
  const shown = games.filter((game) => !game.hidden && !isTool(game));
  const all = shown.filter((game) => game.kind !== "app");
  const chips: LibraryChip[] = [
    { id: "library", view: "library", label: words.library, count: all.length },
    { id: "installed", view: "library", label: words.installed, count: all.filter((game) => game.installed).length },
    { id: "emulation", view: "emulation", label: words.emulation, count: all.filter((game) => !!game.emulationPlatform).length },
    { id: "apps", view: "apps", label: words.apps, count: shown.filter((game) => game.kind === "app").length },
  ];
  return chips.filter((chip) => chip.count > 0);
}

/** Consoles he has games for, most games first: their short names make searches that find something. */
export function topPlatforms(games: readonly EmptyGame[], max: number): string[] {
  const counts = new Map<string, number>();
  for (const game of games) {
    const platform = game.emulationPlatform?.trim();
    if (!platform || game.hidden) continue;
    counts.set(platform, (counts.get(platform) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([platform]) => platform);
}

/** Suggested searches: the length questions Jarvis answers, then his consoles (each kept only if it finds a game), at most
 *  five. `finds` says whether a search would find anything. */
export function suggestedSearches(games: readonly EmptyGame[], finds: (query: string) => boolean, lengthWords: readonly string[]): string[] {
  const out = [...lengthWords];
  for (const platform of topPlatforms(games, 6)) {
    const query = platform.toUpperCase();
    if (out.length >= 5) break;
    if (!out.some((entry) => entry.toLowerCase() === query.toLowerCase()) && finds(query)) out.push(query);
  }
  return out.slice(0, 5);
}

/** "2 h ago", "yesterday", "3 days ago", or a date: how long since a game was played, for the line under the covers. */
export function playedAgo(at: number, now: number, words: { minutes: string; hours: string; yesterday: string; days: string }): string {
  const minutes = Math.max(1, Math.round((now - at) / 60_000));
  if (minutes < 60) return words.minutes.replace("{n}", String(minutes));
  const hours = Math.round(minutes / 60);
  if (hours < 24) return words.hours.replace("{n}", String(hours));
  const days = Math.floor(hours / 24);
  if (days === 1) return words.yesterday;
  return words.days.replace("{n}", String(days));
}
