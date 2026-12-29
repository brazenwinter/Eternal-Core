// The Performance widget's state (1.4.0, T13Perf): the overlay's level and look, frame rates from PresentMon,
// and the per-game choices for OptiScaler and Lossless Scaling. Settings live under settings.aster (free JSON).
import { useEffect } from "react";
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { patchAster } from "../../aster";
import { t } from "../../i18n";
import { gamesRunning, toast, useStore } from "../../store";
import { core } from "../coreApi";
import { useLossless } from "../lossless/state";
import type { AsterSettings, Running } from "../../types";
import { eternalSettings } from "../settings";
import { chooseOverlay, overlayChoice, overlayShown, type OverlayChoice } from "./overlayRules";
import { reportProblem, settingNotSaved } from "../notices/problem";

/** 2.0.0 (T15Perf, as Core Legacy's overlay): four levels. "compact" is FPS, CPU and GPU (its 1.4.0 id is kept,
 *  so saved choices and Game settings still read). */
export type OverlayLevel = "fps" | "graph" | "compact" | "full";
export type OverlayStyle = "glass" | "oled" | "transparent";
/** Six spots on the screen, as Core Legacy's overlay had. */
export type OverlayPosition = "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right";
/** The figures' colour. */
export type OverlayColour = "white" | "crimson" | "green" | "yellow" | "purple";
/** One game's own overlay (Game settings › Performance overlay): hidden for it, or shown at this level while it runs. */
export type GameOverlay = OverlayLevel | "off";
export const LEVELS: OverlayLevel[] = ["fps", "graph", "compact", "full"];
export const STYLES: OverlayStyle[] = ["glass", "oled", "transparent"];
export const POSITIONS: OverlayPosition[] = ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"];
export const COLOURS: OverlayColour[] = ["white", "crimson", "green", "yellow", "purple"];
export const LEVEL_NAMES: Record<OverlayLevel, string> = { fps: "FPS only", graph: "FPS and graph", compact: "FPS, CPU and GPU", full: "Full details" };
export const STYLE_NAMES: Record<OverlayStyle, string> = { glass: "Glass", oled: "OLED", transparent: "Transparent" };
export const STYLE_DETAILS: Record<OverlayStyle, string> = {
  glass: "Glass: a dark veil behind the figures", oled: "OLED: a black panel with a crimson edge", transparent: "Transparent: figures with a soft shadow",
};
export const POSITION_NAMES: Record<OverlayPosition, string> = {
  "top-left": "Top left", "top-center": "Top centre", "top-right": "Top right", "bottom-left": "Bottom left", "bottom-center": "Bottom centre", "bottom-right": "Bottom right",
};
export const COLOUR_NAMES: Record<OverlayColour, string> = { white: "White", crimson: "Crimson", green: "Green", yellow: "Yellow", purple: "Purple" };
/** The figures' colour, as drawn in the overlay and the widget's preview. */
export const COLOUR_INK: Record<OverlayColour, string> = { white: "#f4f4f1", crimson: "#FF5C77", green: "#4fd58b", yellow: "#F5C451", purple: "#A98BE0" };
/** The swatch on the widget's Colour row. */
export const COLOUR_SWATCH: Record<OverlayColour, string> = { white: "#f4f4f1", crimson: "#E0314A", green: "#4fd58b", yellow: "#F5C451", purple: "#A98BE0" };
const DEFAULT_LOOK = { level: "compact" as OverlayLevel, style: "glass" as OverlayStyle, position: "top-right" as OverlayPosition, colour: "white" as OverlayColour };
const known = <T extends string>(list: readonly T[], value: unknown, fallback: T): T => list.includes(value as T) ? value as T : fallback;

export type OptiChoice = { upscaler: "fsr4" | "fsr31" | "xess" | "dlss"; quality: "native" | "quality" | "balanced" | "performance" | "ultra"; framegen: "off" | "fsr" | "xess"; sharpness: number };
export type LosslessChoice = { framegen: "off" | "x2" | "x3" | "x4" | "adaptive"; target: number; flow: number; scaling: "off" | "ls1" | "fsr" };

export const OPTI_DEFAULT: OptiChoice = { upscaler: "fsr31", quality: "quality", framegen: "off", sharpness: 40 };
export const LOSSLESS_DEFAULT: LosslessChoice = { framegen: "x2", target: 60, flow: 75, scaling: "off" };

