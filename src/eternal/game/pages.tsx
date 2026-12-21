// Core 1.4.0: the pages Core opens from a game's Options (Game settings, DLC), mounted once in CoreViews.tsx.
// B goes back to Options, as Aster's own pages there do.
import { lazy, Suspense } from "react";
import { AnimatePresence } from "motion/react";
import { create } from "zustand";
import { openGameMenu, useStore } from "../../store";
import type { Game } from "../../types";

type Page = { kind: "settings" | "dlc" | "launch-through"; game: Game };
export const useCoreGamePage = create<{ page: Page | null }>(() => ({ page: null }));

export function openCoreGamePage(kind: Page["kind"], game: Game) {
  useStore.setState({ gameMenu: null });
  useCoreGamePage.setState({ page: { kind, game } });
}

function closeCoreGamePage() {
  const page = useCoreGamePage.getState().page;
  useCoreGamePage.setState({ page: null });
  if (page) openGameMenu(page.game);
}

/** Back from the Launch through page to Game settings, without closing the game menu. */
function closeLaunchThrough() {
  const page = useCoreGamePage.getState().page;
  if (page) useCoreGamePage.setState({ page: { kind: "settings", game: page.game } });
}

const GameSettingsPage = lazy(() => import("./GameSettingsPage").then((module) => ({ default: module.GameSettingsPage })));
const DlcPage = lazy(() => import("./DlcPage").then((module) => ({ default: module.DlcPage })));
const LauncherOverridePage = lazy(() => import("./LauncherOverridePage").then((module) => ({ default: module.LauncherOverridePage })));

export function CoreGamePages() {
  const page = useCoreGamePage((state) => state.page);
  return <Suspense fallback={null}><AnimatePresence>
    {page?.kind === "settings" && <GameSettingsPage key={"settings:" + page.game.id} game={page.game} onClose={closeCoreGamePage} />}
    {page?.kind === "dlc" && <DlcPage key={"dlc:" + page.game.id} game={page.game} onClose={closeCoreGamePage} />}
    {page?.kind === "launch-through" && <LauncherOverridePage key={"launch-through:" + page.game.id} game={page.game} onClose={closeLaunchThrough} />}
  </AnimatePresence></Suspense>;
}
