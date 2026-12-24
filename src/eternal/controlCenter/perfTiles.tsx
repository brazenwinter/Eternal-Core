// Now Playing's quick settings (Core 2.1.0, board T20Widgets row 3; his 21 Dec notes: "The performance widget is having its
// options moved into this widget instead"). Every one is a value button: it shows what's set and A moves it to the next
// choice (Left and Right step the ones that are a level). Only the UI moved: the overlay (perf_overlay.rs, presentmon.rs),
// OptiScaler and Lossless Scaling keep their engines, and every setting keeps the key the Performance widget used
// (corePerformancePinned, corePerfOverlay, coreOptiGames, coreLosslessChoices, losslessGames).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { reportProblem, settingNotSaved } from "../notices/problem";
import type { Game } from "../../types";
import { useRadeonControls } from "../../components/amdControls";
import { core } from "../coreApi";
import { setEternal, useEternal } from "../settings";
import { useLossless } from "../lossless/state";
import { setCoreGameSettings, setGamePrefs, useCoreGameSettings, useGamePref } from "../game/prefs";
import { addOptiScaler, configureOpti, removeOptiScaler, useOptiState, writeProfile } from "../perf/menus";
import {
  COLOURS, COLOUR_NAMES, LEVEL_NAMES, LOSSLESS_DEFAULT, OPTI_DEFAULT, POSITIONS, POSITION_NAMES, STYLES, STYLE_NAMES,
  chooseOverlayLevel, lastOverlayLevel, saveLosslessChoice, saveOptiChoice, setOverlayLook, useLosslessChoice, useOptiChoice, useOverlayChoice, useOverlayLook,
  type LosslessChoice, type OptiChoice,
} from "../perf/state";
import { gameForProgram } from "../media/mixerApps";
import type { MixerApp } from "./audio";
import { ICONS } from "./xpanel";
import type { SheetRow } from "./options";
import { overlayStep, overlayToggle, type OverlayChoice } from "../perf/overlayRules";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed
import { useBlackFramesTile } from "../emulation/picture"; // Core 3.1.0 (emulation item 21)

export type QuickTile = {
  id: string; label: string; value: string; icon: ReactNode; disabled?: boolean; note?: string;
  press: () => void;
  /** Left and Right, for levels. */
  step?: (direction: -1 | 1) => void;
  /** 2.3.0: X on the tile opens its options sheet. */
  options?: boolean;
  /** 2.5.0: nothing to set on this PC or for this game (a dead tile), so it isn't drawn. */
  hidden?: boolean;
};

const cycle = <T,>(list: readonly T[], current: T) => list[(list.indexOf(current) + 1) % list.length];
/** Core 3.0.0 (M6): a tile choice that didn't save says which, with Try again (notices/problem.ts). */
const saveFailed = (thing: string, retry: () => unknown) => (error: unknown) => settingNotSaved(thing, retry, error, "perf");

const LS_NAMES: Record<LosslessChoice["framegen"], string> = { off: "Off", x2: "Lossless 2x", x3: "Lossless 3x", x4: "Lossless 4x", adaptive: "Adaptive" };
const LS_ORDER: LosslessChoice["framegen"][] = ["x2", "x3", "x4", "adaptive"];
const UPSCALER_NAMES: Record<OptiChoice["upscaler"], string> = { fsr4: "FSR 4", fsr31: "FSR 3.1", xess: "XeSS", dlss: "DLSS" };
const QUALITY_NAMES: Record<OptiChoice["quality"], string> = { native: "Native", quality: "Quality", balanced: "Balanced", performance: "Performance", ultra: "Ultra perf." };
const QUALITIES: OptiChoice["quality"][] = ["native", "quality", "balanced", "performance", "ultra"];
const CONTROL_NAMES = { core: "Core Control", steam: "Steam Input", direct: "Game's own" } as const;
const CONTROL_ORDER = ["core", "steam", "direct"] as const;
const HDR_ORDER = [undefined, "on", "off"] as const;
/** 2.2.0: what Skip launchers can't skip, said wherever the switch is (launch_skip.rs never skips these). */
export const SKIP_NOTE = "Can't skip EA app, Ubisoft Connect, Rockstar or Battle.net: they check you own the game, so they wait under Warp";

