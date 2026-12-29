// Surprise me (signed off 19 Dec 2026): an installed game, favouring the ones you haven't played in longest, and the
// other quick picks the Control Center's Jarvis widget offers (Something short, Finish one). 2.2.0: never the same game
// twice in a row, the last five sit out where there are enough games, and Jarvis says when nothing is left.
import { isAdult } from "../adult/adult"; // Core 3.5.0 (drawing 61)
import { isGame } from "../../store";
import { tonightPicks, type TonightPick, type TonightReason } from "../../tonight";
import type { Game } from "../../types";
import { hltbCached } from "../hltb";
import { isTool } from "../utilities";
import { t } from "../../i18n";
import { SIT_OUT, surpriseCandidates, surpriseWeight, weightedDraw } from "./surpriseRules";
export { surpriseCandidates, surpriseWeight, weightedDraw };

const PICKED_KEY = "core.jarvis.surprise.v2";
/** Something short: a main story under this many hours (HowLongToBeat, when known). */
const SHORT_HOURS = 10;

const now = () => Math.floor(Date.now() / 1000);
const installedGames = (games: Game[]) => games.filter((game) => !game.hidden && isGame(game) && !isTool(game) && game.installed && !isAdult(game)); // 3.5.0: never an adult game

function picked(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(PICKED_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}

/** Every game Surprise me can ever pick: installed games (not tools, not hidden). */
export function surprisePool(games: Game[]): Game[] {
  return installedGames(games);
}

/** One surprise, remembered so it sits out the next rolls. Null when nothing is left to pick (say so: nothingLeftLine). */
export function surprisePick(games: Game[], not?: string): Game | null {
  const game = weightedDraw(surpriseCandidates(surprisePool(games), picked(), not), (item) => surpriseWeight(item, now()));
  if (game) {
    try { localStorage.setItem(PICKED_KEY, JSON.stringify([...picked().filter((id) => id !== game.id), game.id].slice(-SIT_OUT * 2))); } catch { /* full */ }
  }
  return game;
}

const NOTHING_LEFT = [
  "That's the only game installed, sir, and I just gave it to you.",
  "I'm out of surprises. Install something and I'll find more.",
  "Nothing new to roll for, I'm afraid. The die is honest about it.",
];
let nothingSaid = -1;
/** What Jarvis says when a roll has nothing left to pick, never the same line twice running. */
export function nothingLeftLine(): string {
  nothingSaid = (nothingSaid + 1 + Math.floor(Math.random() * (NOTHING_LEFT.length - 1))) % NOTHING_LEFT.length;
  return t(NOTHING_LEFT[nothingSaid]);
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

/** Core 2.5.0, the hub's Play filter "Something short": every installed game Something short could pick, shortest first
 *  among the least recently played, with its hours. */
export function shortPicks(games: Game[], count: number): (TonightPick & { hours: number })[] {
  return installedGames(games).map((game) => {
    const times = hltbCached(game);
    return { game, hours: times ? times.main || times.extras || 0 : 0 };
  }).filter(({ game, hours }) => hours > 0 && hours < SHORT_HOURS && (game.achievements?.percent ?? 0) < 100)
    .sort((a, b) => a.hours - b.hours || (a.game.lastPlayed ?? 0) - (b.game.lastPlayed ?? 0))
    .slice(0, count).map(({ game, hours }) => ({ game, hours, reason: "backlog" as const }));
}

/** Core 2.5.0, the hub's Play filter "Finish one": Aster's picks closest to done, in Finish one's order. */
export function finishPicks(games: Game[], count: number): TonightPick[] {
  const picks = tonightPicks(games.filter((game) => !game.hidden && isGame(game) && !isTool(game)), now(), 0, 24);
  return FINISH.flatMap((reason) => picks.filter((pick) => pick.reason === reason)).slice(0, count);
}
