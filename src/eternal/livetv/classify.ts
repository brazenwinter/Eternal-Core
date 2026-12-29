// Live TV › Sports (Core 1.2.0; split out of sports.ts in Core 3.5.0 so node tests load it): whether a guide programme is
// sports, and what it is. Pure (its only imports carry their extension), so classify.test.mjs runs it on real guide lines.
//
// How a programme counts as sports, strongest sign first:
//  1. its guide categories ("Sports", "Sports event", "Basketball", "Soccer"…);
//  2. its channel: a group-title (or name) that reads as sports ("US | SPORTS", "NBA", "ESPN", "DAZN", "PPV"…);
//  3. its title or sub-title: a league ("NBA", "Premier League"), or two teams of one league ("Celtics at Knicks"),
//     or one team with another sign. A lone team name never counts by itself ("Magic", "Pirates").
// Each programme found gets a score that orders the Live now row: a matchup or league first, a sports category
// next, a programme found only by its channel last, and replays lower.
import type { LiveChannel, Programme } from "./liveTvData";
import { LEAGUES, LIVE_WORDS, REPLAY_WORDS, SPORT_CATEGORIES, SPORTS, SPORTS_CHANNEL_WORDS, TALK_CATEGORIES, type LeagueData, type SportData } from "./sportsData.ts";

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

// ——— Core 3.5.0 (tour 32, the "Sea Hunters: Sea Lions vs. Orcas" notice): a real game ———

/** Guide categories that say a programme is something else (a nature film, the news), unless a sports category is there too. */
const OTHER = /\b(documentar\w*|nature|wildlife|animals?|natur\w*|film|movie|cinema|drama|comedy|kids|children|cartoons?|animation|news|cooking|travel|reality)\b/i;

/** Words that, just before a team's name, make it something else ("Sea Lions", "Mountain Lions", "Baby Bears"). */
const NOT_A_CITY = new Set(["sea", "mountain", "baby", "polar", "grizzly", "brown", "black", "red", "wild", "the", "of", "and"]);

/** A programme whose own categories call it something other than sports (and none calls it sports). */
export function notSportsCategory(programme: Pick<Programme, "category" | "tags">): boolean {
  const categories = [programme.category, ...(programme.tags ?? [])].filter((entry): entry is string => !!entry);
  if (categories.some((entry) => sportCategory.has(entry) || sportWords.has(entry))) return false;
  return categories.some((entry) => OTHER.test(entry));
}

/** The two teams of a real game in a guide programme, or null. Core 3.5.0 (tour 32): a game notice needs a sports programme
 *  (classify) that isn't a replay or filed as something else, and a matchup ("A at B", "A vs B") whose two sides are each a
 *  real team of the same league, two different teams. "Sea Lions vs. Orcas" names one team (the Lions) and an animal: no game.
 *  `channel` is the programme's channel when known (its group or name can say sports). */
export function gameTeams(programme: Guide, channel: Pick<LiveChannel, "name" | "group"> = { name: "", group: "" }): [Team, Team] | null {
  const info = classify(programme, channel, channel.name || channel.group ? isSportsChannel(channel) : false);
  if (!info || info.replay || notSportsCategory(programme)) return null;
  for (const text of [programme.subtitle, programme.title]) {
    const pair = matchup(text);
    if (!pair) continue;
    // Each side must be a team's name, maybe with its city before it ("Detroit Lions"), and nothing after it. A word before
    // the name that makes it an animal or a thing ("Sea Lions", "Mountain Lions") isn't a city.
    const sideTeams = (side: string) => {
      const words = fold(side).split(" ").filter(Boolean);
      return teamWords.find(side).filter((hit) => hit.at + hit.size === words.length && hit.at <= 3
        && !NOT_A_CITY.has(words[hit.at - 1] ?? "")).flatMap((hit) => hit.values);
    };
    const first = sideTeams(pair.first), second = sideTeams(pair.second);
    const preferred = info.league;
    const pairs: [Team, Team][] = [];
    for (const a of first) for (const b of second) if (a !== b && a.league === b.league) pairs.push([a, b]);
    if (!pairs.length) continue;
    return pairs.find(([a]) => a.league === preferred) ?? pairs[0];
  }
  return null;
}
