// Core 2.3.0 (2.2.0 tour: "Game view should still pop up for games suspended in quick resume", board T22GameView): A on
// Home opens a suspended game's page like any other (views/Home.tsx). The page says so beside its store line (the moon and
// "Suspended · 12 min ago", the same tag Home's card shows) and its main button reads Resume, which goes through Quick
// Resume (Warp's "Resuming" screen, then the game), not a plain window switch. Aster mode keeps Aster's page.
import { api } from "../../api";
import { t } from "../../i18n";
import type { Game } from "../../types";
import { HomeSuspendedTag, useSuspendedAt } from "../home/suspended";
import { resumeGame } from "../resume/api";

/** When the page's game was suspended (ms), or null: only on Core's game page. */
export function useCoreSuspendedPage(game: Game | null | undefined, corePage: boolean): number | null {
  return useSuspendedAt(corePage ? game?.id : null);
}

/** The page's eyebrow tag for a suspended game. */
export function SuspendedPageTag({ at }: { at: number | null }) {
  return at ? <HomeSuspendedTag at={at} /> : null;
}

type PageAction = { id: string; label: string; run: () => void };

/** A suspended game's main button: Resume, through Quick Resume. `close` leaves the page behind it. */
export function coreSuspendedActions<A extends PageAction>(game: Game, actions: A[], at: number | null, close: () => void) {
  if (!at) return;
  const at0 = actions.findIndex((action) => action.id === "play");
  if (at0 < 0) return;
  actions[at0] = { ...actions[at0], label: t("Resume"), run: () => {
    api.log("info", `[core:resume] ${game.name}: Resume on its page`);
    void resumeGame(game.id);
    close();
  } };
}
