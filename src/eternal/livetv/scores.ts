// Core 3.4.0 (boards M34Score, M34Wait, M34Tip): his teams' scores and their game notices.
// - Scores come from Core's backend (scores.rs): BALLDONTLIE for the NBA, Highlightly for the NFL, each with his own free key.
//   With no key there's no score at all; nothing else changes. New scores about every 30 seconds while one of his games is on
//   (every 2 minutes for the NFL, whose free plan allows 100 looks a day), and only now and then otherwise.
// - Every change is kept with the time it came in, and the score at the top shows the one from a set time ago (Settings, and
//   each channel its own in X while watching), so it never gives away the next basket (scoreRules.ts).
// - The game notices: 10 minutes before each of his teams' games (3.5.0: a notice kept in Activities, A plays it), and one a night
//   for the rest of the NBA. The games come from the TV guide, so the notices work without any key; a score key adds the games
//   the guide doesn't list. Core only, never his phone.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { notify } from "../../notifications";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";
import { firstOfNight, NBA_SCORES, noticeDue, onTop, remember, scoresOn, shownAt, sideIs, type Game, type Snapshot } from "./scoreRules";
import { gameTeams, matchup, teamOf } from "./sports";
import { bestChannel } from "./gamePicks";
import { dropOldGameNotices } from "./gameNotice";
import { gameEvent, gameLine, groupTitle, LIVE_GAME_BRAND, nightEvent, sameTime, serviceKnows, shownAgain, type KnownGame } from "./gameNoticeRules";
import { useLiveTv, type Programme } from "./liveTvData";
import { timeText } from "../../clock";
import { useLiveNow } from "./liveSession";

type Reply = { games: Game[]; error: string | null; keyed: boolean; at: number };

export const useScores = create<{ history: Record<string, Snapshot[]>; games: Record<string, Game>; keyed: { nba: boolean; nfl: boolean };
  error: { nba: string | null; nfl: string | null } }>(() => ({ history: {}, games: {}, keyed: { nba: false, nfl: false }, error: { nba: null, nfl: null } }));

const log = (line: string) => { try { api.log("info", `[core:scores] ${line}`); } catch { /* outside the app */ } };

/** A team's name as Sports knows it ("nba:pistons" → "Pistons"). */
export function teamName(id: string): string { return teamOf(id)?.name ?? ""; }

/** Every name a team goes by (its aliases too), for matching a score service's game. */
export function teamNames(id: string): string[] {
  const team = teamOf(id);
  if (!team) return [];
  const entry = team.league.teams?.find(([shown]) => shown === team.name);
  return entry ? [...entry] : [team.name];
}

/** His teams that play in a game, by id. */
export function teamsIn(game: Game, teams: readonly string[] = eternalSettings().scoreTeams): string[] {
  return teams.filter((id) => id.startsWith(`${game.league}:`) && (sideIs(game.home, teamNames(id)) || sideIs(game.away, teamNames(id))));
}

/** Eastern time's offset from UTC now, in minutes (the leagues file games by Eastern dates). */
function easternOffset(): number {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "numeric",
      day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(Date.now()).map((part) => [part.type, part.value]));
    const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute);
    return Math.round((local - Date.now()) / 60_000);
  } catch { return -300; }
}

const lastAsked = { nba: 0, nfl: 0 };

/** Whether a league needs a fresh look now: often while his game is on or near, seldom otherwise. */
function wants(league: "nba" | "nfl", now: number): boolean {
  if (!scoresOn(league)) return false; // 3.4.0: NBA scores hidden (scoreRules.ts NBA_SCORES)
  const prefs = eternalSettings();
  if (!prefs.liveTvSports) return false; // 3.5.0 (tour 26): Sports off, no scores
  const mine = prefs.scoreTeams.some((id) => id.startsWith(`${league}:`));
  if (!mine && !(league === "nba" && prefs.scoreRestOfNba)) return false;
  const games = Object.values(useScores.getState().games).filter((game) => game.league === league);
  const hot = games.some((game) => (game.state === "live" || game.state === "half" || (game.state === "scheduled" && game.start * 1000 - now < 30 * 60_000
    && game.start * 1000 > now - 3600_000)) && (teamsIn(game).length > 0 || league === "nba" && !mine));
  const gap = hot ? (league === "nfl" ? 120_000 : 30_000) : (league === "nfl" ? 3 * 3600_000 : 10 * 60_000);
  return now - lastAsked[league] >= gap;
}