declare module "../../types" {
  interface AsterSettings {
    /** Core 1.4.0: the performance overlay's level and look (Select pins it: corePerformancePinned). */
    corePerfOverlay?: { level?: OverlayLevel; style?: OverlayStyle; position?: OverlayPosition; colour?: OverlayColour; games?: Record<string, GameOverlay> };
    /** Core 1.4.0: OptiScaler's settings per game (game id). Whether it's on is read from the game's folder. */
    coreOptiGames?: Record<string, OptiChoice>;
    /** Core 1.4.0: Lossless Scaling's settings per game, saved as its own profile for that game. */
    coreLosslessChoices?: Record<string, LosslessChoice>;
    /** Core 3.4.0 (tour 14): games whose OptiScaler files go back out once the game closes (perf/menus.ts). */
    coreOptiAfterClose?: string[];
  }
}

/** The game in front, by its library id. */
/** Core 3.4.0 (code check N0495): the game being played, never one suspended in Quick Resume (which stays in `running`): the
 *  newest detected entry of gamesRunning. */
export const gameInFront = (state = useStore.getState()) =>
  gamesRunning(state).filter((entry) => entry.detected).reduce<Running | null>((best, entry) => (!best || entry.startedAt > best.startedAt ? entry : best), null)?.id ?? null;

/** The level shown: the game in front's own (from its Game settings) when it has one, otherwise the widget's. */
export function useOverlayLook() {
  const saved = useStore((state) => state.settings?.aster?.corePerfOverlay);
  const own = useStore((state) => { const game = gameInFront(state); return game ? state.settings?.aster?.corePerfOverlay?.games?.[game] : undefined; });
  return {
    level: known(LEVELS, own && own !== "off" ? own : saved?.level, DEFAULT_LOOK.level),
    style: known(STYLES, saved?.style, DEFAULT_LOOK.style),
    position: known(POSITIONS, saved?.position, DEFAULT_LOOK.position),
    colour: known(COLOURS, saved?.colour, DEFAULT_LOOK.colour),
  };
}
export type OverlayLook = ReturnType<typeof useOverlayLook>;

const LISTS = { level: LEVELS, style: STYLES, position: POSITIONS, colour: COLOURS } as const;

/** One step of the overlay's level, look, position or colour (the Performance widget's pages and rows). A game
 *  in front with its own level gets a level change itself, so its Game settings page shows the same level. */
export function stepOverlay(kind: keyof typeof LISTS, direction: -1 | 1) {
  const saved = useStore.getState().settings?.aster?.corePerfOverlay ?? {};
  const game = gameInFront();
  const own = kind === "level" && game ? saved.games?.[game] : undefined;
  const list: readonly string[] = LISTS[kind];
  const current = known(list, own && own !== "off" ? own : saved[kind], DEFAULT_LOOK[kind]);
  const next = list[list.indexOf(current) + direction];
  if (!next) return false;
  setOverlayLook(kind, next);
  return true;
}

/** Sets one of the overlay's choices (a level goes to the game in front when it has its own). */
export function setOverlayLook(kind: keyof typeof LISTS, value: string) {
  const saved = useStore.getState().settings?.aster?.corePerfOverlay ?? {};
  const game = gameInFront();
  const own = kind === "level" && game ? saved.games?.[game] : undefined;
  const change = own && own !== "off" && game ? { games: { ...saved.games, [game]: value as OverlayLevel } } : { [kind]: value };
  void patchAster({ corePerfOverlay: { ...saved, ...change } }).catch((error) => settingNotSaved(t("the overlay"), () => setOverlayLook(kind, value), error, "perf"));
}

/** Core 2.3.0: what the overlay shows right now, as the overlay window reads it ("off" while it's hidden). Every tile and
 *  list in the Control Center reads this, so none can say Off while the game's own level keeps it on (overlayRules.ts). */
export function useOverlayChoice(): OverlayChoice {
  return useStore((state) => overlayChoice(state.settings?.aster?.corePerfOverlay, !!state.settings?.aster?.corePerformancePinned,
    gameInFront(state), DEFAULT_LOOK.level) as OverlayChoice);
}

