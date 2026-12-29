// Core 1.4.0: the game page's own preferences, kept beside Core's others under settings.aster.eternal (free JSON,
// no Rust change). Kept in this file rather than settings.ts so the game page's keys stay in one place.
import { useStore } from "../../store";
import { setEternal, type EternalSettings } from "../settings";

/** One game's settings page (Options › Game settings). Missing means "as the game has it". */
export type CoreGameSettings = {
  // OptiScaler and the performance overlay aren't kept here: the Control Center's own settings are the one
  // place for both (settings.aster.coreOptiGames and corePerfOverlay.games, src/eternal/perf/state.ts), since
  // it applies them; the Game settings page reads and writes those.
  /** Frame limit in frames per second; 0 or missing: no limit. Core 3.4.0: applied through Radeon Chill while the game is in
   *  front, put back when it closes (perf/frameLimit.ts). */
  frameLimit?: number;
  /** Core 3.4.0 (board M34Frames): leave room for Lossless Scaling: while it makes frames for this game, Core lowers the limit
   *  a little at a time while the card is full, then stops. His switch, off at first. */
  frameRoom?: boolean;
  /** Windows HDR while this game runs: on, off, or as Windows has it. */
  hdr?: "on" | "off";
  /** Skip a launcher that is only a menu, where Core knows how (src-tauri/src/eternal/launch_skip.rs). Missing: on. */
  skipLauncher?: boolean;
  /** Core 3.3.0: when its files were last checked, and whether all were right (downloads/queue.ts). */
  filesChecked?: { at: number; ok: boolean };
};

export interface GamePrefs {
  /** Games marked complete by hand (game id → the day, "YYYY-MM-DD"): the Complete tab counts them too. */
  completed?: Record<string, string>;
  /** Per-game settings, by game id. */
  gameSettings?: Record<string, CoreGameSettings>;
  /** Skip launchers that are only a menu, for every game (each game can still say no). */
  skipLaunchers?: boolean;
  /** Take a save state before a manual close of an emulator that supports it. */
  saveBeforeClose?: boolean;
  /** Emulation box art: Core's banner over clean art (option 2, Vonn's pick) or the box scans as they are. */
  boxArtStyle?: "clean" | "scan";
  /** The one region every box scan comes from. */
  boxArtRegion?: "na" | "eu" | "jp" | "world";
  /** RomM server tiles: the cover picked in the artwork picker, by "console|title key" (carried over on install). */
  rommPickedArt?: Record<string, string>;
}

export const GAME_PREF_DEFAULTS: Required<GamePrefs> = {
  completed: {},
  gameSettings: {},
  skipLaunchers: true,
  saveBeforeClose: true,
  boxArtStyle: "clean",
  boxArtRegion: "na",
  rommPickedArt: {},
};

type Saved = Partial<GamePrefs>;
const saved = (): Saved => (useStore.getState().settings?.aster?.eternal ?? {}) as Saved;

export function gamePref<K extends keyof GamePrefs>(key: K): Required<GamePrefs>[K] {
  return (saved()[key] ?? GAME_PREF_DEFAULTS[key]) as Required<GamePrefs>[K];
}

export function useGamePref<K extends keyof GamePrefs>(key: K): Required<GamePrefs>[K] {
  return useStore((s) => ((s.settings?.aster?.eternal ?? {}) as Saved)[key] ?? GAME_PREF_DEFAULTS[key]) as Required<GamePrefs>[K];
}

export function setGamePrefs(change: Partial<GamePrefs>) {
  return setEternal(change as Partial<EternalSettings>);
}

const EMPTY: CoreGameSettings = {};

/** One game's settings, as saved. */
export function useCoreGameSettings(id: string | null | undefined): CoreGameSettings {
  return useStore((s) => (id && ((s.settings?.aster?.eternal ?? {}) as Saved).gameSettings?.[id]) || EMPTY);
}

export function coreGameSettings(id: string): CoreGameSettings {
  return gamePref("gameSettings")[id] ?? EMPTY;
}

/** Changes one game's settings; `undefined` values go back to the game's own. */
export function setCoreGameSettings(id: string, change: Partial<CoreGameSettings>) {
  const all = gamePref("gameSettings");
  const next: CoreGameSettings = { ...all[id], ...change };
  for (const key of Object.keys(next) as (keyof CoreGameSettings)[]) if (next[key] === undefined) delete next[key];
  const rest = { ...all };
  if (Object.keys(next).length) rest[id] = next; else delete rest[id];
  return setGamePrefs({ gameSettings: rest });
}
