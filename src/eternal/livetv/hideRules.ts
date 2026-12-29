// Core 3.5.0 (tour 26, "No way I can tell do disable sports/channels"; drawing 60 T34LiveOptions): the pure rules of what he
// hides in Live TV. No imports with values, so hideRules.test.mjs loads it.
// - A channel: hidden by its key (the playlist's tvg-id or name, never its address), kept with its name so Settings can list
//   it and bring it back. His list itself isn't changed.
// - A sport ("sport:basketball") or a league ("league:nba"): it leaves Sports and its notices. His own teams' games stay
//   (his teams in Settings and the teams he pinned), unless he hides all of Sports.
// - All of Sports: Live TV opens on the guide, and no scores or game notices.

/** What these rules read of a game found in the guide (classify.ts's SportsInfo). */
export type HideInfo = { league?: { id: string; sport: string } | null; sport?: { id: string } | null; teams: readonly { id: string }[] };

export const sportKey = (id: string) => `sport:${id}`;
export const leagueKey = (id: string) => `league:${id}`;

/** The sport a game is: its own, else its league's. */
export function sportOf(info: HideInfo): string | undefined {
  return info.sport?.id ?? info.league?.sport;
}

/** Whether a game leaves Sports: its sport or league is hidden and none of his own teams plays in it. */
export function gameHidden(info: HideInfo, off: readonly string[], mine: readonly string[]): boolean {
  if (!off.length) return false;
  if (info.teams.some((team) => mine.includes(team.id))) return false;
  const sport = sportOf(info);
  return (!!sport && off.includes(sportKey(sport))) || (!!info.league && off.includes(leagueKey(info.league.id)));
}

/** Turns one sport or league on or off in the list he keeps (a new list; order kept, no repeats). */
export function setOff(off: readonly string[], key: string, hidden: boolean): string[] {
  const rest = off.filter((entry) => entry !== key);
  return hidden ? [...rest, key] : rest;
}

/** A league is on when neither it nor its sport is hidden. */
export function leagueOn(league: { id: string; sport: string }, off: readonly string[]): boolean {
  return !off.includes(leagueKey(league.id)) && !off.includes(sportKey(league.sport));
}

/** Settings › Stremio › Live TV › Leagues: the value at the right ("All on", "4 on", "None on") and the line under it (the first
 *  few that are on). */
export function leaguesSummary(leagues: readonly { id: string; name: string; sport: string }[], off: readonly string[], shown = 4): { value: string; line: string; on: number } {
  const on = leagues.filter((league) => leagueOn(league, off));
  const value = on.length === leagues.length ? "All on" : on.length ? `${on.length} on` : "None on";
  const names = on.slice(0, shown).map((league) => league.name);
  const line = !on.length ? "Every league is hidden" : on.length === leagues.length ? "Every league and sport"
    : names.join(", ") + (on.length > shown ? "…" : "");
  return { value, line, on: on.length };
}

// ——— Channels ———

/** The channels he hid, by key, with the name each had then. */
export type Hidden = Readonly<Record<string, string>>;

export function hideChannel(hidden: Hidden, key: string, name: string): Record<string, string> {
  return { ...hidden, [key]: name.slice(0, 80) };
}

export function showChannel(hidden: Hidden, key: string): Record<string, string> {
  const next = { ...hidden };
  delete next[key];
  return next;
}

/** The channels he keeps: the list without the ones he hid. */
export function withoutHidden<T extends { key: string }>(channels: readonly T[], hidden: Hidden): T[] {
  const keys = Object.keys(hidden);
  if (!keys.length) return channels as T[];
  const set = new Set(keys);
  return channels.filter((channel) => !set.has(channel.key));
}

/** A channel group's key as Core's backend names it ("<provider>|<group in lower case>", livetv.rs group_key). */
export function groupKey(channel: { provider?: number; group?: string | null }): string {
  return `${channel.provider ?? 1}|${(channel.group ?? "").trim().toLowerCase()}`;
}

/** How long a "hidden" notice lets X bring it back. */
export const UNDO_MS = 6000;
