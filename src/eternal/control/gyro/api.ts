// Core 3.0.0's part of Core Control (boards M3Gyro to M3Jarvis): the shapes Rust keeps in a profile for the gyro, the trackpads,
// the kinds of press and the button sets, and the calls for calibrating, Steam layouts, profile files and the windows over a game.
// Rust: src-tauri/src/eternal/control/{gyro,trackpad,press,sets,layouts,hud}.rs. Bindings are Core Control's usual short strings.
import { core } from "../../coreApi";
import type { Kind, LivePad, Profile } from "../api";

export type GyroTune = {
  mode: "off" | "mouse" | "stick" | "flick";
  when: "always" | "lt_half" | "touch" | "grip";
  sensitivity: number; vertical: number; smoothing: "off" | "light" | "medium" | "strong"; invertY: boolean;
  /** The game's one full turn in mouse counts (flick stick's Match your game). */
  turn: number; stickTo: "rs" | "ls";
};
export type RadialPick = { name: string; icon: string; binding: string };
export type PadMode = "none" | "trackball" | "flick" | "joystick" | "radial" | "dpad" | "scroll";
export type PadTune = {
  mode: PadMode; speed: number; roll: "off" | "short" | "medium" | "long"; ticks: "off" | "light" | "strong"; touch: string;
  gyroTouch: boolean; stickTo: "ls" | "rs"; ways: number; byTouch: boolean; picks: RadialPick[]; pickWith: "release" | "press"; split: boolean;
};
export type Presses = { long: string; double: string; with: string; withBinding: string; down: string; up: string };
export type ButtonSet = {
  name: string; icon: string; switch: string; hold: boolean;
  bindings: Record<string, string>; sticks: Record<string, unknown>; triggers: Record<string, unknown>;
  gyro: GyroTune | null; pads: Record<string, PadTune>; presses: Record<string, Presses>;
};
/** A profile as 3.0.0 keeps it (older files lack these, Rust fills them in). */
export type ProfileM3 = Profile & {
  gyro?: GyroTune; pads?: Record<string, PadTune>; presses?: Record<string, Presses>; sets?: ButtonSet[];
  rumble: Profile["rumble"] & { feel?: "sent" | "crisp" | "soft" };
};

export type Finger = { down: boolean; x: number; y: number; pressure: number };
export type Motion = { gyro: [number, number, number] | null; accel: [number, number, number] | null; pads: number; touch: [Finger, Finger]; grip: boolean | null };
export type LivePadM3 = LivePad & { motion?: Motion };

export type GyroLive = { turning: number; upDown: number; still: boolean; calibrated: boolean };
export type Calibration = { phase: "waiting" } | { phase: "holding"; progress: number } | { phase: "done" } | { phase: "moved" } | { phase: "noGyro" };
export type GyroPage = { live: GyroLive | null; calibration: Calibration | null };

export const gyroCalibrate = (key: string) => core<void>("control_gyro_calibrate", { key });
export const gyroState = (key: string) => core<GyroPage>("control_gyro_state", { key });
export const flickTest = (turn: number) => core<void>("control_flick_test", { turn });

export type SteamLayout = {
  id: string; appid: number | null; folder: string; title: string; changed: number | null;
  /** fits, steam (stays with Steam), or "N left out". */
  status: string; came: number; total: number; rows: [string, string][]; leftOut: [string, string][];
};
export const steamLayouts = (kind: Kind) => core<SteamLayout[]>("control_steam_layouts", { kind });
export const steamLayoutUse = (id: string, kind: Kind, game: string | null, gameName: string | null) =>
  core<Profile>("control_steam_layout_use", { id, kind, game, gameName });

export type Place = { id: string; label: string; sub: string; usb: boolean };
export type ProfileFileEntry = { place: string; file: string; usable: boolean; name: string; madeFor: string; note: string };
export const profilePlaces = () => core<Place[]>("control_profile_places");
export const profileExport = (id: string, place: string) => core<string>("control_profile_export", { id, place });
export const profileFiles = (kind: Kind) => core<ProfileFileEntry[]>("control_profile_files", { kind });
export const profileImport = (place: string, file: string, kind: Kind) => core<Profile>("control_profile_import", { place, file, kind });

export type JarvisView = { phase: string; words: string; answer: string; note: string | null; from: string | null;
  /** 3.2.0 (M32Natural): the follow-up's ring: when the mic opened (epoch ms; 0 while it opens), null without one; `burst`: he answered. */
  ringAt?: number | null; burst?: boolean;
  /** Core 3.2.0 (M32Party, M32Reply): the party line or a spoken reply over the game (party/hudView.ts). */
  extra?: import("../../party/hudView").HudExtra | null };
export const hudJarvis = (view: JarvisView) => core<void>("control_hud_jarvis", { view });
