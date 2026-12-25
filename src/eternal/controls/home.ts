// Press Home twice to flip between the game and the last Core screen (Core 2.0.0, T15Controls). The first press does what
// Home always does (the Control Center over the game, or over Core); the second, within DOUBLE_MS, takes the Control
// Center away again and lands on the other side: Core's last screen when the game was in front, the game when Core was.
// With no game running, two presses are just two presses.
import { isTauri } from "../../api";
import { invoke, restoreGuide } from "../../asterApi";
import { requestControlCenterWindowClose } from "../../controlCenterWindow";
import { setCoreHomePress } from "../../input";
import { gamesRunning, switchTo, useStore } from "../../store";
import { openOverVideo } from "./overVideo";
import { secondPresent } from "../screens/second";

const DOUBLE_MS = 450;
/** Two reports closer than this are the same press (the native side and the pad both saw it). */
const SAME_PRESS_MS = 120;

let first: { at: number; fromGame: boolean } | undefined;

/** Core 2.5.0: also how L3 and R3 leave the Control Center (shellButtons.ts): over a game, `showMain` brings Core's window
 *  forward instead of the game. */
export function closeControlCenter(showMain: boolean) { closePanel(showMain); }

function closePanel(showMain: boolean) {
  if (requestControlCenterWindowClose(false, undefined, showMain)) return;
  if (useStore.getState().overlay === "menu") useStore.setState({ overlay: null });
  void restoreGuide(false).catch(() => false).then(() => {
    if (showMain && isTauri) void invoke("guide_show_main").catch(() => {});
  });
}

/** Waits (briefly) for the first press's Control Center to be up, so the flip doesn't race its opening. */
function whenPanelSettled(run: () => void) {
  const started = performance.now();
  const tick = () => {
    if (useStore.getState().overlay === "menu" || performance.now() - started > 900) run();
    else window.setTimeout(tick, 40);
  };
  tick();
}

function flip(fromGame: boolean) {
  const running = gamesRunning(useStore.getState());
  const game = [...running].sort((a, b) => b.startedAt - a.startedAt)[0];
  if (!game) return;
  whenPanelSettled(() => {
    if (fromGame) { closePanel(true); return; }
    closePanel(false);
    void switchTo(game.id).catch(() => {});
  });
}

function homePressed(presented: boolean) {
  const now = performance.now();
  // Core 3.0.0 (Q1): the Control Center opening over a playing full-screen video takes the video into its Player widget.
  if (useStore.getState().overlay !== "menu") openOverVideo("Home");
  // Core 3.3.0 (F-screencontrols): with the monitor on, Home twice moves that controller to the other screen, and the swap is
  // hold Home there. The native Home reader tells the two presses apart before anything opens (home_keys.rs DoubleHome,
  // control/screens.rs): a first tap waits up to 0.3 s, so the page only ever hears a single press here.
  if (secondPresent()) { first = undefined; return false; }
  const state = useStore.getState();
  if (!gamesRunning(state).length || !state.loaded) { first = undefined; return false; }
  if (first && now - first.at < SAME_PRESS_MS) return false;
  if (first && now - first.at < DOUBLE_MS) {
    const { fromGame } = first;
    first = undefined;
    flip(fromGame);
    return true;
  }
  // The game is in front when Core's window doesn't have the focus and no Control Center is showing.
  first = { at: now, fromGame: presented || (!document.hasFocus() && state.overlay !== "menu") };
  return false;
}

export function watchHomeDoublePress() {
  setCoreHomePress(homePressed);
}
