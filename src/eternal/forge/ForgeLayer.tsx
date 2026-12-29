// Core 2.0.0: a game's Forge page over everything, and the "go back to the last mods that worked?" question.
// Core 3.4.0 ("Lighter and quicker"): Forge's page code (ForgePage.tsx and what only it uses) loads when a Forge page
// first opens, not at start; the quick question stays here, since it comes up after a game closes.
import { AnimatePresence } from "motion/react";
import { lazy, Suspense } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { errorText, t } from "../../i18n";
import { Layer } from "../../input";
import { toast, useStore } from "../../store";
import { forge, gameRef, refreshOverview, useForgePage } from "./api";
import { useForgeQuickClose } from "./background";

const ForgePage = lazy(() => import("./ForgePage").then((module) => ({ default: module.ForgePage })));
const fail = (error: unknown) => toast(errorText(error), "warn");

/** Starts loading Forge's page code ahead of the first opening (a Forge tile focused, say). */
export const prepareForgePage = () => { void import("./ForgePage"); };

export function ForgeLayer({ active }: { active: boolean }) {
  const game = useForgePage((state) => state.game);
  const quick = useForgeQuickClose((state) => state.gameId);
  const quickGame = useStore((state) => quick ? state.games.find((entry) => entry.id === quick) : undefined);
  return <>
    <Suspense fallback={null}>
      <AnimatePresence>{game && <ForgePage key={game.id} game={game} active={active} />}</AnimatePresence>
    </Suspense>
    <AnimatePresence>{quickGame && <ActionConfirmation key="quick" title={t("Go back to the last mods that worked?")}
      description={t("{name} closed within a minute. Forge can put back the mods as they were in your last good session.", { name: quickGame.name })}
      confirmLabel={t("Go back")} cancelLabel={t("Keep these")} showCancel priority={Layer.modal + 4} initialAction="confirm"
      close={() => useForgeQuickClose.setState({ gameId: null })}
      confirm={() => {
        useForgeQuickClose.setState({ gameId: null });
        void gameRef(quickGame).then((ref) => forge.lastGood(ref)).then(() => { toast(t("Back to the last mods that worked."), "good"); void refreshOverview(); }, fail);
      }} />}</AnimatePresence>
  </>;
}
