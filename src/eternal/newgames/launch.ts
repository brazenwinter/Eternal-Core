// Core 3.4.0: what Play does for two kinds of game, called once from store.ts launchSelected (src/store.ts, one line).
// - PC ports of classic games (drawing 5, board M33Ports): a ROM game with a native PC version plays what he picked under
//   Options › Launch with: the port, or his emulator. Play remembers; the emulator is always one press away. A port in the
//   library is launched as that game; one only in the Start menu opens its shortcut. The port is linked to the original's
//   RetroAchievements list (drawing 6), so its unlocks show on the page and as pop-ups, unless the port shows its own.
// - VR games (drawing 8, board M33Frame): Play on a VR game starts SteamVR when it isn't running, and the TV shows "Put on
//   your Steam Frame" until the headset answers; then the TV rests while he plays. A game that does both remembers VR or TV.
import { create } from "zustand";
import { achievementLinks, setRetroGame } from "../../achievementLinks";
import { api, isTauri } from "../../api";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { isVrGame, isVrOnlyGame } from "../vr";
import { portLink, portOpen, portShortcuts, vrStart, type PortFinds } from "./api";
import { useNewGames } from "./follows";
import { PORTS, playChoice, portOfGame, portsForRom, vrChoice, type Port } from "./rules";

// ---- PC ports -------------------------------------------------------------------------------------------------------------

const isRom = (game: Game) => !!game.emulationPlatform || (game.source === "custom" && game.sourceId.startsWith("emu-"));

/** The ports of his that are in the library, by port id (the first game found for each). */
export function libraryPorts(games: readonly Game[] = useStore.getState().games): Map<string, Game> {
  const out = new Map<string, Game>();
  for (const game of games) {
    if (isRom(game) || game.kind === "app") continue;
    const port = portOfGame({ name: game.name, exe: game.source === "custom" ? game.sourceId : null });
    if (port && !out.has(port.id)) out.set(port.id, game);
  }
  return out;
}

export const usePortFinds = create<{ finds: PortFinds; at: number }>(() => ({ finds: { launcher: null, ports: [] }, at: 0 }));

/** Looks in the Start menu for RecompLauncher and the known ports (at most once every 10 minutes). */
export async function refreshPortFinds(): Promise<PortFinds> {
  const state = usePortFinds.getState();
  if (state.at && Date.now() - state.at < 10 * 60_000) return state.finds;
  const finds = await portShortcuts(PORTS.flatMap((port) => [port.name, ...port.names.filter((word) => word.length > 4)])).catch(() => state.finds);
  usePortFinds.setState({ finds, at: Date.now() });
  return finds;
}

/** A port's shortcut in the Start menu, when it isn't in the library. */
export function portShortcut(port: Port, finds: PortFinds = usePortFinds.getState().finds): string | null {
  return finds.ports.find(([word]) => word === port.name || port.names.includes(word))?.[1] ?? null;
}

/** For a ROM game: its ports, which of them he has, and what Play starts now. */
export function portsOf(game: Game) {
  const ports = portsForRom({ name: game.name, console: game.emulationPlatform ?? null });
  const inLibrary = libraryPorts();
  const finds = usePortFinds.getState().finds;
  const installed = ports.filter((port) => inLibrary.has(port.id) || portShortcut(port, finds)).map((port) => port.id);
  const choice = playChoice(useNewGames.getState().portChoice[game.id], installed);
  return { ports, installed, choice, inLibrary, finds };
}

/** Links a port to the original game's RetroAchievements list (the ROM's own id), and tells Rust whether to show pop-ups. */
async function linkPort(rom: Game, port: Port, portGame: Game) {
  if (!isTauri) return;
  await portLink(portGame.id, port.console, port.ownPopups).catch(() => {});
  if (!port.achievements) return;
  try {
    const [original, mine] = await Promise.all([achievementLinks(rom.id), achievementLinks(portGame.id)]);
    if (original.retroGame && mine.retroGame !== original.retroGame) {
      await setRetroGame(portGame.id, original.retroGame);
      api.log("info", `[core:newgames] port ${port.id}: linked to RetroAchievements game ${original.retroGame} (${rom.name})`);
    }
  } catch (error) {
    api.log("info", `[core:newgames] port ${port.id}: RetroAchievements not linked (${String(error)})`);
  }
}

// ---- VR -------------------------------------------------------------------------------------------------------------------

export type FrameState = { gameId: string | null; name: string; started: number; art: string[] };
export const useFrame = create<FrameState>(() => ({ gameId: null, name: "", started: 0, art: [] }));
export const endFrame = () => useFrame.setState({ gameId: null, name: "", started: 0, art: [] });

/** VR or TV for a game, as Play will run it. */
export function vrPlay(game: Game): "vr" | "tv" | null {
  if (!isVrGame(game)) return null;
  return vrChoice(isVrOnlyGame(game), useNewGames.getState().vrChoice[game.id]);
}

// ---- The one hook -----------------------------------------------------------------------------------------------------------

/**
 * What Play launches for this game: the game itself, the PC port he chose for a ROM, or nothing (null) when Core already
 * opened a port's Start menu shortcut. A VR game in VR starts SteamVR first and shows the hand-over.
 */
export async function coreLaunchRoute(game: Game): Promise<Game | null> {
  if (isRom(game)) {
    const { ports, choice, inLibrary } = portsOf(game);
    const port = ports.find((entry) => entry.id === choice);
    if (port) {
      const portGame = inLibrary.get(port.id);
      if (portGame) {
        api.log("info", `[core:newgames] play ${game.name}: the PC port ${port.name}`);
        await linkPort(game, port, portGame);
        return portGame;
      }
      const shortcut = portShortcut(port);
      if (shortcut) {
        api.log("info", `[core:newgames] play ${game.name}: the PC port ${port.name}, from its Start menu shortcut`);
        await portOpen(shortcut).catch((error) => api.log("warn", `[core:newgames] port shortcut didn't open: ${String(error)}`));
        return null;
      }
    }
    return game;
  }
  if (vrPlay(game) === "vr") {
    api.log("info", `[core:newgames] play ${game.name} in the headset`);
    useFrame.setState({ gameId: game.id, name: game.name, started: Date.now(), art: game.art.hero.length ? game.art.hero : game.art.cover });
    await vrStart().catch((error) => api.log("warn", `[core:newgames] SteamVR didn't start: ${String(error)}`));
  }
  return game;
}
