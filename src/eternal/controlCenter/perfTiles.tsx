// Now Playing's quick settings (Core 2.1.0, board T20Widgets row 3; his 21 Dec notes: "The performance widget is having its
// options moved into this widget instead"). Every one is a value button: it shows what's set and A moves it to the next
// choice (Left and Right step the ones that are a level). Only the UI moved: the overlay (perf_overlay.rs, presentmon.rs),
// OptiScaler and Lossless Scaling keep their engines, and every setting keeps the key the Performance widget used
// (corePerformancePinned, corePerfOverlay, coreOptiGames, coreLosslessChoices, losslessGames).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { patchAster } from "../../aster";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { useRadeonControls } from "../../components/amdControls";
import { core } from "../coreApi";
import { setEternal, useEternal } from "../settings";
import { useLossless } from "../lossless/state";
import { setCoreGameSettings, useCoreGameSettings } from "../game/prefs";
import { addOptiScaler, configureOpti, removeOptiScaler, useOptiState, writeProfile } from "../perf/menus";
import {
  COLOURS, COLOUR_NAMES, LEVELS, LEVEL_NAMES, LOSSLESS_DEFAULT, OPTI_DEFAULT, POSITIONS, POSITION_NAMES, STYLES, STYLE_NAMES,
  saveLosslessChoice, saveOptiChoice, setOverlayLook, useLosslessChoice, useOptiChoice, useOverlayLook,
  type LosslessChoice, type OptiChoice,
} from "../perf/state";
import { gameForProgram } from "../media/mixerApps";
import type { MixerApp } from "./audio";
import { ICONS } from "./xpanel";

export type QuickTile = {
  id: string; label: string; value: string; icon: ReactNode; disabled?: boolean; note?: string;
  press: () => void;
  /** Left and Right, for levels. */
  step?: (direction: -1 | 1) => void;
};

const cycle = <T,>(list: readonly T[], current: T) => list[(list.indexOf(current) + 1) % list.length];
const saveFailed = () => toast(t("Could not save settings"), "warn");

const LS_NAMES: Record<LosslessChoice["framegen"], string> = { off: "Off", x2: "Lossless 2x", x3: "Lossless 3x", x4: "Lossless 4x", adaptive: "Adaptive" };
const LS_ORDER: LosslessChoice["framegen"][] = ["x2", "x3", "x4", "adaptive"];
const UPSCALER_NAMES: Record<OptiChoice["upscaler"], string> = { fsr4: "FSR 4", fsr31: "FSR 3.1", xess: "XeSS", dlss: "DLSS" };
const QUALITY_NAMES: Record<OptiChoice["quality"], string> = { native: "Native", quality: "Quality", balanced: "Balanced", performance: "Performance", ultra: "Ultra perf." };
const QUALITIES: OptiChoice["quality"][] = ["native", "quality", "balanced", "performance", "ultra"];
const CONTROL_NAMES = { core: "Core Control", steam: "Steam Input", direct: "Game's own" } as const;
const CONTROL_ORDER = ["core", "steam", "direct"] as const;
const HDR_ORDER = [undefined, "on", "off"] as const;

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
    void Promise.all(mine.map((row) => core("mixer_set", { pids: row.pids, level: value }))).catch((error) => toast(String(error), "warn"))
      .finally(() => { busy.current = false; });
  };
  return { level, set, reading: rows === null };
}

export function useNowPlayingTiles(game: Game): QuickTile[] {
  const pinned = useStore((state) => !!state.settings?.aster?.corePerformancePinned);
  const look = useOverlayLook();
  const lossless = useLossless((state) => state.installed);
  const losslessGames = useEternal("losslessGames");
  const losslessChoice = useLosslessChoice(game.id);
  const opti = useOptiState(game);
  const optiChoice = useOptiChoice(game.id);
  const prefs = useCoreGameSettings(game.id);
  const controlGames = useEternal("controlGames");
  const radeon = useRadeonControls(true);
  const volume = useGameVolume(game);

  // FPS overlay: Off, then the four levels (Select's pin and the level, as the Performance widget kept them).
  const overlay: QuickTile = {
    id: "overlay", label: "FPS overlay", icon: ICONS.gauge, value: t(pinned ? LEVEL_NAMES[look.level] : "Off"),
    press: () => {
      if (!pinned) { setOverlayLook("level", LEVELS[0]); void patchAster({ corePerformancePinned: true }).catch(saveFailed); return; }
      const next = LEVELS[LEVELS.indexOf(look.level) + 1];
      if (next) setOverlayLook("level", next);
      else void patchAster({ corePerformancePinned: false }).catch(saveFailed);
    },
  };
  const position: QuickTile = { id: "position", label: "Overlay position", icon: ICONS.corner, value: t(POSITION_NAMES[look.position]),
    press: () => setOverlayLook("position", cycle(POSITIONS, look.position)) };
  const style: QuickTile = { id: "look", label: "Overlay look", icon: ICONS.eye, value: t(STYLE_NAMES[look.style]),
    press: () => setOverlayLook("style", cycle(STYLES, look.style)) };
  const colour: QuickTile = { id: "colour", label: "Overlay colour", icon: ICONS.palette, value: t(COLOUR_NAMES[look.colour]),
    press: () => setOverlayLook("colour", cycle(COLOURS, look.colour)) };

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
      void saveLosslessChoice(game.id, choice).catch(saveFailed);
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
        void addOptiScaler(game, choice).then((next) => opti.setState(next), (error) => toast(String(error), "warn"));
        return;
      }
      const next = upscalers[upscalers.indexOf(optiChoice.upscaler) + 1];
      if (!next) { void removeOptiScaler(game).then((after) => opti.setState(after), (error) => toast(String(error), "warn")); return; }
      const choice = { ...optiChoice, upscaler: next };
      void saveOptiChoice(game.id, choice).catch(saveFailed);
      void configureOpti(game, choice).catch(() => {});
    },
  };
  const quality: QuickTile = {
    id: "quality", label: "Upscaling quality", icon: ICONS.scale, disabled: !state?.installed,
    value: state?.installed ? t(QUALITY_NAMES[optiChoice.quality]) : "–",
    press: () => {
      if (!state?.installed) return;
      const choice = { ...optiChoice, quality: cycle(QUALITIES, optiChoice.quality) };
      void saveOptiChoice(game.id, choice).catch(saveFailed);
      void configureOpti(game, choice).catch(() => {});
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
  } : { id: "limit", label: "Frame-rate limit", icon: ICONS.cap, value: t("Not yet"), disabled: true,
    note: t("Core can't cap a game's frame rate on this PC yet"), press: () => {} };

  // HDR while this game runs (Game settings' own choice; it takes effect at the game's next start).
  const hdr: QuickTile = {
    id: "hdr", label: "HDR", icon: ICONS.sun, value: t(prefs.hdr === "on" ? "On" : prefs.hdr === "off" ? "Off" : "As Windows has it"),
    note: t("From the game's next start"),
    press: () => void setCoreGameSettings(game.id, { hdr: cycle(HDR_ORDER, prefs.hdr) }).catch(saveFailed),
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

  return [overlay, position, style, colour, frameGen, upscaling, quality, limit, hdr, control, gameVolume];
}
