// Live TV › Sports (Core 1.2.0): finding the sports in Vonn's guide. What counts as sports is in classify.ts (pure, node tests);
// the word lists are in sportsData.ts. Here: the Sports view's rows, event channels and loading.
//
// How a programme counts as sports, strongest sign first:
//  1. its guide categories ("Sports", "Sports event", "Basketball", "Soccer"…);
//  2. its channel: a group-title (or name) that reads as sports ("US | SPORTS", "NBA", "ESPN", "DAZN", "PPV"…);
//  3. its title or sub-title: a league ("NBA", "Premier League"), or two teams of one league ("Celtics at Knicks"),
//     or one team with another sign. A lone team name never counts by itself ("Magic", "Pirates").
// Each programme found gets a score that orders the Live now row: a matchup or league first, a sports category
// next, a programme found only by its channel last, and replays lower.
import { create } from "zustand";
import { isTauri } from "../../api";
import { core } from "../coreApi";
import type { LiveChannel, Programme } from "./liveTvData";
import { gameKey, rankCandidates, type Candidate, type RankContext } from "./bestMatch";
import { LEAGUES, SPORTS, type LeagueData } from "./sportsData";
import { classify, fold, GUIDE_WORDS, isSportsChannel, type SportsInfo } from "./classify";
// Core 3.5.0: the pure part moved to classify.ts (node tests); everything that imported it from here still does.
export { classify, fold, GUIDE_WORDS, gameTeams, isSportsChannel, leagueOf, matchup, notSportsCategory, teamOf, type SportsInfo, type Team } from "./classify";

// ——— The Sports view's rows ———

/** Core 3.4.0 (M34Live): one item for each game. `channel` is the best of `candidates` (every channel with this game, best
 *  first, bestMatch.ts); `key` names the game across its channels. */
export type SportsItem = { id: string; key: string; channel: LiveChannel; programme: Programme; info: SportsInfo; candidates: Candidate[] };
export type SportsRow = { id: string; title: string; kind: "teams" | "live" | "soon" | "league" | "results"; league?: LeagueData; items: SportsItem[] };
export type Pins = { teams: readonly string[]; leagues: readonly string[] };

/** "Starting soon" looks this far ahead; league rows and Your teams a day. */
export const SOON = 4 * 3600;
export const AHEAD = 24 * 3600;
const ROW_LIMIT = 40;

/** The heading a tile shows: the matchup, or the title without a leading "Live:". */
export const heading = (item: SportsItem) => item.info.matchup ?? item.programme.title.replace(/^\s*live\s*[:-]\s*/i, "");

// ——— Event channels (Core 2.0.0, 1.4.0 tour: "Sports opened the wrong stream") ———

const TIME = /\(?\s*@?\s*\b(\d{1,2})[:.](\d{2})\s*(am|pm|a|p)?\b\s*(et|est|edt|ct|cst|cdt|mt|mst|mdt|pt|pst|pdt|utc|gmt)?\b\s*\)?/i;
const DATE = /\(?\b(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\b\)?/;
const ZONES: Record<string, string> = { et: "America/New_York", est: "America/New_York", edt: "America/New_York",
  ct: "America/Chicago", cst: "America/Chicago", cdt: "America/Chicago", mt: "America/Denver", mst: "America/Denver", mdt: "America/Denver",
  pt: "America/Los_Angeles", pst: "America/Los_Angeles", pdt: "America/Los_Angeles", utc: "UTC", gmt: "UTC" };

/** The event in a channel's name ("ESPN+ 07: Celtics vs Knicks 7:30 PM ET" → "Celtics vs Knicks 7:30 PM ET"): the
 *  part after the last ':' or '|' when it has two sides (as livetv.rs's event_name). */
export function eventName(name: string): string | undefined {
  // A ':' between digits is a time ("7:30"), not the end of a prefix.
  const part = name.split(/(?<!\d):|:(?!\d)|\|/).pop()?.trim() ?? "";
  return /\S\s+(vs\.?|v\.?|@|at|versus)\s+\S/i.test(part) && part.length <= 120 ? part : undefined;
}

/** A zone's offset from UTC at `ms`, in milliseconds. */
function zoneOffset(ms: number, zone: string): number {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric",
      day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(ms).map((part) => [part.type, part.value]));
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second) - Math.floor(ms / 1000) * 1000;
  } catch { return -new Date(ms).getTimezoneOffset() * 60_000; }
}

