// Core 3.4.0 (boards M34Score, M34Wait, M34Tip): the pure rules of the score at the top and the game notices. No imports with
// values, so node tests load it.

export type Side = { abbr: string; name: string; score: number | null };
export type Game = { league: "nba" | "nfl" | string; id: string; start: number; state: "scheduled" | "live" | "half" | "final" | "off" | string;
  period: number; clock: string; home: Side; away: Side };
/** A game as it was at one moment, kept with when it came in (M34Wait: "Core keeps each change with the time it came in"). */
export type Snapshot = { at: number; game: Game };

/** Core 3.4.0 (Vonn, 27 Dec 3:38 PM ET, "Yes, both"): NBA scores are hidden in 3.4.0. NBA.com's terms restrict live display
 *  in products and Core is a public download, so nothing about NBA scores or an NBA key shows (Settings, the score at the
 *  top, Activities' "Tonight's games", the nightly NBA notice) and Core never asks BALLDONTLIE. The code stays: this one
 *  switch brings it all back. Game notices for his teams come from the TV guide and stay, NBA teams included. */
export const NBA_SCORES = false;

/** Whether scores of this league are shown and fetched (the NFL, through Highlightly, always; the NBA only with NBA_SCORES). */
export function scoresOn(league: string, nba: boolean = NBA_SCORES): boolean { return league !== "nba" || nba; }

/** A final score stays this long at the top (M34Score). */
export const FINAL_KEEP_MS = 15 * 60_000;
/** Two or more games take turns this often. */
export const TURN_MS = 8_000;

const fold = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();

/** Whether a side is one of these teams (their names and aliases, as Sports knows them). */
export function sideIs(side: Side, names: readonly string[]): boolean {
  const own = ` ${fold(side.name)} `;
  return names.some((name) => { const key = fold(name); return !!key && own.includes(` ${key} `); });
}

/** The changes worth keeping: a new snapshot only when the score, the state, the period or the clock moved. */
export function remember(history: readonly Snapshot[], game: Game, at: number, keep = 40): Snapshot[] {
  const last = history[history.length - 1]?.game;
  const same = last && last.state === game.state && last.period === game.period && last.clock === game.clock
    && last.home.score === game.home.score && last.away.score === game.away.score;
  if (same) return history as Snapshot[];
  return [...history, { at, game }].slice(-keep);
}

/** What the score shows now: the newest change that came in at least `delayMs` ago (held back, not hidden). None yet: null. */
export function shownAt(history: readonly Snapshot[], now: number, delayMs: number): Snapshot | null {
  let found: Snapshot | null = null;
  for (const snapshot of history) if (snapshot.at <= now - delayMs) found = snapshot;
  return found;
}

/** Whether a shown game belongs at the top: on now, at half, before the start (within the next 2 hours), or final for 15 min. */
export function onTop(snapshot: Snapshot, now: number): boolean {
  const game = snapshot.game;
  if (game.state === "live" || game.state === "half") return true;
  if (game.state === "final") return now - snapshot.at < FINAL_KEEP_MS;
  if (game.state === "scheduled") return game.start > 0 && game.start * 1000 - now < 2 * 3600_000 && game.start * 1000 > now - 3600_000;
  return false;
}

/** "Q3 4:12", "Half", "Final", "8:00 PM" (the time comes from the caller's clock). */
export function stateText(game: Game, clock: (seconds: number) => string): string {
  if (game.state === "final") return "Final";
  if (game.state === "half") return "Half";
  if (game.state === "scheduled") return game.start ? clock(game.start) : "";
  if (game.state === "off") return "";
  const period = game.league === "nba" && game.period > 4 ? `OT${game.period > 5 ? game.period - 4 : ""}` : `Q${game.period || 1}`;
  return [period, game.clock].filter(Boolean).join(" ");
}

/** Which of several games shows: the one that just scored first (its newest change came in last), then turns. */
export function turnOrder(shown: readonly Snapshot[]): Snapshot[] {
  return [...shown].sort((a, b) => b.at - a.at);
}

/** Minutes before a game, for its notice: due when `now` is inside the notice's minute and the game hasn't started. */
export function noticeDue(start: number, now: number, minutes: number): boolean {
  if (minutes <= 0 || !start) return false;
  const lead = start * 1000 - now;
  return lead > 0 && lead <= minutes * 60_000;
}

/** The first NBA game of the night among `starts` (Unix seconds) still ahead within 12 hours, for the one nightly notice. */
export function firstOfNight(starts: readonly number[], now: number): { start: number; count: number } | null {
  const ahead = starts.filter((start) => start * 1000 > now && start * 1000 - now < 12 * 3600_000).sort((a, b) => a - b);
  return ahead.length ? { start: ahead[0], count: ahead.length } : null;
}
