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

// ——— Core 4.0.0 (his 3.5.0 tour, item 25: at 2:50 PM on a Tuesday Core announced four of his teams' games at once) ———
// The guide most likely listed replays: a channel airing yesterday's game names the same two teams as a live one. classify.ts
// already drops a title or sub-title that says so ("Replay", "(R)"); these look further: the guide's own "previously shown"
// mark (livetv/parse.rs keeps it as the tag "previously-shown"), a description that says it aired before, and, when one of his
// score services lists that day's games, a guide game that service doesn't know at that time. Games starting at the same time
// then share one notice.

export type GuideLine = { title: string; subtitle?: string; desc?: string; category?: string; tags?: string[] };

/** The tag livetv/parse.rs gives a programme whose guide entry carries <previously-shown/>. */
export const PREVIOUSLY_SHOWN = "previously-shown";

const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec";
const AIRED_BEFORE = new RegExp(`\\b(replay|replays|re-?air(ed|ing)?|rebroadcast|encore presentation|rerun|originally (aired|played|broadcast)|recorded on|taped|from (the )?(19|20)\\d\\d season|(played|from) (on )?(${MONTHS})\\.? \\d{1,2}(st|nd|rd|th)?)\\b`, "i");

/** Whether a guide line is a game shown again, not a game being played now. A line marked live never is. */
export function shownAgain(line: GuideLine): boolean {
  const tags = (line.tags ?? []).map((tag) => tag.toLowerCase());
  if (tags.includes("live")) return false;
  if (tags.includes(PREVIOUSLY_SHOWN)) return true;
  return [line.desc, line.subtitle].some((text) => !!text && AIRED_BEFORE.test(text));
}

/** A game a score service lists: its teams (ids) and start (Unix seconds). */
export type KnownGame = { teams: readonly string[]; start: number };

/** Whether a score service that lists the day's games of this league knows a game of these teams near this start (3 h either
 *  side, for guides that are an hour or two off). With no list for the league, nothing can be said: true. */
export function serviceKnows(teams: readonly string[], start: number, known: readonly KnownGame[] | null): boolean {
  if (!known || !known.length) return true;
  return known.some((game) => Math.abs(game.start - start) <= 3 * 3600 && teams.some((team) => game.teams.includes(team)));
}

/** Games due together: the ones starting within 10 minutes of each other share one notice, earliest first. */
export function sameTime<T extends { start: number }>(games: readonly T[], windowS = 600): T[][] {
  const sorted = [...games].sort((a, b) => a.start - b.start);
  const groups: T[][] = [];
  for (const game of sorted) {
    const last = groups[groups.length - 1];
    if (last && game.start - last[0].start <= windowS) last.push(game);
    else groups.push([game]);
  }
  return groups;
}

/** The one notice's title for games at the same time: "A at B", "A at B and C vs D", "A at B and 2 more". */
export function groupTitle(titles: readonly string[]): { key: string; vars: Record<string, string> } {
  if (titles.length <= 1) return { key: "{title}", vars: { title: titles[0] ?? "" } };
  if (titles.length === 2) return { key: "{first} and {second}", vars: { first: titles[0], second: titles[1] } };
  return { key: "{first} and {n} more", vars: { first: titles[0], n: String(titles.length - 1) } };
}