/** When an event channel's game starts (Unix seconds), from a time (and a month/day) in its name; none without a time. */
export function eventStart(text: string, now: number): number | undefined {
  const time = TIME.exec(text);
  if (!time) return undefined;
  let hour = Number(time[1]);
  const minute = Number(time[2]);
  const half = time[3]?.toLowerCase();
  if (hour > 23 || minute > 59) return undefined;
  if (half?.startsWith("p") && hour < 12) hour += 12;
  if (half?.startsWith("a") && hour === 12) hour = 0;
  const zone = time[4] ? ZONES[time[4].toLowerCase()] : undefined;
  const date = DATE.exec(text.replace(time[0], " "));
  const at = (day: Date) => {
    const guess = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute);
    const offset = zone ? zoneOffset(guess, zone) : -new Date(guess).getTimezoneOffset() * 60_000;
    return Math.round((guess - offset) / 1000);
  };
  if (date) {
    const month = Number(date[1]), day = Number(date[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const today = new Date(now * 1000);
      const candidates = [-1, 0, 1].map((shift) => at(new Date(today.getFullYear() + shift, month - 1, day)));
      return candidates.sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
    }
  }
  // No date: the nearest of yesterday, today and tomorrow at that time.
  const base = new Date(now * 1000);
  return [-1, 0, 1].map((shift) => at(new Date(base.getFullYear(), base.getMonth(), base.getDate() + shift)))
    .sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}

/** Channels that share one tvg-id with others but each name their own game: the shared guide entry is the service's,
 *  so their game comes from the name. Two copies of one channel (HD, SD) aren't events. */
export function eventChannels(channels: readonly LiveChannel[]): Map<string, string> {
  const groups = new Map<string, LiveChannel[]>();
  for (const channel of channels) {
    const id = channel.tvgId?.trim().toLowerCase();
    if (!id) continue;
    const key = `${channel.provider ?? 1}|${id}`;
    groups.set(key, [...(groups.get(key) ?? []), channel]);
  }
  const out = new Map<string, string>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const named = members.map((channel) => [channel, eventName(channel.name)] as const).filter((entry): entry is readonly [LiveChannel, string] => !!entry[1]);
    if (new Set(named.map(([, event]) => fold(event))).size < 2) continue;
    for (const [channel, event] of named) out.set(channel.key, event);
  }
  return out;
}

/** The programme an event channel stands for: its game, from its name. With no time in the name it counts as on now. */
export function eventProgramme(event: string, now: number): Programme {
  const start = eventStart(event, now) ?? now - 1800;
  const title = event.replace(TIME, " ").replace(DATE, " ").replace(/\s+@\s*$/, "").replace(/\s{2,}/g, " ").trim();
  return { start, stop: start + 3 * 3600, title, subtitle: title, category: "Sports" };
}

/** Which channel a programme is on, for telling apart copies of one channel (same tvg-id, or the same name without
 *  HD/SD) from other channels showing a programme with the same title. */
export function channelIdentity(channel: LiveChannel): string {
  const id = channel.tvgId?.trim().toLowerCase();
  if (id) return `id:${id}`;
  return "name:" + fold(channel.name).replace(/\b(hd|sd|fhd|uhd|4k|hevc|h265|backup|alt|raw|\d{3,4}p)\b/g, " ").replace(/\s+/g, " ").trim();
}

/** Core 3.4.0 (plan: "a channel made for one game isn't found when your list gives it no link to the guide"): a channel with no
 *  tvg-id and nothing in the guide whose own name names a game is read as an event channel too. */
function eventOf(channel: LiveChannel, events: Map<string, string>, found: Record<string, Programme[]>): string | undefined {
  const shared = events.get(channel.key);
  if (shared) return shared;
  if (channel.tvgId?.trim() || found[channel.key]?.length) return undefined;
  return eventName(channel.name);
}

/** Sports programmes from the guide (`found`, by channel key), one item for each game (Core 3.4.0, M34Live): the same game
 *  on several channels is one tile, its channels ranked best first (bestMatch.ts), copies of one channel (HD, SD, backups,
 *  another list) one channel with spares. Something that isn't a matchup keeps one tile per channel. Event channels read their
 *  game from their name. `context`: what Core learned and his fixes, for the ranking (by game key). */
