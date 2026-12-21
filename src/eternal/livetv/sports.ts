// Live TV › Sports (Core 1.2.0): finding the sports in Vonn's guide. Pure functions over the guide (no React), so
// they can be checked on their own; the word lists are in sportsData.ts.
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
import { LEAGUES, LIVE_WORDS, REPLAY_WORDS, SPORT_CATEGORIES, SPORTS, SPORTS_CHANNEL_WORDS, TALK_CATEGORIES, type LeagueData, type SportData } from "./sportsData";

/** Lower case, no accents, anything but letters and digits as one space (as livetv.rs folds the guide). */
export function fold(text: string | null | undefined): string {
  return (text ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** A set of folded phrases, matched as whole words in folded text. */
class Phrases<T> {
  private map = new Map<string, T[]>();
  private longest = 1;
  add(phrase: string, value: T) {
    const key = fold(phrase);
    if (!key) return;
    this.longest = Math.max(this.longest, key.split(" ").length);
    const list = this.map.get(key);
    if (list) { if (!list.includes(value)) list.push(value); } else this.map.set(key, [value]);
  }
  /** Every match, longest first; a shorter phrase inside a longer match is skipped. Positions are word indexes. */
  find(text: string): { phrase: string; at: number; size: number; values: T[] }[] {
    const tokens = fold(text).split(" ").filter(Boolean);
    const taken = new Array<boolean>(tokens.length).fill(false);
    const found: { phrase: string; at: number; size: number; values: T[] }[] = [];
    for (let size = Math.min(this.longest, tokens.length); size >= 1; size--) {
      for (let at = 0; at + size <= tokens.length; at++) {
        if (taken.slice(at, at + size).some(Boolean)) continue;
        const phrase = tokens.slice(at, at + size).join(" ");
        const values = this.map.get(phrase);
        if (!values) continue;
        found.push({ phrase, at, size, values });
        taken.fill(true, at, at + size);
      }
    }
    return found;
  }
  has(text: string) { return this.find(text).length > 0; }
  keys() { return [...this.map.keys()]; }
}

export type Team = { id: string; name: string; league: LeagueData };

const leagueById = new Map(LEAGUES.map((league) => [league.id, league]));
const sportById = new Map(SPORTS.map((sport) => [sport.id, sport]));
export const leagueOf = (id: string) => leagueById.get(id);

const leagueWords = new Phrases<LeagueData>();
const teamWords = new Phrases<Team>();
const sportWords = new Phrases<SportData>();
const sportCategory = new Phrases<true>();
const talkCategory = new Phrases<true>();
const replayWords = new Phrases<true>();
const liveWords = new Phrases<true>();
const channelWords = new Phrases<true>();
const teamById = new Map<string, Team>();
for (const league of LEAGUES) {
  league.aliases.forEach((alias) => leagueWords.add(alias, league));
  for (const [shown, ...aliases] of league.teams ?? []) {
    const team: Team = { id: `${league.id}:${fold(shown).replace(/ /g, "-")}`, name: shown, league };
    teamById.set(team.id, team);
    [shown, ...aliases].forEach((alias) => teamWords.add(alias, team));
  }
}
SPORTS.forEach((sport) => sport.words.forEach((word) => sportWords.add(word, sport)));
SPORT_CATEGORIES.forEach((word) => sportCategory.add(word, true));
TALK_CATEGORIES.forEach((word) => talkCategory.add(word, true));
REPLAY_WORDS.forEach((word) => replayWords.add(word, true));
LIVE_WORDS.forEach((word) => liveWords.add(word, true));
SPORTS_CHANNEL_WORDS.forEach((word) => channelWords.add(word, true));
export const teamOf = (id: string) => teamById.get(id);

/** The words sent to Core's backend for its first, coarse cut of the guide (livetv_find). */
export const GUIDE_WORDS: readonly string[] = [...new Set([...leagueWords.keys(), ...teamWords.keys(), ...sportWords.keys(),
  ...sportCategory.keys()])];

/** A channel whose group-title or name reads as sports; its whole schedule is looked at. */
export function isSportsChannel(channel: Pick<LiveChannel, "name" | "group">): boolean {
  return channelWords.has(channel.group ?? "") || channelWords.has(channel.name);
}

/** The league a channel is for, by its group or name ("NBA League Pass", "NFL Network"), if any. */
function channelLeague(channel: Pick<LiveChannel, "name" | "group">) {
  return leagueWords.find(channel.group ?? "")[0]?.values[0] ?? leagueWords.find(channel.name)[0]?.values[0];
}

const SEPARATOR = /^(.+?)\s+(at|@|vs\.?|v\.?|versus)\s+(.+)$/i;
/** "Celtics at Knicks", "Arsenal v. Chelsea" in a title or sub-title: the two sides and how they're joined. */
export function matchup(text: string | undefined): { first: string; second: string; at: boolean } | undefined {
  if (!text) return undefined;
  // The matchup is usually the last part: "NBA Basketball: Celtics at Knicks", "Premier League - Arsenal v Chelsea".
  const parts = text.split(/\s*[:|–—]\s+|\s+-\s+/).map((part) => part.trim()).filter(Boolean).reverse();
  for (const part of parts) {
    const found = SEPARATOR.exec(part);
    if (!found) continue;
    const tidy = (side: string) => side.replace(/\s*[([].*?[)\]]\s*/g, " ").replace(/\s*,.*$/, "").replace(/^(live|en vivo)\s+/i, "").trim();
    const first = tidy(found[1]);
    const second = tidy(found[3]);
    const words = (side: string) => side.split(/\s+/).length;
    if (!first || !second || first.length > 40 || second.length > 40 || words(first) > 5 || words(second) > 5) continue;
    return { first, second, at: /^(at|@)$/i.test(found[2]) };
  }
  return undefined;
}

export type SportsInfo = {
  /** Higher first: 4 a matchup, 3 a league or two teams, 2 a sport, 1.5 a sports category, 1 only its channel; replays lower. */
  score: number;
  league?: LeagueData;
  sport?: SportData;
  teams: Team[];
  /** "Celtics at Knicks", when the guide gives the teams. */
  matchup?: string;
  replay: boolean;
};

type Guide = Pick<Programme, "title" | "subtitle" | "category" | "tags">;

/** Whether a programme is sports, and what it is. `sportsChannel`: its channel reads as sports (isSportsChannel). */
export function classify(programme: Guide, channel: Pick<LiveChannel, "name" | "group">, sportsChannel = isSportsChannel(channel)): SportsInfo | null {
  const categories = [programme.category, ...(programme.tags ?? [])].filter((entry): entry is string => !!entry);
  const texts = [programme.title, programme.subtitle].filter((entry): entry is string => !!entry);
  const categorySports = categories.some((entry) => sportCategory.has(entry));
  const categorySport = categories.map((entry) => sportWords.find(entry)[0]?.values[0]).find(Boolean);
  const talk = categories.some((entry) => talkCategory.has(entry));

  const leagueHits = texts.flatMap((text) => leagueWords.find(text)).sort((a, b) => b.size - a.size);
  let league: LeagueData | undefined = leagueHits[0]?.values[0];
  const found = texts.map((text) => matchup(text)).find(Boolean);
  // Teams from the matchup's sides first (so "Celtic" in one side and "Celtics" in a title don't mix), then anywhere.
  const hits = texts.flatMap((text) => teamWords.find(text));
  const sameSport = (team: Team, sport: string) => team.league.sport === sport;
  const candidates = (pick: (team: Team) => boolean) => {
    const out: Team[] = [];
    for (const hit of hits) {
      const team = hit.values.find(pick);
      if (team && !out.includes(team)) out.push(team);
    }
    return out;
  };
  let teams: Team[] = [];
  if (league) teams = candidates((team) => league!.clubCup ? sameSport(team, league!.sport) : team.league === league);
  if (!teams.length) {
    // The league that holds the most of the names found; a tie goes to the one the category's sport names.
    const counts = new Map<LeagueData, number>();
    for (const hit of hits) for (const team of hit.values) counts.set(team.league, (counts.get(team.league) ?? 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1]
      || Number(categorySport?.id === b[0].sport) - Number(categorySport?.id === a[0].sport))[0]?.[0];
    if (best) teams = candidates((team) => team.league === best);
  }
  const teamLeague = teams.length >= 2 ? teams[0].league : undefined;
  const titleSport = texts.map((text) => sportWords.find(text)[0]?.values[0]).find(Boolean);
  // "A at B" is a matchup only with a team, a league or the sport behind it ("SportsCenter at Night" isn't);
  // "A vs B" also on a sports channel or under a sports category ("Fury vs Usyk").
  const versus = !!found && !found.at;
  const pair = found && (teams.length || league || categorySport || versus && (categorySports || sportsChannel)) ? found : undefined;

  const strong = !!league || !!teamLeague;
  const backed = categorySports || !!categorySport || sportsChannel;
  // A lone team name with nothing else behind it isn't sports ("Magic at the Movies").
  if (!strong && !backed) return null;

  league ??= teamLeague ?? (teams.length === 1 && (backed || pair) ? teams[0].league : undefined)
    ?? (pair || categorySport ? channelLeague(channel) : undefined);
  const sport = (league && sportById.get(league.sport)) ?? categorySport ?? titleSport;
  // A sport that has its own row in LEAGUES (Tennis, Golf, Boxing…) is that row, so it can be pinned too.
  league ??= sport && leagueById.get(sport.id);

  let shown: string | undefined;
  if (pair) {
    const join = pair.at ? "at" : sport?.separator ?? "vs";
    shown = `${pair.first} ${join} ${pair.second}`;
  } else if (teams.length >= 2) {
    shown = `${teams[0].name} ${sport?.separator ?? "vs"} ${teams[1].name}`;
  }
  const replay = texts.some((text) => replayWords.has(text)) || texts.some((text) => /\((r|rpt|replay)\)/i.test(text));
  const live = texts.some((text) => liveWords.has(text));
  let score = shown ? 4 : strong ? 3 : sport ? 2 : categorySports ? 1.5 : 1;
  if (talk && !shown) score = Math.min(score, 1.25);
  if (replay) score -= 1.5;
  if (live) score += .5;
  return { score, league, sport, teams, matchup: shown, replay };
}

// ——— The Sports view's rows ———

export type SportsItem = { id: string; channel: LiveChannel; programme: Programme; info: SportsInfo };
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
function channelIdentity(channel: LiveChannel): string {
  const id = channel.tvgId?.trim().toLowerCase();
  if (id) return `id:${id}`;
  return "name:" + fold(channel.name).replace(/\b(hd|sd|fhd|uhd|4k|hevc|h265|backup|alt|raw|\d{3,4}p)\b/g, " ").replace(/\s+/g, " ").trim();
}

/** Sports programmes from the guide (`found`, by channel key), once each: the same match on copies of one channel
 *  (HD, SD, backups) keeps the first channel in `channels`' order (favourites first). Core 2.0.0: the merge looks at
 *  the teams (or matchup) and the channel's own id, so two regional channels with one generic title stay apart, and
 *  event channels sharing one tvg-id read their game from their name. */
export function sportsItems(channels: readonly LiveChannel[], found: Record<string, Programme[]>, now: number): SportsItem[] {
  const seen = new Set<string>();
  const items: SportsItem[] = [];
  const events = eventChannels(channels);
  for (const channel of channels) {
    const event = events.get(channel.key);
    const list = event ? [eventProgramme(event, now)] : found[channel.key];
    if (!list?.length) continue;
    const sportsChannel = isSportsChannel(channel);
    for (const programme of list) {
      if (programme.stop <= now || programme.start > now + AHEAD) continue;
      const info = classify(programme, channel, event ? true : sportsChannel);
      if (!info) continue;
      const teams = info.teams.map((team) => team.id).sort().join("+");
      const what = teams || (info.matchup ? fold(info.matchup) : `${fold(programme.title)}|${fold(programme.subtitle)}`);
      const same = `${what}|${programme.start}|${event ? "event:" + channel.key : channelIdentity(channel)}`;
      if (seen.has(same)) continue;
      seen.add(same);
      items.push({ id: `${channel.key}|${programme.start}`, channel, programme, info });
    }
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

/** The guide's sports for the next day, read again when the guide changes or after a few minutes. */
export function loadSports(channels: readonly LiveChannel[], revision: number, force = false): Promise<void> {
  if (!isTauri || !channels.length) return Promise.resolve();
  const state = useSports.getState();
  const now = Math.floor(Date.now() / 1000);
  if (!force && state.revision === revision && now - state.at < 5 * 60) return Promise.resolve();
  if (busy) return busy;
  useSports.setState({ loading: true });
  const keys = channels.filter((channel) => isSportsChannel(channel)).map((channel) => channel.key);
  busy = core<Record<string, Programme[]>>("livetv_find", { keys, words: GUIDE_WORDS, from: now, to: now + AHEAD })
    .then((found) => useSports.setState({ found, at: now, revision }))
    .catch(() => useSports.setState((current) => ({ found: current.found ?? {}, at: now, revision })))
    .finally(() => { busy = undefined; useSports.setState({ loading: false }); });
  return busy;
}
