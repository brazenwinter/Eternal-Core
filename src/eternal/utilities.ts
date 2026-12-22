// Steam software that isn't a game. Steam installs these like games, so Aster counts them as a game
// running, which blocks updating Core ("Close the game first") and holds Core's game-time behaviour
// while, say, Lossless Scaling sits in the tray. App ids from their Steam store pages.
import { useEffect, useRef } from "react";
import { api } from "../api";
import type { Game } from "../types";
import { isSteamNonGame } from "./steamTypes";

export const STEAM_UTILITIES: ReadonlySet<number> = new Set([
  993090,  // Lossless Scaling
  431960,  // Wallpaper Engine
  250820,  // SteamVR
  1905180, // OBS Studio
  365670,  // Blender
  382110,  // Virtual Desktop
  629520,  // Soundpad
]);

export const isSteamUtility = (game: Game) => game.source === "steam" && !!game.steamAppId && STEAM_UTILITIES.has(game.steamAppId);

// ---- 1.4.0: one rule for tools -------------------------------------------------------------------------------
// The owner's tour (1.3.0): Lossless Scaling and Steam still counted as "a running game" in the Core menu's Close,
// the Jarvis tab's picks, the Home rail, the green dot and the animation pause. One rule now, used everywhere:
// a tool is Steam software from the list above, Steam itself and Big Picture, or a store's launcher, wherever it is
// listed (the Library or the Apps tab). Other apps stay apps: they aren't games, and Close still offers to close
// them. Core's log says what made Close appear (QuickMenu.tsx) and which window paused the animations.

/** Launchers and Steam itself, as a library or the Apps tab may list them, by name. */
const TOOL_NAMES = /^(steam|steam big picture|big picture|steamvr|ea app|ea desktop|origin|ubisoft connect|uplay|battle\.net|rockstar games launcher|epic games launcher|epic games|gog galaxy|xbox|xbox app|lossless scaling)$/i;

/** Programs that are tools when their window is in front (the foreground check in hold.ts). */
const TOOL_EXES = new Set([
  "steam.exe", "steamwebhelper.exe", "gameoverlayui.exe", "steamservice.exe",
  "losslessscaling.exe", "lossless scaling.exe",
  "vrserver.exe", "vrmonitor.exe", "vrdashboard.exe", "vrcompositor.exe", "vrstartup.exe",
  "eadesktop.exe", "eabackgroundservice.exe", "origin.exe",
  "upc.exe", "ubisoftconnect.exe", "uplaywebcore.exe",
  "battle.net.exe", "rockstarservice.exe", "socialclubhelper.exe", "launcherpatcher.exe",
  "epicgameslauncher.exe", "galaxyclient.exe", "xboxpcapp.exe", "gamebar.exe",
  "wallpaper32.exe", "wallpaper64.exe", "obs64.exe", "soundpad.exe", "virtualdesktop.streamer.exe",
]);

/** True for Steam software, launchers and Steam itself, and (2.3.0) anything Steam's own type says isn't a game. */
export function isTool(game: Game | null | undefined): boolean {
  if (!game) return false;
  if (isSteamUtility(game)) return true;
  if (isSteamNonGame(game)) return true; // Core 2.3.0: Steam's own type (Tool, Application, …), steamTypes.ts
  return TOOL_NAMES.test(game.name.trim());
}

/** The same, for a running entry's id. Unknown ids aren't tools. */
export function isToolId(id: string, games: readonly Game[]): boolean {
  return isTool(games.find((game) => game.id === id));
}

/** A program's file name (as Windows reports the window in front) that belongs to a tool. */
export function isToolExe(name: string | null | undefined): boolean {
  return !!name && TOOL_EXES.has(name.trim().toLowerCase());
}

/** Why a running entry counts as a game, for the log: its name and source. */
export function runReason(id: string, games: readonly Game[]): string {
  const game = games.find((entry) => entry.id === id);
  return game ? `${game.name} (${game.source}${game.steamAppId ? ` ${game.steamAppId}` : ""})` : `${id} (not in the library)`;
}

/** Writes to Core's log, once per change, which running program made the Core menu offer Close. */
export function useCloseReasonLog(id: string | null, games: readonly Game[]) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (id === last.current) return;
    last.current = id;
    if (id) api.log("info", `[core] Close offered for ${runReason(id, games)}`);
  }, [id, games]);
}