export function sportsItems(channels: readonly LiveChannel[], found: Record<string, Programme[]>, now: number,
  context?: (key: string) => RankContext): SportsItem[] {
  const games = new Map<string, { info: SportsInfo; programme: Programme; fromGuide: boolean; order: number; byIdentity: Map<string, Candidate> }>();
  const events = eventChannels(channels);
  let order = 0;
  for (const channel of channels) {
    const event = eventOf(channel, events, found);
    const list = event ? [eventProgramme(event, now)] : found[channel.key];
    if (!list?.length) continue;
    const sportsChannel = isSportsChannel(channel);
    for (const programme of list) {
      if (programme.stop <= now || programme.start > now + AHEAD) continue;
      const info = classify(programme, channel, event ? true : sportsChannel);
      if (!info) continue;
      const identity = event ? "event:" + channel.key : channelIdentity(channel);
      // An event with no time in its name has no real start: its game is keyed by today (code check N0430: its tile id stays).
      const keyStart = event && eventStart(event, now) === undefined ? Math.floor(now / 86400) * 86400 + 43200 : programme.start;
      const key = gameKey({ teams: info.teams.map((team) => team.id), matchup: info.matchup, start: keyStart,
        channelIdentity: identity, title: `${programme.title}|${programme.subtitle ?? ""}` }, fold);
      let game = games.get(key);
      if (!game) {
        game = { info, programme, fromGuide: !event, order: order++, byIdentity: new Map() };
        games.set(key, game);
      } else if (!event && !game.fromGuide) {
        // The guide's own times and words beat what an event channel's name says.
        game.programme = programme; game.info = info; game.fromGuide = true;
      }
      const same = game.byIdentity.get(identity);
      if (same) { if (!same.spares.some((spare) => spare.key === channel.key) && same.channel.key !== channel.key) same.spares.push(channel); continue; }
      game.byIdentity.set(identity, { channel, programme, found: event ? "name" : "guide", spares: [], score: 0 });
    }
  }
  const items: SportsItem[] = [];
  for (const [key, game] of [...games.entries()].sort((a, b) => a[1].order - b[1].order)) {
    const candidates = rankCandidates([...game.byIdentity.values()], context?.(key) ?? { learned: {} });
    const best = candidates[0];
    if (!best) continue;
    items.push({ id: key, key, channel: best.channel, programme: game.programme, info: game.info, candidates });
  }
  return items;
}

export const isLive = (item: SportsItem, now: number) => item.programme.start <= now && item.programme.stop > now;
const pinnedTeam = (item: SportsItem, pins: Pins) => item.info.teams.some((team) => pins.teams.includes(team.id));
const pinned = (item: SportsItem, pins: Pins) => pinnedTeam(item, pins) || !!item.info.league && pins.leagues.includes(item.info.league.id);

/** What a search for a team or league finds: the words of the tile, its league, sport, teams (all their names) and channel. */
export function matchesSearch(item: SportsItem, query: string) {
  const q = fold(query);
  if (!q) return true;
  const league = item.info.league;
  const words = [heading(item), item.programme.title, item.programme.subtitle, league?.name, ...(league?.aliases ?? []), item.info.sport?.name,
    ...item.info.teams.flatMap((team) => team.league.teams?.find(([shown]) => shown === team.name) ?? [team.name]), item.channel.name];
  return ` ${fold(words.filter(Boolean).join(" "))} `.includes(` ${q}`);
}

/** The rows, top to bottom: Your teams (pinned teams, live or in the next day), Live now, Starting soon, then one
 *  row per league or sport, pinned leagues first, then those with something live, then in sportsData's order.
 *  With a search, one row of what it finds. */
