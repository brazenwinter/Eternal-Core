// The Jarvis tab's two entry points for the Control Center's Jarvis widget (the cc build writes its widget
// against these exact signatures). Same line bank and the same no-repeat memory as the tab.
import { useEffect } from "react";
import { tabOrder } from "../../components/TopBar";
import { requestControlCenterWindowClose } from "../../controlCenterWindow";
import { openGameDetails, useStore } from "../../store";
import { mostPlayedGenre, type TonightReason } from "../../tonight";
import { pickPool, todayPicks } from "./picks";
import type { Game } from "../../types";
import type { JarvisSituation } from "./lines";
import { gameFacts, jarvisSpeak } from "./speak";
import { publishJarvisLine, useJarvisState } from "./state";
import { finishPick, nothingLeftLine, shortPick, surprisePick } from "./surprise";
import { t } from "../../i18n";

/** Aster's reasons are Jarvis's situations of the same name. */
export const situationOf = (reason: TonightReason): JarvisSituation => reason;

let opening = false;
/** Core 2.4.0: the game the opening line is about, so the widget can offer "Play Hades II" under it (board T23Jarvis). */
let openingPick: { line: string; id: string } | null = null;
/** The line about the first of Aster's picks, for a widget shown before the Jarvis tab has spoken. Core 2.4.0: tools
 *  (Lossless Scaling, Steam, launchers) are never picked, as in the tab, Surprise me, Something short and Finish one. */
function openingLine(games: Game[]): { line: string; id: string } | null {
  // Core 2.5.0: the same row as the Jarvis page (picks.ts), turned at his own midnight, so the two never disagree.
  const top = todayPicks(games, 1)[0];
  if (!top) return null;
  const genre = mostPlayedGenre(pickPool(games), Math.floor(Date.now() / 1000));
  return { line: jarvisSpeak(situationOf(top.reason), gameFacts(top.game, { genre: top.genre ?? genre?.label })), id: top.game.id };
}

/** The game the current line is about, when it's the opening pick's line (null once he's said something else). */
export function jarvisLineGameId(line: string | null): string | null {
  return line && openingPick?.line === line ? openingPick.id : null;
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
    openingPick = first;
    publishJarvisLine(first.line);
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
