// Core 1.4.0: the pages Core opens from a game's Options (Game settings, DLC), mounted once in CoreViews.tsx.
// B goes back to Options, as Aster's own pages there do. Core 2.2.0: Customization, the game's Artwork, Game theme and
// Launch curtain on one page (CustomizePage.tsx); B there goes back to the game itself (board T21Customize).
import { lazy, Suspense } from "react";
import { AnimatePresence } from "motion/react";
import { create } from "zustand";
import { openGameMenu, useStore } from "../../store";
import type { Game } from "../../types";

type Page = { kind: "settings" | "dlc" | "customize" | "launch-through"; game: Game; /** 3.3.0: where B goes: the game's page, when its own DLC button opened it. */ from?: "page" };
export const useCoreGamePage = create<{ page: Page | null }>(() => ({ page: null }));

export function openCoreGamePage(kind: Page["kind"], game: Game, from?: Page["from"]) {
  useStore.setState({ gameMenu: null });
  useCoreGamePage.setState({ page: { kind, game, from } });
}

function closeCoreGamePage() {
  const page = useCoreGamePage.getState().page;
  useCoreGamePage.setState({ page: null });
  // Core 2.5.0: a store game's DLC page (its page's DLC button) goes back to that page, not to Options.
  // Core 3.4.0 (code check N1269): Options gets the game as it is now (a tag or sort name changed on the page).
  const game = page && (useStore.getState().games.find((entry) => entry.id === page.game.id) ?? page.game);
  if (page && game && page.from !== "page" && page.kind !== "customize" && !page.game.tags?.includes("store")) openGameMenu(game);
}

/** Back from the Launch through page to Game settings, without closing the game menu. */
function closeLaunchThrough() {
  const page = useCoreGamePage.getState().page;
  if (page) useCoreGamePage.setState({ page: { kind: "settings", game: page.game } });
}

const GameSettingsPage = lazy(() => import("./GameSettingsPage").then((module) => ({ default: module.GameSettingsPage })));
const DlcPage = lazy(() => import("./DlcPage").then((module) => ({ default: module.DlcPage })));
const CustomizePage = lazy(() => import("./CustomizePage").then((module) => ({ default: module.CustomizePage })));
const LauncherOverridePage = lazy(() => import("./LauncherOverridePage").then((module) => ({ default: module.LauncherOverridePage })));

export function CoreGamePages() {
  const page = useCoreGamePage((state) => state.page);
  return <Suspense fallback={null}><AnimatePresence>
    {page?.kind === "settings" && <GameSettingsPage key={"settings:" + page.game.id} game={page.game} onClose={closeCoreGamePage} />}
    {page?.kind === "dlc" && <DlcPage key={"dlc:" + page.game.id} game={page.game} onClose={closeCoreGamePage} />}
    {page?.kind === "customize" && <CustomizePage key={"customize:" + page.game.id} game={page.game} onClose={closeCoreGamePage} />}
    {page?.kind === "launch-through" && <LauncherOverridePage key={"launch-through:" + page.game.id} game={page.game} onClose={closeLaunchThrough} />}
  </AnimatePresence></Suspense>;
}
