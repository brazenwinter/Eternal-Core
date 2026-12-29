// Core 2.5.0 (own review: "Jarvis's page and widget work out their picks separately and can disagree around midnight"): one
// list of today's picks. The Jarvis page publishes the row it deals; the widget's opening line and its "Play <game>" take the
// first of it. Before the page has dealt, the widget works out the same row the same way. Both turn the day at his own
// midnight (hubRules.ts `localDay`), not at UTC's.
import { isAdult } from "../adult/adult"; // Core 3.5.0 (drawing 61)
import { create } from "zustand";
import { isGame } from "../../store";
import { mostPlayedGenre, tonightPicks, type TonightPick, type TonightReason } from "../../tonight";
import type { Game } from "../../types";
import { emulationCoverSources, pcCoverSources } from "../../components/Cover";
import { isTool } from "../utilities";
import { localDay } from "./hubRules";

export const today = () => localDay(Date.now(), new Date().getTimezoneOffset());
/** Where the day's list starts: tomorrow's evening differs from tonight's (Aster's five turns). */
export const dayTurn = (day = today()) => ((day % 5) + 5) % 5;

/** Core 3.5.0 (code check N1390): each shared pick keeps the page's own reason and genre, so the widget never calls a game
 *  he didn't star a favourite. */
type SharedPick = { id: string; reason: TonightReason; genre?: string };
export const useJarvisPicks = create<{ day: number; ids: string[]; picks: SharedPick[] }>(() => ({ day: -1, ids: [], picks: [] }));

export function publishPicks(dealt: TonightPick[]) {
  const day = today();
  const ids = dealt.map((pick) => pick.game.id);
  const picks = dealt.map((pick) => ({ id: pick.game.id, reason: pick.reason, genre: pick.genre }));
  const current = useJarvisPicks.getState();
  if (current.day === day && current.picks.map((pick) => `${pick.id}:${pick.reason}:${pick.genre ?? ""}`).join()
    === picks.map((pick) => `${pick.id}:${pick.reason}:${pick.genre ?? ""}`).join()) return;
  useJarvisPicks.setState({ day, ids, picks });
}

export const pickPool = (games: Game[]) => games.filter((game) => !game.hidden && isGame(game) && !isTool(game) && !isAdult(game)); // 3.5.0: never an adult game

/** Today's first picks: the page's own row when it has dealt today, else the same deal without the charts. */
export function todayPicks(games: Game[], count = 5): TonightPick[] {
  const pool = pickPool(games);
  const now = Math.floor(Date.now() / 1000);
  const genre = mostPlayedGenre(pool, now);
  const dealt = tonightPicks(pool, now, dayTurn(), Math.max(count, 7), new Set(), genre);
  const shared = useJarvisPicks.getState();
  if (shared.day !== today() || !shared.ids.length) return dealt.slice(0, count);
  const byId = new Map(dealt.map((pick) => [pick.game.id, pick]));
  const out: TonightPick[] = [];
  for (const id of shared.ids) {
    const game = pool.find((item) => item.id === id);
    const page = shared.picks.find((pick) => pick.id === id);
    if (game) out.push(page ? { game, reason: page.reason, genre: page.genre } : byId.get(id) ?? { game, reason: "favorite" });
    if (out.length >= count) break;
  }
  return out.length ? out : dealt.slice(0, count);
}

/** 3.3.0 (3.2.0 tour J1, "if suggestions are square then use the square art on Today"): Today's picks draw the same square
 *  covers Play does (Play.tsx, coverPath(game, true, true)): a PC game's square cover, then its portrait cover; an emulated
 *  game's square cover, then its box. Nothing wide, so nothing is cropped down the sides. */
export function squarePickArt(game: Game): string[] {
  if (game.emulationPlatform) return [...emulationCoverSources(game, true), ...emulationCoverSources(game, false)];
  return pcCoverSources(game, true);
}
