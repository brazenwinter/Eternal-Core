// Core 3.4.0 (tour 24, board M34Emulation): the two small marks a console page puts on its grid's tiles. The game played
// last carries "Continue" at its top left, and a game on this PC carries a small screen at its top right (the games on his
// server carry nothing, so no download icon on every one of them). The console page says which console is on screen and
// which game continues; Cover draws the marks through boxArt.tsx's banner slot, so Aster's Cover only gets what it had.
import { create } from "zustand";
import { t } from "../../i18n";
import type { Game } from "../../types";

export const useConsoleTileMarks = create<{ console: string | null; continueId: string | null }>(() => ({ console: null, continueId: null }));

const SCREEN = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <rect x="4" y="4" width="16" height="11" rx="2" /><path d="M9 20h6M12 15v5" /></svg>;

/** Whether a tile is on the console page now on screen (only there do the marks show). */
export function useOnConsolePage(game: Pick<Game, "emulationPlatform">): boolean {
  return useConsoleTileMarks((state) => !!state.console && state.console === game.emulationPlatform);
}

export function ConsoleTileMarks({ game }: { game: Pick<Game, "id" | "installed" | "emulationPlatform"> }) {
  const here = useOnConsolePage(game);
  const goOn = useConsoleTileMarks((state) => state.continueId === game.id);
  if (!here) return null;
  const local = game.installed && !game.id.startsWith("romm:");
  return <>
    {goOn && <span className="core-tile-continue">{t("Continue")}</span>}
    {local && <span className="core-tile-here" aria-label={t("On this PC")}>{SCREEN}</span>}
  </>;
}