/** Core 2.3.0: one switch. Off turns it off for the game in front too; a level turns it on there at that level. */
export function chooseOverlayLevel(choice: OverlayChoice) {
  const state = useStore.getState();
  const game = gameInFront(state);
  const { overlay, pinned } = chooseOverlay(state.settings?.aster?.corePerfOverlay, game, choice);
  api.log("info", `[core:overlay] chosen ${choice}${game && overlay.games?.[game] !== undefined ? " (the game in front follows)" : ""}`);
  void patchAster({ corePerfOverlay: overlay as NonNullable<AsterSettings["corePerfOverlay"]>, corePerformancePinned: pinned })
    .catch((error) => settingNotSaved(t("the overlay"), () => chooseOverlayLevel(choice), error, "perf"));
}

/** Core 2.5.0: the level the overlay comes back at (A on the FPS tile while it's Off): the game in front's own level when
 *  it has one, otherwise the widget's, otherwise the default. */
export function lastOverlayLevel(): OverlayLevel {
  const saved = useStore.getState().settings?.aster?.corePerfOverlay;
  const game = gameInFront();
  const own = game ? saved?.games?.[game] : undefined;
  return known(LEVELS, own && own !== "off" ? own : saved?.level, DEFAULT_LOOK.level);
}

/** One game's own overlay choice; undefined when it follows the widget. */
export const useGameOverlay = (game?: string | null) =>
  useStore((state) => game ? state.settings?.aster?.corePerfOverlay?.games?.[game] : undefined);

export function saveGameOverlay(game: string, value: GameOverlay | undefined) {
  const saved = useStore.getState().settings?.aster?.corePerfOverlay ?? {};
  const games = { ...saved.games };
  if (value) games[game] = value; else delete games[game];
  return patchAster({ corePerfOverlay: { ...saved, games } });
}

export const useOptiChoice = (game?: string | null) =>
  useStore((state) => (game && state.settings?.aster?.coreOptiGames?.[game]) || OPTI_DEFAULT);
export const useLosslessChoice = (game?: string | null) =>
  useStore((state) => (game && state.settings?.aster?.coreLosslessChoices?.[game]) || LOSSLESS_DEFAULT);

export function saveOptiChoice(game: string, choice: OptiChoice) {
  const all = useStore.getState().settings?.aster?.coreOptiGames ?? {};
  return patchAster({ coreOptiGames: { ...all, [game]: choice } });
}
export function saveLosslessChoice(game: string, choice: LosslessChoice) {
  const all = useStore.getState().settings?.aster?.coreLosslessChoices ?? {};
  return patchAster({ coreLosslessChoices: { ...all, [game]: choice } });
}

// ---- Frame rate (PresentMon) ----

/** `via` (2.0.0): how frame rates are read — Core's own background task (set up once with the approval), Core
 *  running as administrator, or the 1.4.0 group membership when this sign-in has it. */
export type FpsStatus = { downloaded: boolean; approved: boolean; ready: boolean; running: boolean; via?: "task" | "admin" | "group" | null };
export type FpsReading = { fps: number; low: number; frameMs: number; pid: number; app: string };

export const useFpsStatus = create<{ status: FpsStatus | null; setting: boolean }>(() => ({ status: null, setting: false }));
export async function refreshFpsStatus() {
  if (!isTauri) return;
  try { useFpsStatus.setState({ status: await core<FpsStatus>("fps_status") }); } catch { /* unknown */ }
}

/** The one-time approval (and PresentMon's download). */
export async function setUpFps() {
  if (useFpsStatus.getState().setting) return;
  useFpsStatus.setState({ setting: true });
  try {
    const status = await core<FpsStatus>("fps_setup");
    useFpsStatus.setState({ status });
    toast(status.ready ? t("Frame rates are on") : t("Approved, but Windows didn't start the frame-rate reader. Core's log has the reason."), status.ready ? "good" : "warn");
  } catch (error) {
    reportProblem({ area: "perf", what: t("Frame rates aren't on"), why: t("Windows didn't finish setting up the frame-rate reader"),
      action: { label: t("Try again"), run: () => setUpFps() }, error });
  } finally { useFpsStatus.setState({ setting: false }); }
}

/** The game's frame rate, read every second while anything on screen asks (one reader shared by all). */
const useReading = create<{ reading: FpsReading | null }>(() => ({ reading: null }));
let readers = 0;
let readTimer: number | undefined;
function startReading() {
  if (readTimer !== undefined) return;
  const read = () => void core<FpsReading | null>("fps_reading").then((reading) => { if (readers) useReading.setState({ reading }); }, () => {});
  read();
  readTimer = window.setInterval(read, 1000);
}
function stopReading() { window.clearInterval(readTimer); readTimer = undefined; useReading.setState({ reading: null }); }