/** The game's own sound in the mixer: its rows and their level (read here, since over a game Core's own page is hidden). */
function useGameVolume(game: Game) {
  const games = useStore((state) => state.games);
  const running = useStore((state) => state.running);
  const [rows, setRows] = useState<MixerApp[] | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    let live = true;
    const read = () => {
      if (busy.current) return;
      void core<MixerApp[]>("mixer_apps").then((list) => { if (live && !busy.current) setRows(list); }, () => { if (live) setRows([]); });
    };
    read();
    const timer = window.setInterval(read, 3000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  const mine = (rows ?? []).filter((row) => gameForProgram(row, games, running)?.id === game.id);
  const level = mine.length ? Math.round(Math.max(...mine.map((row) => row.muted ? 0 : row.level))) : null;
  const set = (next: number) => {
    const value = Math.max(0, Math.min(100, Math.round(next)));
    if (!mine.length) return;
    busy.current = true;
    setRows((list) => list?.map((row) => mine.includes(row) ? { ...row, level: value, muted: false } : row) ?? null);
    void Promise.all(mine.map((row) => core("mixer_set", { pids: row.pids, level: value })))
      .catch((error) => reportProblem({ area: "perf", what: t("The game's volume didn't change"), why: t("Windows' mixer didn't take it"),
        action: { label: t("Try again"), run: () => set(value) }, error }))
      .finally(() => { busy.current = false; });
  };
  return { level, set, reading: rows === null };
}

export function useNowPlayingTiles(game: Game): QuickTile[] {
  const choice = useOverlayChoice();
  const lossless = useLossless((state) => state.installed);
  const losslessGames = useEternal("losslessGames");
  const losslessChoice = useLosslessChoice(game.id);
  const opti = useOptiState(game);
  const optiChoice = useOptiChoice(game.id);
  const prefs = useCoreGameSettings(game.id);
  const controlGames = useEternal("controlGames");
  const radeon = useRadeonControls(true);
  const volume = useGameVolume(game);
  const skipLaunchers = useGamePref("skipLaunchers");
  const blackFramesTile = useBlackFramesTile(game); // Core 3.1.0: emulated games in RetroArch, DuckStation (PS2/PS3 trial)

  // FPS overlay. 2.3.0: one switch (overlayRules.ts): the tile reads what the overlay really shows, and its Off turns it off
  // for the game in front too. X on the tile opens its options (levels, corner, look, colour). 2.5.0 (his 2.4.0 tour: three
  // flashes over the game to reach Off): A toggles Off and the last level; L2/R2 step the level, and while it's Off they
  // only change the level it comes back at, so nothing flashes over the game.
  const overlay: QuickTile = {
    id: "overlay", label: "FPS overlay", icon: ICONS.gauge, value: t(choice === "off" ? "Off" : LEVEL_NAMES[choice]),
    options: true,
    press: () => chooseOverlayLevel(overlayToggle(choice, lastOverlayLevel())),
    step: (direction) => {
      const next = overlayStep(choice === "off" ? lastOverlayLevel() : choice, direction);
      if (!next) return;
      if (choice === "off") setOverlayLook("level", next); else chooseOverlayLevel(next);
    },
  };

  // Frame generation: Lossless Scaling's profile for this game (Off takes the game off Lossless Scaling's list).
  const lsOn = losslessGames.includes(game.id);
  const lsMode = lsOn ? losslessChoice.framegen : "off";
  const frameGen: QuickTile = {
    id: "framegen", label: "Frame generation", icon: ICONS.layers, disabled: !lossless,
    value: !lossless ? t("Not installed") : t(LS_NAMES[lsMode]),
    note: !lossless ? t("Lossless Scaling isn't installed") : undefined,
    press: () => {
      if (!lossless) return;
      const next = lsMode === "off" ? LS_ORDER[0] : LS_ORDER[LS_ORDER.indexOf(lsMode) + 1];
      if (!next) { void setEternal({ losslessGames: losslessGames.filter((id) => id !== game.id) }); return; }
      const choice: LosslessChoice = { ...LOSSLESS_DEFAULT, ...losslessChoice, framegen: next };
      if (!lsOn) void setEternal({ losslessGames: [...losslessGames, game.id] });
      const save = (): Promise<unknown> => saveLosslessChoice(game.id, choice).catch(saveFailed("Lossless Scaling", () => save()));
      void save();
      void writeProfile(game, choice, true);
    },
  };

  // Upscaling: OptiScaler in the game's folder, and which upscaler it asks for. Off takes its files out again.
  const state = opti.state;
  const upscalers: OptiChoice["upscaler"][] = state?.gpu.fsr4 ? ["fsr4", "fsr31", "xess", "dlss"] : ["fsr31", "xess", "dlss"];
  const optiBlocked = !state || !!state.antiCheat || !state.supported;
  const upscaling: QuickTile = {
    id: "upscaling", label: "Upscaling", icon: ICONS.spark, disabled: optiBlocked,
    value: !state ? "…" : state.antiCheat ? t("Blocked") : !state.supported ? t("Not available") : !state.installed ? t("Off") : `OptiScaler ${UPSCALER_NAMES[optiChoice.upscaler]}`,
    note: state?.antiCheat ? t("Off: {name}", { name: state.antiCheat }) : undefined,
    press: () => {
      if (optiBlocked || !state) return;
      if (!state.installed) {
        const choice = { ...OPTI_DEFAULT, ...optiChoice, upscaler: upscalers[0] };
        const add = (): Promise<unknown> => addOptiScaler(game, choice).then((next) => opti.setState(next), (error) => reportProblem({ area: "perf",
          what: t("OptiScaler wasn't added to {game}", { game: game.name }), action: { label: t("Try again"), run: add }, error }));
        void add();
        return;
      }
      const next = upscalers[upscalers.indexOf(optiChoice.upscaler) + 1];
      if (!next) {
        const remove = (): Promise<unknown> => removeOptiScaler(game).then((after) => opti.setState(after), (error) => reportProblem({ area: "perf",
          what: t("OptiScaler wasn't taken out of {game}", { game: game.name }), action: { label: t("Try again"), run: remove }, error }));
        void remove();
        return;
      }
      const choice = { ...optiChoice, upscaler: next };
      const save = (): Promise<unknown> => saveOptiChoice(game.id, choice).catch(saveFailed("OptiScaler", () => save()));
      void save();
      void configureOpti(game, choice).catch(quiet("perf", "OptiScaler's settings weren't written to the game"));
    },
  };
  const quality: QuickTile = {
    id: "quality", label: "Upscaling quality", icon: ICONS.scale, disabled: !state?.installed, hidden: !state?.installed,
    value: state?.installed ? t(QUALITY_NAMES[optiChoice.quality]) : "–",
    press: () => {
      if (!state?.installed) return;
      const choice = { ...optiChoice, quality: cycle(QUALITIES, optiChoice.quality) };
      const save = (): Promise<unknown> => saveOptiChoice(game.id, choice).catch(saveFailed("OptiScaler", () => save()));
      void save();
      void configureOpti(game, choice).catch(quiet("perf", "OptiScaler's settings weren't written to the game"));
    },
  };

  // Frame-rate limit: Radeon Chill's maximum where AMD's driver offers it (every game); nothing else caps a game yet.
  const chill = radeon.find((control) => control.id === "amd:chill");
  const chillMax = radeon.find((control) => control.id === "amd:chill_max");
  const capOn = chill?.kind === "toggle" && chill.value;
  const limit: QuickTile = chill?.kind === "toggle" && chillMax?.kind === "slider" ? {
    id: "limit", label: "Frame-rate limit", icon: ICONS.cap,
    value: capOn ? chillMax.scale.text(chillMax.value) : t("Off"), note: t("Radeon Chill, for every game"),
    press: () => chill.set(!chill.value), step: (direction) => { if (capOn) chillMax.adjust(direction); },
  } : { id: "limit", label: "Frame-rate limit", icon: ICONS.cap, value: t("Not yet"), disabled: true, hidden: true,
    note: t("Core can't cap a game's frame rate on this PC yet"), press: () => {} };

  // HDR while this game runs (Game settings' own choice; it takes effect at the game's next start).
  const hdr: QuickTile = {
    id: "hdr", label: "HDR", icon: ICONS.sun, value: t(prefs.hdr === "on" ? "On" : prefs.hdr === "off" ? "Off" : "As Windows has it"),
    note: t("From the game's next start"),
    press: () => {
      const hdr = cycle(HDR_ORDER, prefs.hdr);
      const save = (): Promise<unknown> => setCoreGameSettings(game.id, { hdr }).catch(saveFailed("HDR", () => save()));
      void save();
    },
  };

  // Core Control: how this game reads the controller (from its next start).
  const mode = controlGames[game.id] ?? "core";
  const control: QuickTile = {
    id: "control", label: "Core Control", icon: ICONS.pad, value: t(CONTROL_NAMES[mode]), note: t("From the game's next start"),
    press: () => void setEternal({ controlGames: { ...controlGames, [game.id]: cycle(CONTROL_ORDER, mode) } }),
  };

  // The game's own volume in the mixer.
  const levels = [100, 75, 50, 25];
  const gameVolume: QuickTile = {
    id: "volume", label: "Game volume", icon: ICONS.speaker, disabled: volume.level == null,
    value: volume.level == null ? (volume.reading ? "…" : t("Silent")) : `${volume.level}%`,
    press: () => { if (volume.level != null) volume.set(levels.find((level) => level < volume.level!) ?? 100); },
    step: (direction) => { if (volume.level != null) volume.set(volume.level + direction * 5); },
  };

  // 2.2.0 (his 2.0.0 and 2.1.0 tours, "In game"): Settings › Library's skip launchers switch, here too (one setting).
  const skip: QuickTile = {
    id: "skip", label: "Skip launchers", icon: ICONS.skip, value: t(skipLaunchers ? "On" : "Off"), note: t(SKIP_NOTE),
    press: () => {
      const next = !skipLaunchers;
      const save = (): Promise<unknown> => setGamePrefs({ skipLaunchers: next }).catch(saveFailed("Skip launchers", () => save()));
      void save();
    },
  };

  // 2.3.0 (T22QuickResume): nine tiles, 3 × 3, that fit; the overlay's corner, look and colour moved into its X sheet.
  // 2.5.0 (his 2.4.0 tour, own review): a tile that can only say "Not yet" or a dash is left out and the grid closes up:
  // Upscaling quality only while OptiScaler is in the game's folder, Frame-rate limit only where Radeon Chill is offered.
  // Core 3.1.0 (item 21): an emulated game's Black frames tile sits where Upscaling sits for PC games; only one of black frames
  // and frame generation runs, so each tile says so while the other is on.
  const blackFrames: QuickTile | null = blackFramesTile && { ...blackFramesTile, icon: ICONS.tv };
  if (blackFramesTile?.on && lsMode === "off") frameGen.note = t("Black frames are on for this game; frame generation turns them off");
  return shownTiles([overlay, frameGen, blackFrames ?? upscaling, quality, limit, hdr, control, gameVolume, skip]);
}

/** The tiles worth showing: those that can only say "Not yet" or a dash are left out (their `hidden`). */
export const shownTiles = (tiles: QuickTile[]) => tiles.filter((tile) => !tile.hidden);

/** The FPS overlay's options (X on its tile, T22QuickResume): the levels as a list where moving only moves the focus and
 *  A picks one, so a trip past Full to Off never turns it back on; then Corner, Look and Colour. */
export function useOverlaySheetRows(): SheetRow[] {
  const choice = useOverlayChoice();
  const look = useOverlayLook();
  const levels: { level: OverlayChoice; title: string; sub: string }[] = [
    { level: "off", title: "Off", sub: "Nothing on screen" },
    { level: "fps", title: "FPS only", sub: "One small number" },
    { level: "graph", title: "FPS and frame time", sub: "With a frame-time line" },
    ...(choice === "compact" ? [{ level: "compact" as const, title: "FPS, CPU and GPU", sub: "Two figures more" }] : []),
    { level: "full", title: "Full", sub: "CPU, GPU, memory and frame time" },
  ];
  return [
    ...levels.map((row): SheetRow => ({ id: `level:${row.level}`, title: t(row.title), sub: t(row.sub), chosen: row.level === choice,
      press: () => { if (row.level !== choice) chooseOverlayLevel(row.level); } })),
    { id: "corner", title: t("Corner"), icon: ICONS.corner, value: t(POSITION_NAMES[look.position]), press: () => setOverlayLook("position", cycle(POSITIONS, look.position)) },
    { id: "look", title: t("Look"), icon: ICONS.eye, value: t(STYLE_NAMES[look.style]), press: () => setOverlayLook("style", cycle(STYLES, look.style)) },
    { id: "colour", title: t("Colour"), icon: ICONS.palette, value: t(COLOUR_NAMES[look.colour]), press: () => setOverlayLook("colour", cycle(COLOURS, look.colour)) },
  ];
}
