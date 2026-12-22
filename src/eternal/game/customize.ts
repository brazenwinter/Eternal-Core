// Core 2.1.0 (Vonn's 2.0.0 tour, board T20Game): a game's Options has one "Customization" row, a link to Settings ›
// Customization for that game. Settings › Customization then opens with the game's own three pages on top (Artwork,
// Game theme, Launch curtain: Aster's per-game pages, which open over the game's page as before), above Core's
// everywhere rows. Leaving Settings the way you came brings the game's page back.
// Core 2.2.0: Options › Customization opens the game's own page instead (CustomizePage.tsx); nothing calls
// openCustomizationFor now, so Settings › Customization shows just its own rows, as it always has.
import { openAsterSettings, returnFromSettings } from "../../settingsRoute";
import { gameById, openGameDetails, openGameMenu, useStore } from "../../store";
import type { Game } from "../../types";

let customizing: Game | null = null;
let pendingPage: { id: string; page: string } | null = null;
let stopWatching: (() => void) | null = null;

/** The game Settings › Customization was opened for, while Settings shows it. */
export function customizingGame(): Game | null {
  return customizing && useStore.getState().view === "settings" ? customizing : null;
}

/** Options' Customization row: Settings › Customization for this game. */
export function openCustomizationFor(game: Game) {
  const from = useStore.getState().view;
  customizing = game;
  useStore.setState({ gameMenu: null });
  openAsterSettings("artwork");
  stopWatching?.();
  const unsubscribe = useStore.subscribe((state, previous) => {
    if (previous.view !== "settings" || state.view === "settings") return;
    unsubscribe();
    if (stopWatching === unsubscribe) stopWatching = null;
    const was = customizing;
    customizing = null;
    // Back where it was opened from: the game's page again. Anywhere else (Orbit to another tab) stays there.
    if (was && state.view === from && !state.detailsId && gameById(was.id)) openGameDetails(was);
  });
  stopWatching = unsubscribe;
}

/** A per-game page from Settings › Customization: back to the game's page, with its Options open on that page. */
export function openGameCustomizationPage(page: "artwork" | "theme" | "curtain") {
  const game = customizing;
  if (!game) return;
  pendingPage = { id: game.id, page };
  if (!returnFromSettings()) useStore.setState({ view: "library" });
  const current = gameById(game.id) ?? game;
  if (useStore.getState().detailsId !== current.id) openGameDetails(current);
  openGameMenu(current);
}

/** GameQuickMenu's first page: the one Settings › Customization asked for, once. */
export function takeCoreMenuPage(gameId: string): string | null {
  if (!pendingPage || pendingPage.id !== gameId) return null;
  const { page } = pendingPage;
  pendingPage = null;
  return page;
}