export function useFps(on: boolean) {
  const reading = useReading((state) => state.reading);
  const status = useFpsStatus((state) => state.status);
  useEffect(() => { if (on) void refreshFpsStatus(); }, [on]);
  const live = on && isTauri && !!status?.ready;
  useEffect(() => {
    if (!live) return;
    readers++;
    startReading();
    return () => { readers--; if (!readers) stopReading(); };
  }, [live]);
  return { reading: live ? reading : null, status };
}

// ---- What the overlay says about the game in front ----

const LS_NAMES: Record<LosslessChoice["framegen"], string> = { off: "Off", x2: "×2", x3: "×3", x4: "×4", adaptive: "Adaptive" };
const UPSCALERS: Record<OptiChoice["upscaler"], string> = { fsr4: "FSR 4", fsr31: "FSR 3.1", xess: "XeSS", dlss: "DLSS" };
const QUALITIES: Record<OptiChoice["quality"], string> = { native: "Native", quality: "Quality", balanced: "Balanced", performance: "Performance", ultra: "Ultra perf." };
export const losslessSummary = (choice: LosslessChoice) => choice.framegen === "off" ? t("Frame gen off") : t("Frame gen {mode}", { mode: LS_NAMES[choice.framegen] });
export const optiSummary = (choice: OptiChoice) => `${UPSCALERS[choice.upscaler]} · ${t(QUALITIES[choice.quality])}`;

/** Keeps the overlay window in step with Select's pin, the level, the look and the game in front. */
export function watchPerfOverlay() {
  if (!isTauri) return;
  let last = "";
  const push = () => {
    const state = useStore.getState();
    const aster = state.settings?.aster;
    const game = gameInFront(state);
    // A game's own choice (Game settings) wins while it's in front: off hides it, a level shows it at that level.
    // Core 2.3.0: the same reading the Control Center shows (overlayRules.ts).
    const shown = overlayShown(aster?.corePerfOverlay, !!aster?.corePerformancePinned, game);
    const on = shown.on && !(aster?.eternal?.asterMode ?? false);
    const lossless = useLossless.getState();
    const scaling = game && (lossless.scalingGame === game || eternalSettings().losslessGames.includes(game));
    const options = {
      on,
      level: known(LEVELS, shown.level, DEFAULT_LOOK.level),
      style: known(STYLES, aster?.corePerfOverlay?.style, DEFAULT_LOOK.style),
      position: known(POSITIONS, aster?.corePerfOverlay?.position, DEFAULT_LOOK.position),
      colour: known(COLOURS, aster?.corePerfOverlay?.colour, DEFAULT_LOOK.colour),
      lossless: scaling && game ? losslessSummary(aster?.coreLosslessChoices?.[game] ?? LOSSLESS_DEFAULT) : null,
      opti: game && aster?.coreOptiGames?.[game] ? optiSummary(aster.coreOptiGames[game]) : null,
    };
    const key = JSON.stringify(options);
    if (key === last) return;
    last = key;
    void core("perf_overlay_set", { options }).catch(() => { last = ""; });
  };
  useStore.subscribe(push);
  useLossless.subscribe(push);
  push();
  // Core 3.4.0 (tour 14): OptiScaler taken out of a game while it was open goes once the game has closed.
  // Core 3.4.0 (board M34Keys): hold Home + Y over a game; the line over the game when Core won't type there.
  void import("./gameKeyboard").then(({ watchGameKeyboard }) => watchGameKeyboard());
  // Core 3.4.0 (board M34Frames): the frame limit for each game, through Radeon Chill, put back when the game closes.
  void import("./frameLimit").then(({ watchFrameLimit }) => watchFrameLimit());
  // Core 3.5.0 (drawing 50): Aster Vision's one-minute frame rate comparison, the first time it is on for a game.
  void import("../vision/vision").then(({ watchVisionCheck }) => watchVisionCheck());
  // Core 3.5.0 (drawing 49): Lossless Scaling's direct way (Aster 1.3) and its notice when the card runs out of memory.
  void import("./losslessDirect").then(({ watchLosslessDirect }) => watchLosslessDirect());
  void import("./menus").then(({ runWaitingOptiRemovals }) => {
    useStore.subscribe(runWaitingOptiRemovals);
    runWaitingOptiRemovals();
  });
}