async function look(league: "nba" | "nfl") {
  lastAsked[league] = Date.now();
  const reply = await core<Reply>("scores_games", { league, offset: easternOffset() }).catch(() => null);
  if (!reply) return;
  const now = Date.now();
  useScores.setState((state) => {
    const history = { ...state.history };
    const games = { ...state.games };
    for (const game of reply.games) {
      const key = `${game.league}:${game.id}`;
      games[key] = game;
      history[key] = remember(history[key] ?? [], game, now);
    }
    // Games over for a day are let go.
    for (const key of Object.keys(history)) {
      const last = history[key][history[key].length - 1];
      if (last && now - last.at > 24 * 3600_000) { delete history[key]; delete games[key]; }
    }
    return { history, games, keyed: { ...state.keyed, [league]: reply.keyed }, error: { ...state.error, [league]: reply.error } };
  });
}

/** The scores of his games as the top shows them now: held back by the score timing, the newest change first. */
export function shownScores(now = Date.now()): Snapshot[] {
  const prefs = eternalSettings();
  if (!prefs.liveTvSports) return []; // 3.5.0 (tour 26): Sports off, no score at the top or in Activities
  const { history } = useScores.getState();
  const live = useLiveNow.getState();
  const out: Snapshot[] = [];
  for (const [key, list] of Object.entries(history)) {
    const game = list[list.length - 1]?.game;
    if (!game || prefs.scoreHidden.includes(key) || !scoresOn(game.league)) continue;
    const mine = teamsIn(game, prefs.scoreTeams);
    if (!mine.length) continue;
    // The channel his picture comes from keeps its own timing; elsewhere the default.
    const watching = live.channel && live.teams.some((team) => mine.includes(team));
    const delay = (watching ? prefs.scoreDelayByChannel[live.channel!] ?? prefs.scoreDelay : prefs.scoreDelay) * 1000;
    const shown = shownAt(list, now, delay);
    if (shown && onTop(shown, now)) out.push({ ...shown, game: { ...shown.game, id: key } });
  }
  return out.sort((a, b) => b.at - a.at);
}

// ——— Game notices ———
// Core 3.5.0 (tour 32): a game notice is a normal notice that stays in Activities, where A opens the channel (gameNotice.ts).
// Core requires a sports programme and two real teams of the same league, one of them his (classify.ts gameTeams), so a nature
// film like "Sea Hunters: Sea Lions vs. Orcas" is never taken for a Lions game. Sports off (Settings › Stremio › Live TV), or the
// Live TV tab off: no notices.

type Upcoming = { key: string; teams: string[]; start: number; title: string; league: string; channel?: string };
const told = new Set<string>();
let nightTold = "";
let lastRefused = 0;
let lastAgain = 0;

/** Core 4.0.0 (tour 25): each league's games as a keyed score service lists them, for telling a live guide game from a replay.
 *  A league without a key, or whose last look failed or listed nothing, has no list (nothing is left out for it). */
function knownGames(): Record<string, KnownGame[]> {
  const { games, keyed, error } = useScores.getState();
  const out: Record<string, KnownGame[]> = {};
  for (const game of Object.values(games)) {
    const league = game.league as "nba" | "nfl";
    if (!keyed[league] || error[league] || !game.start) continue;
    const teams = eternalSettings().scoreTeams.filter((id) => id.startsWith(`${league}:`) && (sideIs(game.home, teamNames(id)) || sideIs(game.away, teamNames(id))));
    (out[league] ??= []).push({ teams: teams.length ? teams : [`${league}:?`], start: game.start });
  }
  return out;
}

/** His teams' games in the next few hours, from the TV guide (no key needed) and from the score services. */
async function upcoming(now: number): Promise<Upcoming[]> {
  const prefs = eternalSettings();
  const out: Upcoming[] = [];
  for (const game of Object.values(useScores.getState().games)) {
    if (game.state !== "scheduled" || !game.start || !scoresOn(game.league)) continue;
    const teams = teamsIn(game, prefs.scoreTeams);
    if (teams.length) out.push({ key: `${game.league}:${game.id}`, teams, start: game.start, league: game.league,
      title: `${game.away.name} at ${game.home.name}` });
  }
  const names = prefs.scoreTeams.flatMap(teamNames);
  if (names.length && useStore.getState().settings) {
    const found = await core<Record<string, Programme[]>>("livetv_find",
      { keys: [], words: names, from: Math.floor(now / 1000), to: Math.floor(now / 1000) + 3 * 3600 }).catch(() => ({} as Record<string, never>));
    const channels = new Map((useLiveTv.getState().status?.channels ?? []).map((channel) => [channel.key, channel]));
    const hidden = prefs.liveTvHidden;
    let refused = 0;
    let again = 0; // Core 4.0.0 (tour 25): games shown again, and guide games a score service doesn't know then
    const known = knownGames();
    for (const [key, list] of Object.entries(found)) {
      if (hidden[key]) continue; // a channel he hid plays nothing
      const channel = channels.get(key);
      for (const programme of list) {
        const pair = gameTeams(programme, channel ?? undefined);
        const teams = pair ? prefs.scoreTeams.filter((id) => pair.some((team) => team.id === id)) : [];
        if (!pair || !teams.length) { refused++; continue; }
        if (shownAgain(programme) || !serviceKnows(pair.map((team) => team.id), programme.start, known[pair[0].league.id] ?? null)) { again++; continue; }
        const [first, second] = pair;
        const at = matchup(programme.subtitle)?.at ?? matchup(programme.title)?.at ?? true;
        out.push({ key: `guide:${pair.map((team) => team.id).sort().join("+")}:${Math.round(programme.start / 1800)}`, teams: pair.map((team) => team.id),
          start: programme.start, title: `${first.name} ${at ? "at" : "vs"} ${second.name}`, league: first.league.id, channel: channel?.name });
      }
    }
    // Code check aid: how many guide lines named a team but weren't a real game of his (counts only, never titles).
    if (refused !== lastRefused) { lastRefused = refused; if (refused) log(`guide: ${refused} line(s) named one of his teams but weren't a game of two real teams`); }
    if (again !== lastAgain) { lastAgain = again; if (again) log(`guide: ${again} game(s) of his teams left out: shown again, or not on the score service's list at that time`); }
  }
  // One per game: the same teams within an hour are one game (the score service's name wins; a channel name is kept).
  const unique: Upcoming[] = [];
  for (const entry of out) {
    const seen = unique.find((other) => other.teams.some((team) => entry.teams.includes(team)) && Math.abs(other.start - entry.start) < 3600);
    if (!seen) unique.push(entry);
    else if (!seen.channel && entry.channel) seen.channel = entry.channel;
  }
  return unique;
}

