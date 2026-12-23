// Core 2.5.0 (own review: "Jarvis's page and widget work out their picks separately and can disagree around midnight"): one
// list of today's picks. The Jarvis page publishes the row it deals; the widget's opening line and its "Play <game>" take the
// first of it. Before the page has dealt, the widget works out the same row the same way. Both turn the day at his own
// midnight (hubRules.ts `localDay`), not at UTC's.
import { create } from "zustand";
import { isGame } from "../../store";
import { mostPlayedGenre, tonightPicks, type TonightPick } from "../../tonight";
import type { Game } from "../../types";
import { isTool } from "../utilities";
import { localDay } from "./hubRules";

export const today = () => localDay(Date.now(), new Date().getTimezoneOffset());
/** Where the day's list starts: tomorrow's evening differs from tonight's (Aster's five turns). */
export const dayTurn = (day = today()) => ((day % 5) + 5) % 5;

export const useJarvisPicks = create<{ day: number; ids: string[] }>(() => ({ day: -1, ids: [] }));

export function publishPicks(ids: string[]) {
  const day = today();
  const current = useJarvisPicks.getState();
  if (current.day === day && current.ids.join() === ids.join()) return;
  useJarvisPicks.setState({ day, ids });
}

export const pickPool = (games: Game[]) => games.filter((game) => !game.hidden && isGame(game) && !isTool(game));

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
    if (game) out.push(byId.get(id) ?? { game, reason: "favorite" });
    if (out.length >= count) break;
  }
  return out.length ? out : dealt.slice(0, count);
}