export function sportsRows(items: readonly SportsItem[], now: number, pins: Pins, query = ""): SportsRow[] {
  const byStart = (a: SportsItem, b: SportsItem) => a.programme.start - b.programme.start || b.info.score - a.info.score;
  const live = (item: SportsItem) => isLive(item, now);
  if (fold(query)) {
    const found = items.filter((item) => matchesSearch(item, query))
      .sort((a, b) => Number(live(b)) - Number(live(a)) || byStart(a, b));
    return [{ id: "results", title: "Results", kind: "results", items: found.slice(0, ROW_LIMIT) }];
  }
  const rows: SportsRow[] = [];
  const mine = items.filter((item) => pinnedTeam(item, pins)).sort(byStart);
  if (mine.length) rows.push({ id: "teams", title: "Your teams", kind: "teams", items: mine.slice(0, ROW_LIMIT) });
  const order = new Map(items.map((item, index) => [item, index]));
  const now_ = items.filter(live).sort((a, b) => Number(pinned(b, pins)) - Number(pinned(a, pins)) || b.info.score - a.info.score
    || order.get(a)! - order.get(b)!);
  if (now_.length) rows.push({ id: "live", title: "Live now", kind: "live", items: now_.slice(0, ROW_LIMIT) });
  // Starting soon leaves out what was found only by its channel (talk shows between games on a sports channel).
  const soon = items.filter((item) => item.programme.start > now && item.programme.start <= now + SOON && item.info.score >= 1.5)
    .sort((a, b) => Number(pinned(b, pins)) - Number(pinned(a, pins)) || byStart(a, b));
  if (soon.length) rows.push({ id: "soon", title: "Starting soon", kind: "soon", items: soon.slice(0, ROW_LIMIT) });

  const groups = new Map<string, { league?: LeagueData; title: string; items: SportsItem[]; rank: number }>();
  for (const item of items) {
    // Talk shows and what only the channel found stay out of the league rows (they're in Live now).
    if (item.info.score < 1.5) continue;
    const league = item.info.league;
    const key = league ? league.id : item.info.sport ? "sport:" + item.info.sport.id : "sport:more";
    const group = groups.get(key) ?? { league, title: league?.name ?? item.info.sport?.name ?? "More sports", items: [],
      rank: league ? LEAGUES.indexOf(league) : item.info.sport ? 1000 + SPORTS.indexOf(item.info.sport) : 9999 };
    group.items.push(item);
    groups.set(key, group);
  }
  const leagueRows = [...groups.entries()].map(([key, group]) => ({ key, ...group, live: group.items.some(live),
    pinned: !!group.league && pins.leagues.includes(group.league.id) }))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.live) - Number(a.live) || a.rank - b.rank);
  for (const group of leagueRows) {
    const list = group.items.sort((a, b) => Number(live(b)) - Number(live(a)) || byStart(a, b));
    rows.push({ id: "league:" + group.key, title: group.title, kind: "league", league: group.league, items: list.slice(0, ROW_LIMIT) });
  }
  return rows;
}

// ——— Loading ———

type SportsState = { found: Record<string, Programme[]> | null; loading: boolean; at: number; revision: number };
export const useSports = create<SportsState>(() => ({ found: null, loading: false, at: 0, revision: -1 }));
let busy: Promise<void> | undefined;
let busyRevision = -1;
/** Code check N0435: a newer guide asked for while a search runs is searched once that one ends. */
let pending: { channels: readonly LiveChannel[]; revision: number } | null = null;

/** The guide's sports for the next day, read again when the guide changes or after a few minutes. */
export function loadSports(channels: readonly LiveChannel[], revision: number, force = false): Promise<void> {
  if (!isTauri || !channels.length) return Promise.resolve();
  const state = useSports.getState();
  const now = Math.floor(Date.now() / 1000);
  if (!force && state.revision === revision && now - state.at < 5 * 60) return Promise.resolve();
  if (busy) {
    if (revision !== busyRevision || force) pending = { channels, revision };
    return busy;
  }
  useSports.setState({ loading: true });
  busyRevision = revision;
  const keys = channels.filter((channel) => isSportsChannel(channel)).map((channel) => channel.key);
  busy = core<Record<string, Programme[]>>("livetv_find", { keys, words: GUIDE_WORDS, from: now, to: now + AHEAD })
    .then((found) => useSports.setState({ found, at: now, revision }))
    .catch(() => useSports.setState((current) => ({ found: current.found ?? {}, at: now, revision })))
    .finally(() => {
      busy = undefined;
      useSports.setState({ loading: false });
      const next = pending;
      pending = null;
      if (next) void loadSports(next.channels, next.revision, true);
    });
  return busy;
}
