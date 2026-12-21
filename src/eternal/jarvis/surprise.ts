// Surprise me (signed off 19 Dec 2026): an installed game you haven't played in a while, picked at random,
// and the other quick picks the Control Center's Jarvis widget offers (Something short, Finish one).
import { isGame } from "../../store";
import { tonightPicks, type TonightReason } from "../../tonight";
import type { Game } from "../../types";
import { hltbCached } from "../hltb";
import { isTool } from "../utilities";

const DAY = 86_400;
/** "A while": not played these 30 days (or never). */
const A_WHILE = 30 * DAY;
const PICKED_KEY = "core.jarvis.surprise.v1";
/** 2.1.0 (Vonn's 2.0.0 tour): Surprise me remembers half the installed games (at least two), and the last two picks
 *  never come straight back, whatever the pool. */
const pickedMemory = (installed: number) => Math.max(2, Math.floor(installed / 2));
const NEVER_AGAIN = 2;
/** Something short: a main story under this many hours (HowLongToBeat, when known). */
const SHORT_HOURS = 10;

const now = () => Math.floor(Date.now() / 1000);
const installedGames = (games: Game[]) => games.filter((game) => !game.hidden && isGame(game) && !isTool(game) && game.installed);

function picked(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(PICKED_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}

/** The games Surprise me draws from: installed, not played in a while, not among the last few surprises.
 *  With none of those, installed games not played this week; then any installed game. */
export function surprisePool(games: Game[]): Game[] {
  const installed = installedGames(games);
  const history = picked();
  const recent = new Set(history.slice(-pickedMemory(installed.length)));
  const last = new Set(history.slice(-NEVER_AGAIN));
  const fresh = (list: Game[]) => list.filter((game) => !last.has(game.id));
  const idle = (limit: number) => installed.filter((game) => !game.lastPlayed || now() - game.lastPlayed > limit);
  const first = idle(A_WHILE).filter((game) => !recent.has(game.id));
  if (first.length) return first;
  const second = fresh(idle(A_WHILE));
  if (second.length) return second;
  const third = fresh(idle(7 * DAY));
  if (third.length) return third;
  const any = fresh(installed);
  return any.length ? any : installed;
}

const random = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

/** One surprise, remembered so it doesn't come straight back. */
export function surprisePick(games: Game[], not?: string): Game | null {
  const pool = surprisePool(games);
  const choices = pool.length > 1 && not ? pool.filter((game) => game.id !== not) : pool;
  const game = choices.length ? random(choices) : null;
  if (game) {
    try { localStorage.setItem(PICKED_KEY, JSON.stringify([...picked().filter((id) => id !== game.id), game.id].slice(-pickedMemory(installedGames(games).length)))); } catch { /* full */ }
  }
  return game;
}

/** The covers the reveal runs through before it lands: a few others from the pool, the pick last. */
export function shuffleReel(games: Game[], pick: Game, count = 6): Game[] {
  const others = surprisePool(games).filter((game) => game.id !== pick.id);
  const reel: Game[] = [];
  while (others.length && reel.length < count - 1) reel.push(others.splice(Math.floor(Math.random() * others.length), 1)[0]);
  return [...reel, pick];
}

/** Something short: an installed game whose HowLongToBeat main story is known and under ten hours, not yet
 *  at 100%, the one played least recently first. Null when no such time is known yet. */
export function shortPick(games: Game[]): Game | null {
  const known = installedGames(games).map((game) => {
    const times = hltbCached(game);
    return { game, hours: times ? times.main || times.extras || 0 : 0 };
  }).filter(({ game, hours }) => hours > 0 && hours < SHORT_HOURS && (game.achievements?.percent ?? 0) < 100);
  known.sort((a, b) => (a.game.lastPlayed ?? 0) - (b.game.lastPlayed ?? 0) || a.hours - b.hours);
  return known[0]?.game ?? null;
}

const FINISH: TonightReason[] = ["almost", "complete", "resume", "unfinished"];

/** Finish one: the game Aster's own reasons call closest to done (almost at 100%, then the extras left, the
 *  game in hand, the one left halfway). */
export function finishPick(games: Game[]): { game: Game; reason: TonightReason } | null {
  const picks = tonightPicks(games.filter((game) => !game.hidden && isGame(game) && !isTool(game)), now(), 0, 12);
  for (const reason of FINISH) {
    const found = picks.find((pick) => pick.reason === reason);
    if (found) return { game: found.game, reason };
  }
  return null;
}
