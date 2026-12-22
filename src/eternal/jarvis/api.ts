// The Jarvis tab's two entry points for the Control Center's Jarvis widget (the cc build writes its widget
// against these exact signatures). Same line bank and the same no-repeat memory as the tab.
import { useEffect } from "react";
import { tabOrder } from "../../components/TopBar";
import { requestControlCenterWindowClose } from "../../controlCenterWindow";
import { isGame, openGameDetails, useStore } from "../../store";
import { mostPlayedGenre, tonightPicks, type TonightReason } from "../../tonight";
import type { Game } from "../../types";
import type { JarvisSituation } from "./lines";
import { gameFacts, jarvisSpeak } from "./speak";
import { publishJarvisLine, useJarvisState } from "./state";
import { finishPick, nothingLeftLine, shortPick, surprisePick } from "./surprise";
import { t } from "../../i18n";

/** Aster's reasons are Jarvis's situations of the same name. */
export const situationOf = (reason: TonightReason): JarvisSituation => reason;

let opening = false;
/** The line about the first of Aster's picks, for a widget shown before the Jarvis tab has spoken. */
function openingLine(games: Game[]): string | null {
  const now = Math.floor(Date.now() / 1000);
  const pool = games.filter((game) => !game.hidden && isGame(game));
  const genre = mostPlayedGenre(pool, now);
  const top = tonightPicks(pool, now, Math.floor(Date.now() / 86_400_000) % 5, 1, new Set(), genre)[0];
  if (!top) return null;
  return jarvisSpeak(situationOf(top.reason), gameFacts(top.game, { genre: top.genre ?? genre?.label }));
}

/** The current Jarvis line: what the Jarvis tab's bubble says (or said last); before the tab has spoken,
 *  one line about Aster's first pick, said once per session. Null while there's nothing to say. */
export function useJarvisLine(): string | null {
  const line = useJarvisState((state) => state.line);
  const games = useStore((state) => state.games);
  useEffect(() => {
    if (line || opening || !games.length) return;
    const first = openingLine(games);
    if (!first) return;
    opening = true;
    publishJarvisLine(first);
  }, [line, games]);
  return line;
}

/** Runs `action` on the main screen, closing the Control Center first when it's open. */
function onMainScreen(action: () => void) {
  if (requestControlCenterWindowClose(false, action, true)) return;
  if (useStore.getState().overlay === "menu") useStore.setState({ overlay: null });
  action();
}

/**
 * Surprise me / Something short / Finish one from the widget. Surprise me opens the Jarvis tab and runs its
 * reveal there (or, with the Jarvis tab hidden, opens a surprise game's page); the other two open the picked
 * game's page, and Jarvis says why. With nothing to pick (no installed game, no HowLongToBeat time known yet
 * for Something short), Jarvis says so (2.2.0; before, Surprise me's pick stood in).
 */
export function jarvisPick(kind: "surprise" | "short" | "finish"): void {
  const games = useStore.getState().games;
  const open = (game: Game, situation: JarvisSituation) => onMainScreen(() => {
    publishJarvisLine(jarvisSpeak(situation, gameFacts(game)));
    openGameDetails(game);
  });
  // 2.2.0 (T21Jarvis): with nothing that fits, Jarvis says so instead of quietly running Surprise me.
  if (kind === "short") {
    const game = shortPick(games);
    if (game) return open(game, "any");
    return publishJarvisLine(t("No short games installed that I know of, sir."));
  }
  if (kind === "finish") {
    const found = finishPick(games);
    if (found) return open(found.game, situationOf(found.reason));
    return publishJarvisLine(t("Nothing close to finished right now, sir."));
  }
  if (tabOrder().includes("tonight")) {
    return onMainScreen(() => {
      useJarvisState.setState({ surpriseAsked: Date.now() });
      useStore.setState({ view: "tonight", overlay: null, gameMenu: null, detailsId: null, detailsBackToSearch: false });
    });
  }
  const game = surprisePick(games);
  if (game) open(game, "surprise");
  else publishJarvisLine(nothingLeftLine());
}