const clockText = (seconds: number) => timeText(new Date(seconds * 1000), useStore.getState().settings?.aster?.timeFormat);

async function checkNotices() {
  dropOldGameNotices();
  const prefs = eternalSettings();
  if (!prefs.liveTvSports || !prefs.liveTvTab) return; // Core 3.5.0 (tour 26): Sports or the Live TV tab is off
  const now = Date.now();
  const games = await upcoming(now);
  const due = games.filter((game) => !told.has(game.key) && noticeDue(game.start, now, prefs.scoreNoticeMinutes));
  // Core 4.0.0 (tour 25): games that start together share one notice; A plays the best channel of any of them.
  for (const group of sameTime(due)) {
    for (const game of group) told.add(game.key);
    const first = group[0];
    const minutes = Math.max(1, Math.round((first.start * 1000 - now) / 60_000));
    const teams = [...new Set(group.flatMap((game) => game.teams))];
    const channel = group.length === 1 ? first.channel ?? bestChannel(first.teams)?.name : undefined;
    log(group.length === 1 ? `notice: one of his teams plays in ${minutes} min` : `notice: ${group.length} of his teams' games start together in ${minutes} min, one notice`);
    const line = gameLine(first.start, Math.floor(now / 1000), clockText(first.start), channel);
    const title = groupTitle(group.map((game) => game.title));
    notify(group.length === 1 ? first.title : t(title.key, title.vars), "info", "system", false, { brand: LIVE_GAME_BRAND, eventId: gameEvent(teams, first.start),
      detail: t(line.key, line.vars), overGame: prefs.scoreOverGame === "small", duration: prefs.scoreOverGame === "small" ? 8000 : undefined });
  }
  // The rest of the NBA: one notice a night, before the first game, never one for each game.
  if (NBA_SCORES && prefs.scoreRestOfNba) {
    const night = new Date(now - 6 * 3600_000).toDateString();
    const starts = Object.values(useScores.getState().games).filter((game) => game.league === "nba" && game.state === "scheduled" && !teamsIn(game, prefs.scoreTeams).length).map((game) => game.start);
    const first = firstOfNight(starts, now);
    if (first && nightTold !== night && noticeDue(first.start, now, Math.max(10, prefs.scoreNoticeMinutes))) {
      nightTold = night;
      const time = clockText(first.start);
      log(`notice: the NBA tonight, ${first.count} games`);
      notify(t("NBA tonight"), "info", "system", false, { brand: LIVE_GAME_BRAND, eventId: nightEvent(first.start),
        detail: t("First of {n} at {time}", { n: first.count, time }),
        overGame: prefs.scoreOverGame === "small", duration: prefs.scoreOverGame === "small" ? 8000 : undefined });
    }
  }
}

let started = false;
/** Started once from index.ts: the scores while there's a key, and the notices from the guide. */
export function watchScores() {
  if (started || !isTauri) return;
  started = true;
  let ticks = 0;
  const tick = () => {
    if (!useStore.getState().settings) return;
    const now = Date.now();
    for (const league of ["nba", "nfl"] as const) if (wants(league, now)) void look(league);
    // The notices are looked at every minute.
    if (ticks++ % 2 === 0) void checkNotices().catch(() => undefined);
  };
  window.setTimeout(tick, 20_000);
  window.setInterval(tick, 30_000);
}
