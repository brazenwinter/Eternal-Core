// Core 3.3.0 (S2, boards Tour32Second, Tour32TwoScreens): "Open on the second screen" for a game (its Options) and a
// Stremio title (its Options), and "Move to the TV". Rust places the windows (src-tauri/src/eternal/second_open.rs); this
// side offers the rows only while the monitor is on, and tells him in one notice when it isn't.
import type { ReactNode } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { notify } from "../../notifications";
import { gamesRunning, launch, toast, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import { PIP_STATE_EVENT, type PipState } from "../media/pip";
import { setPipOnMonitor, togglePip } from "../media/pipPlayer";
import { setMonitorBusy, useSecond } from "./second";

export type SecondOpen = { game: string | null; armed: string | null; film: string | null };
export const useSecondOpen = create<SecondOpen>(() => ({ game: null, armed: null, film: null }));

export async function refreshSecondOpen() {
  if (!isTauri) return;
  const state = await core<SecondOpen>("core_second_open_state").catch(() => null);
  if (state) useSecondOpen.setState(state);
}

const nameOf = (id: string | null | undefined) => (id && useStore.getState().games.find((game) => game.id === id)?.name) || t("The game");

/** Rows' icon: a monitor under a screen. */
const SECOND_ICON: ReactNode = <><rect x="3" y="3" width="18" height="10" rx="1.5" /><rect x="7" y="15" width="10" height="6" rx="1" /></>;

type Item = { id: string; label?: string; icon?: ReactNode; sub?: string; run: () => void };

/** The game's Options (X): "Open on the second screen" before it plays, "Move to the TV" while it plays there. */
export function useSecondScreenItem(game: Game | null, close: () => void): Item | null {
  const lower = useSecond((state) => state.layout?.lower ?? null);
  const open = useSecondOpen();
  const running = useStore((state) => !!game && state.running.some((entry) => entry.id === game.id));
  if (!game || !lower) return null;
  if (running && open.game === game.id) {
    return { id: "core-second-tv", label: t("Move to the TV"), icon: SECOND_ICON, sub: t("It's on the {name} monitor now", { name: lower.name }),
      run: () => { close(); void moveGameToTv(); } };
  }
  if (running) return null;
  return { id: "core-second-open", label: t("Open on the second screen"), icon: SECOND_ICON,
    sub: t("Plays on the {name} monitor; Core stays on the TV", { name: lower.name }),
    run: () => { close(); void openGameOnSecond(game); } };
}

/** Core 4.0.0 (board M40Motion, "From the TV to the monitor"): what he sends to the monitor leaves by the TV's lower edge and
 *  comes in at the monitor's top (the dock draws its half, "core-dock-arrive"). Never beside a game. Each plays once; with
 *  Windows' animations off it only fades. */
export function sendDown(title: string) {
  if (typeof document === "undefined" || gamesRunning(useStore.getState()).length) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const card = document.createElement("div");
  card.setAttribute("aria-hidden", "true");
  card.textContent = title;
  Object.assign(card.style, { position: "fixed", left: "50%", bottom: "14vh", maxWidth: "60vw", padding: "2.2vh 3.6vh", borderRadius: "2.4vh",
    background: "#23282E", color: "#f4f4f1", font: "700 3.4vh/1.25 inherit", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
    boxShadow: "inset 0 0 0 2px rgb(244 244 241 / .18)", pointerEvents: "none", zIndex: "2147483000", transform: "translateX(-50%)" });
  document.body.append(card);
  const leave = reduced
    ? [{ opacity: 1 }, { opacity: 1, offset: .25 }, { opacity: 0 }]
    : [{ transform: "translate(-50%, 0)" }, { transform: "translate(-50%, 0)", offset: .25 }, { transform: "translate(-50%, 60vh)" }];
  const done = () => card.remove();
  // 25% of the loop at rest, then 520 ms down past the edge (cubic-bezier(.4, 0, 1, 1)), as the board.
  const motion = card.animate(leave, { duration: 690, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
  motion.onfinish = done;
  window.setTimeout(done, 2000);
  void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", "core-dock-arrive", { title })).catch(() => {});
}

export async function openGameOnSecond(game: Game) {
  try {
    await core("core_second_arm", { gameId: game.id });
    useSecondOpen.setState({ armed: game.id });
    sendDown(game.name);
    await launch(game);
  } catch (error) { toast(t(String(error)), "warn"); }
}

export async function moveGameToTv() {
  const state = await core<SecondOpen>("core_second_move", { what: "game", to: "tv" }).catch((error) => { toast(t(String(error)), "warn"); return null; });
  if (state) useSecondOpen.setState(state);
}

// ---- A film: the next video Stremio plays goes into picture in picture, and that fills the monitor ----

let filmArmed: { title: string; at: number } | null = null;
const FILM_ARM_MS = 5 * 60_000;

/** Stremio's title Options (X): the row, while the monitor is on. */
export function secondScreenFilmRows(title: string, close: () => void, playBest?: () => void): { id: string; label: string; sub?: string; icon?: ReactNode; run: () => void }[] {
  const lower = useSecond.getState().layout?.lower;
  if (!lower) return [];
  if (useSecondOpen.getState().film) {
    return [{ id: "second-film-tv", label: t("Move to the TV"), sub: t("It's on the {name} monitor now", { name: lower.name }), icon: SECOND_ICON,
      run: () => { close(); void moveFilmToTv(); } }];
  }
  return [{ id: "second-film", label: t("Open on the second screen"), sub: t("Plays on the monitor; the controller stays on the TV"), icon: SECOND_ICON,
    // 3.4.0 (his words, 26 Dec 1:47 AM: "it should pick the best option on its own when I select that"): the Best match starts
    // at once (the next way if it's dead); only when none plays does Ways to watch show the list.
    run: () => { filmArmed = { title, at: Date.now() }; close(); if (playBest) playBest(); else toast(t("Pick a way to watch: it plays on the monitor")); } }];
}

export async function moveFilmToTv() {
  const state = await core<SecondOpen>("core_second_move", { what: "film", to: "tv" }).catch((error) => { toast(t(String(error)), "warn"); return null; });
  if (state) useSecondOpen.setState(state);
}

/** Full-screen playback started with a film armed: into picture in picture, then the window fills the monitor. */
function filmStarted() {
  const armed = filmArmed;
  filmArmed = null;
  if (!armed || Date.now() - armed.at > FILM_ARM_MS) return;
  if (!useSecond.getState().layout?.lower) {
    notify(t("The monitor is off"), "info", "system", false, { detail: t("{name} opened on the TV", { name: armed.title }) });
    return;
  }
  coreLog("info", `[core:second] ${armed.title}: into picture in picture, then onto the monitor`);
  sendDown(armed.title);
  const onState = (event: Event) => {
    const state = (event as CustomEvent<PipState>).detail;
    if (!state?.active) return;
    window.removeEventListener(PIP_STATE_EVENT, onState);
    void core<SecondOpen>("core_second_move", { what: "film", to: "monitor", title: armed.title })
      .then((next) => useSecondOpen.setState(next), (error) => toast(t(String(error)), "warn"));
  };
  window.addEventListener(PIP_STATE_EVENT, onState);
  window.setTimeout(() => window.removeEventListener(PIP_STATE_EVENT, onState), 15_000);
  void togglePip();
}

let watching = false;
/** Once, from the main window (secondWatch.ts). */
export function watchSecondOpen() {
  if (!isTauri || watching) return;
  watching = true;
  setMonitorBusy(() => {
    const { game, film } = useSecondOpen.getState();
    return !!film || !!game && useStore.getState().running.some((entry) => entry.id === game);
  });
  void refreshSecondOpen();
  // Streaming's player marks the page while it plays full screen (MpvPlayback.tsx).
  const html = document.documentElement;
  let was = html.classList.contains("aster-mpv-active");
  new MutationObserver(() => {
    const now = html.classList.contains("aster-mpv-active");
    if (now && !was && filmArmed) filmStarted();
    was = now;
  }).observe(html, { attributes: true, attributeFilter: ["class"] });
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ kind: string; id?: string; on?: string; monitorOff?: boolean; game?: boolean; film?: boolean }>(
    "core-second-open", ({ payload }) => {
      void refreshSecondOpen();
      // 3.4.0: picture in picture knows it's on the monitor, so nothing there moves it back to a corner on the TV.
      if (payload?.kind === "film") setPipOnMonitor(payload.on === "monitor");
      if (payload?.kind === "gone" && payload.film) setPipOnMonitor(false);
      if (payload?.kind === "game" && payload.monitorOff) {
        notify(t("The monitor is off"), "info", "system", false, { detail: t("{name} opened on the TV", { name: nameOf(payload.id) }), overGame: true });
      } else if (payload?.kind === "gone") {
        const what = payload.game && payload.film ? t("The game and the film are") : payload.game ? t("The game is") : t("The film is");
        notify(t("The monitor went away"), "info", "system", false, { detail: t("{what} back on the TV", { what }), overGame: true });
      }
    })).catch(() => {});
}

/** The Screens card's section while something of his is on the monitor: one row to bring it back. */
export function onMonitorSection(): import("../controlCenter/panel").PanelSection | null {
  const { game, film } = useSecondOpen.getState();
  const rows: import("../controlCenter/panel").PanelRow[] = [];
  if (game) rows.push({ id: "second-game", kind: "action", label: nameOf(game), valueText: t("Move to the TV"), run: () => void moveGameToTv() });
  if (film) rows.push({ id: "second-film", kind: "action", label: film || t("The film"), valueText: t("Move to the TV"), run: () => void moveFilmToTv() });
  return rows.length ? { id: "on-monitor", title: t("On the monitor"), rows } : null;
}
