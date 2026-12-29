// Core 3.5.0 (tour 32; drawing 55 T34Activities, "Games on TV are a notice now, and A plays the channel. The card from drawing
// 15 goes."): the pure part of a game notice. No imports with values, so hideRules.test.mjs loads it.
// The notice carries what A needs in its event id, so it still works after Core restarts: "livegame:<team>+<team>|<start>", or
// "livegame:night|<start>" for the nightly NBA notice (hidden while NBA_SCORES is off).

export const LIVE_GAME_BRAND = "liveGame";
const PREFIX = "livegame:";
/** A game notice stays in Activities until A answers it, or until the game is surely over. */
export const GAME_KEEP_S = 4 * 3600;

export type GameNotice = { teams: string[]; start: number; night: boolean };

/** The event id for a game ("nba:pistons", "nba:timberwolves"; Unix seconds). Team ids are sorted, so one game is one id. */
export function gameEvent(teams: readonly string[], start: number): string {
  return `${PREFIX}${[...teams].sort().join("+")}|${Math.round(start)}`;
}
export const nightEvent = (start: number) => `${PREFIX}night|${Math.round(start)}`;

/** What a notice's event id says, or null when it isn't a game notice. */
export function readGameEvent(event: string | undefined | null): GameNotice | null {
  if (!event?.startsWith(PREFIX)) return null;
  const [who, when] = event.slice(PREFIX.length).split("|");
  const start = Number(when);
  if (!who || !Number.isFinite(start) || start <= 0) return null;
  if (who === "night") return { teams: [], start, night: true };
  const teams = who.split("+").filter((id) => /^[^\s:+|]+:[^\s+|]+$/.test(id));
  return teams.length ? { teams, start, night: false } : null;
}

/** Whether a game notice has outlived its game. */
export const gameOver = (notice: GameNotice, nowS: number) => nowS > notice.start + GAME_KEEP_S;

/** The notice's second line: "Starts at 8:00 PM, Arena One HD", "On now, Arena One HD" (the channel when Core knows it). */
export function gameLine(start: number, nowS: number, time: string, channel?: string | null): { key: string; vars: Record<string, string> } {
  const on = start <= nowS;
  if (channel) return on ? { key: "On now, {channel}", vars: { channel } } : { key: "Starts at {time}, {channel}", vars: { time, channel } };
  return on ? { key: "On now", vars: {} } : { key: "Starts at {time}", vars: { time } };
}
