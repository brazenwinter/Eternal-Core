// The Achievements page opens over whatever tab is showing (from the Achievements widget, for one).
// Core 2.3.0 (board T22Achievements): the widget can open it on one game's list (A on a row, then A again).
import { create } from "zustand";
import { useStore } from "../../store";

export const useAchievementsPage = create<{ open: boolean; game: string | null }>(() => ({ open: false, game: null }));

/** Opens the page; on one game's list when `game` is given, or when the widget asked for one just before (askAchievementsGame). */
export function openAchievementsPage(game?: string | null) {
  useStore.setState({ overlay: null, detailsId: null });
  const asked = typeof game === "string" ? game : askedAt && Date.now() - askedAt < 5000 ? useAchievementsPage.getState().game : null;
  askedAt = 0;
  useAchievementsPage.setState({ open: true, game: asked });
}

let askedAt = 0;
/** The widget's A on a row: the next opening of the page (its own expand) opens on this game's list. */
export function askAchievementsGame(game: string) {
  askedAt = Date.now();
  useAchievementsPage.setState({ game });
}

/** The game the page was asked to open on, once. */
export function takeAchievementsGame() {
  const { game } = useAchievementsPage.getState();
  if (game) useAchievementsPage.setState({ game: null });
  return game;
}

export function closeAchievementsPage() {
  useAchievementsPage.setState({ open: false, game: null });
}
