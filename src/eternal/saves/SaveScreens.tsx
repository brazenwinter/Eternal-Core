// Core 3.1.0: the signed-off save screens, mounted once in CoreViews beside the options sheet (SavesSheet): a game's saves and
// every game's save (M31Saves), the handhelds (M31Handhelds), connecting to RomM (M31Pair), the two-saves question and the
// suspended game behind (M31TwoSaves, M31Travel), and the launch screen's "getting your save" (M31Travel, M31Motion).
import { AnimatePresence } from "motion/react";
import { HandheldsPage } from "./HandheldsPage";
import { PairPage } from "./PairPage";
import { SaveQuestion } from "./SaveQuestion";
import { AllSavesPage, GameSavesPage } from "./SavesPage";
import { SaveTravel } from "./SaveTravel";
import { useSaveScreens } from "./screens";

export function SaveScreens() {
  const page = useSaveScreens((state) => state.page);
  return <>
    <AnimatePresence>
      {page?.kind === "game" && <GameSavesPage key={`game:${page.game.id}`} game={page.game} />}
      {page?.kind === "all" && <AllSavesPage key="all" />}
      {page?.kind === "handhelds" && <HandheldsPage key="handhelds" open={page.open} />}
      {page?.kind === "pair" && <PairPage key="pair" />}
    </AnimatePresence>
    <SaveQuestion />
    <SaveTravel />
  </>;
}
