// Core 3.5.0 (3.4.0 tour note 6, drawing 54 T34Search): every Search tab opens on its own things before a letter is typed,
// and a panel beside the results says more about the one you're on. Pure, no imports with values, so node tests load it as
// it is (tabRules.test.mjs).

/** The few fields of a game this needs (types.ts Game). */
export type TabGame = {
  id: string; name: string; kind?: string | null; hidden?: boolean; installed?: boolean; lastPlayed?: number | null;
  playtimeMinutes?: number; installedAt?: number | null; sizeBytes?: number | null;
  achievements?: { unlocked: number; total: number } | null;
};

/** Seconds or milliseconds since 1970, as either: the stores give both. */
export const asMs = (at: number) => at * (at < 1e12 ? 1000 : 1);

/** Games installed and never played, newest install first: the Games tab's "Not started yet". */
export function notStarted<T extends TabGame>(games: readonly T[], isGame: (game: T) => boolean, isTool: (game: T) => boolean, max = 12): T[] {
  return games.filter((game) => !game.hidden && game.installed && isGame(game) && !isTool(game) && !game.lastPlayed && !(game.playtimeMinutes ?? 0))
    .sort((a, b) => (b.installedAt ?? 0) - (a.installedAt ?? 0) || a.name.localeCompare(b.name)).slice(0, max);
}

/** Apps, last used first, then by name: the Apps tab before typing. */
export function lastUsedApps<T extends TabGame>(apps: readonly T[], max = 24): T[] {
  return apps.filter((app) => !app.hidden).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || a.name.localeCompare(b.name)).slice(0, max);
}

/** The next tab in a direction, or null at either end (L2 and R2, also while the keyboard is up). */
export function stepTab<T extends string>(tabs: readonly T[], current: T, by: -1 | 1): T | null {
  const at = tabs.indexOf(current) + by;
  return at >= 0 && at < tabs.length ? tabs[at] : null;
}

/** What a tab says when nothing in it matches. */
export function nothingLine(group: string, query: string): { text: string; query: string } {
  const text: Record<string, string> = {
    all: "Nothing matches «{query}».", games: "No games match «{query}».", apps: "No apps match «{query}».",
    store: "The stores have nothing called «{query}».", music: "No music matches «{query}».", watch: "No films or shows match «{query}».",
    youtube: "YouTube has nothing for «{query}».",
    settings: "No settings match «{query}».", sources: "Nothing on your sources matches «{query}».",
    jarvis: "Jarvis has nothing to say about «{query}» yet.",
  };
  return { text: text[group] ?? text.all, query: query.trim() };
}

/** "62 GB", "850 MB": a size on disk in the few characters the panel has. */
export function sizeText(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  const gb = bytes / 1024 ** 3;
  if (gb >= 10) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${gb.toFixed(1).replace(/\.0$/, "")} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** "Yesterday", "Tuesday", "Last week", "3 weeks ago": when a game was last played, under its cover. */
export function playedWhen(at: number, now: number, words: { today: string; yesterday: string; lastWeek: string; weeks: string; days: readonly string[] }): string {
  const then = new Date(asMs(at)), today = new Date(now);
  const startOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOf(today) - startOf(then)) / 86_400_000);
  if (days <= 0) return words.today;
  if (days === 1) return words.yesterday;
  if (days < 7) return words.days[then.getDay()] ?? words.lastWeek;
  if (days < 14) return words.lastWeek;
  return words.weeks.replace("{n}", String(Math.floor(days / 7)));
}

export type PanelRow = { label: string; value: string; good?: boolean };

/** The panel's rows for a game: played, achievements, time left to finish. Rows with nothing known are left out. */
export function gameRows(game: TabGame, mainHours: number, now: number, words: {
  played: string; achievements: string; toFinish: string; hours: string; minutes: string; last: string; of: string; left: string; done: string;
  today: string; yesterday: string; lastWeek: string; weeks: string; days: readonly string[];
}): PanelRow[] {
  const rows: PanelRow[] = [];
  const minutes = game.playtimeMinutes ?? 0;
  if (minutes > 0 || game.lastPlayed) {
    const time = minutes >= 60 ? words.hours.replace("{n}", String(Math.round(minutes / 60))) : minutes > 0 ? words.minutes.replace("{n}", String(minutes)) : "";
    const when = game.lastPlayed ? words.last.replace("{when}", playedWhen(game.lastPlayed, now, words).toLowerCase()) : "";
    rows.push({ label: words.played, value: [time, when].filter(Boolean).join(", ") });
  }
  if (game.achievements?.total) rows.push({ label: words.achievements,
    value: words.of.replace("{n}", String(game.achievements.unlocked)).replace("{total}", String(game.achievements.total)),
    good: game.achievements.unlocked >= game.achievements.total });
  if (mainHours > 0) {
    const left = Math.round(mainHours - minutes / 60);
    rows.push(left >= 1 ? { label: words.toFinish, value: words.left.replace("{n}", String(left)) } : { label: words.toFinish, value: words.done, good: true });
  }
  return rows;
}

/** The questions the Jarvis tab offers before typing: each one Jarvis really answers (search/jarvis.ts). The last game played
 *  joins them by name ("You've put 41 hours into ..."). */
export function jarvisTries(lastGame: string | null | undefined, lengths: readonly string[]): string[] {
  return [...lengths, ...(lastGame ? [lastGame] : [])].slice(0, 5);
}

/** The settings the Settings tab shows before typing, by label (search/sources.ts SETTINGS): the ones changed most often. */
export const SETTINGS_FIRST = ["Controllers", "Screen for Core and games", "Video", "Internet", "Accent colour", "Core updates", "Customization", "Start-up"] as const;
