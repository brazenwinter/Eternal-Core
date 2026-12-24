// Core Control's calls to Rust (src-tauri/src/eternal/control) and the shapes they answer with. Bindings are the
// same short strings in both: `pad:a`, `pad:lt`, `stick:ls_up`, `key:<vk>`, `mouse:left|right|middle|x1|x2|wheel_up|wheel_down`,
// `core:panel|switcher|screenshot|record` (2.5.0), `none`.
import { create } from "zustand";
import { isTauri } from "../../api";
import type { Game } from "../../types";
import { core } from "../coreApi";

export type Kind = "dualsense" | "xbox" | "steam" | "steam2026" | "pro3" | "arcade" | "n64" | "gamecube" | "wiimote" | "guitar" | "generic";
export type Mode = "core" | "steam" | "direct";

export type StickTune = { curve: "linear" | "precise" | "fast" | "custom"; exponent: number; inner: number; outer: number; anti: number;
  square: boolean; mode: "stick" | "mouse" | "dpad" | "none"; to: "ls" | "rs" | ""; speed: number; invertY: boolean };
export type TriggerTune = { deadzone: number; softPull: number; clickPoint: number; click: string; hair: boolean; asButton: boolean };
export type Profile = {
  version: number; id: string; name: string; kind: Kind; game: string | null; gameName: string | null;
  bindings: Record<string, string>; turbo: Record<string, number>; shift: { button: string; bindings: Record<string, string> };
  sticks: Record<string, StickTune>; triggers: Record<string, TriggerTune>; socd: "" | "neutral" | "last" | "left";
  rumble: { strength: number; low: boolean; high: boolean }; dualsense: { lt: string; rt: string };
};
export type LivePad = { key: string; id: number; player: number; kind: Kind; name: string; vendor: number; product: number; buttons: number; axes: number[] };
export type ControlState = {
  driver: "vibeshine" | "vigem" | null; vibeshine: boolean; vigem: boolean; hidhide: boolean; steamXboxOff: boolean | null;
  showAll: boolean; game: string | null; gameName: string | null; hidden: boolean; notice: string | null; pads: LivePad[];
  /** 2.5.0: HidHide refused, so the game sees the pad as it is; and the game is suspended (Quick Resume). */
  hideFailed?: boolean; suspended?: boolean;
};
export type GameMode = { mode: Mode; chosen: Mode | null; reason: string | null };

export const STICK_DEFAULT: StickTune = { curve: "linear", exponent: 1, inner: 6, outer: 98, anti: 0, square: false, mode: "stick", to: "", speed: 40, invertY: false };
export const TRIGGER_DEFAULT: TriggerTune = { deadzone: 4, softPull: 100, clickPoint: 100, click: "none", hair: false, asButton: false };

export const controlState = () => core<ControlState>("control_state");
export const controlLive = () => core<LivePad[]>("control_live");
export const controlProfiles = (kind?: Kind) => core<Profile[]>("control_profiles", { kind: kind ?? null });
export const controlProfile = (game: string | null, kind: Kind) => core<Profile>("control_profile", { game, kind });
export const saveProfile = (profile: Profile) => core<Profile>("control_profile_save", { profile });
export const newProfile = (kind: Kind, name: string, base?: string) => core<Profile>("control_profile_new", { kind, name, base: base ?? null });
export const gameProfile = (game: string, gameName: string, kind: Kind) => core<Profile>("control_game_profile", { game, gameName, kind });
export const chooseProfile = (game: string, kind: Kind, profile: string | null) => core<void>("control_profile_choose", { game, kind, profile });
export const controlGame = (game: Game) => core<GameMode>("control_game", {
  game: { id: game.id, name: game.name, source: game.source, sourceId: game.sourceId, emulationPlatform: game.emulationPlatform ?? null },
});
export const controlShowAll = (on: boolean) => core<void>("control_show_all", { on });

/** What Core Control knows now, polled while something on screen shows it. */
export const useControl = create<{ state: ControlState | null }>(() => ({ state: null }));
let watchers = 0;
let timer: ReturnType<typeof setInterval> | null = null;
async function refresh() {
  if (!isTauri) return;
  try { useControl.setState({ state: await controlState() }); } catch { /* the next tick tries again */ }
}
/** Starts polling (every 2 s) while at least one caller watches; returns the stop. */
export function watchControl(): () => void {
  watchers += 1;
  if (watchers === 1) { void refresh(); timer = setInterval(refresh, 2000); }
  return () => {
    watchers -= 1;
    if (watchers === 0 && timer) { clearInterval(timer); timer = null; }
  };
}
export const refreshControl = refresh;

/** True when Core Control can work on this PC (both drivers in place). */
export const driversReady = (state: ControlState | null) => !!state && state.hidhide && !!state.driver;
