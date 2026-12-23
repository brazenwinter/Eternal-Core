// Core 2.2.0: a warning before a restart or shutdown with a suspended game (owner's sign-off, 21 Dec). Every restart and
// power off Core starts goes through shellPower.ts's `requestShellPowerAction` (the Control Center's hold-A power off,
// Quick Menu, Settings, the Windows Update offer); with a game suspended Core asks first, naming it, with buttons that
// say the choice ("Restart anyway" / "Go back"). Aster's own confirmation (ShellPowerConfirmation) shows the same words
// instead of asking twice. Going ahead lets the suspended games go first, so Windows can close them like any other
// app, and tells Rust (power_guard.rs) that this shutdown is Core's own, so Windows' screen isn't held up by Core.
// Restarts Core doesn't start are handled in Rust: Windows' own shutdown screen names the game.
import { AnimatePresence } from "motion/react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { t } from "../../i18n";
import { Layer } from "../../input";
import { core } from "../coreApi";
import { suspendedGames, useResume, watchResume, type SuspendedGame } from "./api";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

type PowerKind = "restart" | "shutdown";
type Ask = { action: PowerKind; games: SuspendedGame[]; resolve: (go: boolean) => void };

const usePowerAsk = create<{ ask: Ask | null }>(() => ({ ask: null }));

/** The words for the question: who's suspended, what's lost, what the buttons say. */
export function powerWarning(action: string, games: readonly { title: string }[]) {
  if (action !== "restart" && action !== "shutdown") return null;
  const names = games.map((game) => game.title).filter(Boolean);
  if (!names.length) return null;
  const restart = action === "restart";
  const title = names.length === 1 ? t("{game} is suspended", { game: names[0] })
    : names.length === 2 ? t("{first} and {second} are suspended", { first: names[0], second: names[1] })
    : t("{first} and {n} more games are suspended", { first: names[0], n: names.length - 1 });
  const description = names.length === 1
    ? restart ? t("Restarting loses anything you haven't saved.") : t("Powering off loses anything you haven't saved.")
    : restart ? t("Restarting loses anything you haven't saved in them.") : t("Powering off loses anything you haven't saved in them.");
  return { title, description, confirm: restart ? t("Restart anyway") : t("Power off anyway"), cancel: t("Go back") };
}

/** For Aster's own confirmation: Core's words while a game is suspended, else null. */
export function usePowerWarning(action: string) {
  watchResume();
  const games = useResume((state) => state.suspended);
  return powerWarning(action, games);
}

/** Lets the suspended games go (each one waits for its window to answer), six seconds at most in all. */
async function releaseSuspended(games: SuspendedGame[]) {
  if (!games.length) return;
  const all = Promise.all(games.map((game) => core("resume_release", { id: game.id }).catch(quiet("resume", "a suspended game wasn't let go before power off"))));
  await Promise.race([all, new Promise((done) => window.setTimeout(done, 6000))]);
}

/**
 * Before Core restarts or powers off the PC. With a game suspended, asks first (unless `warned`: the player already
 * saw these words in Aster's own confirmation). True: go ahead.
 */
export async function coreConfirmPower(action: string, warned = false): Promise<boolean> {
  if (!isTauri || (action !== "restart" && action !== "shutdown")) return true;
  watchResume();
  const games = suspendedGames();
  if (games.length && !warned) {
    const go = await new Promise<boolean>((resolve) => {
      usePowerAsk.getState().ask?.resolve(false);
      usePowerAsk.setState({ ask: { action, games, resolve } });
    });
    if (!go) return false;
  }
  await core("power_guard_allow").catch(quiet("resume", "the power guard didn't let the power change through"));
  await releaseSuspended(suspendedGames());
  return true;
}

function answer(go: boolean) {
  const ask = usePowerAsk.getState().ask;
  usePowerAsk.setState({ ask: null });
  ask?.resolve(go);
}

/** The question, over whatever is on screen (CoreViews mounts it once). */
export function PowerAsk() {
  const ask = usePowerAsk((state) => state.ask);
  const words = ask ? powerWarning(ask.action, ask.games) : null;
  return <AnimatePresence>{ask && words && <ActionConfirmation key="core-power-ask" title={words.title} description={words.description}
    confirmLabel={words.confirm} cancelLabel={words.cancel} danger showCancel initialAction="cancel" priority={Layer.update + 2}
    close={() => answer(false)} confirm={() => answer(true)} />}</AnimatePresence>;
}
