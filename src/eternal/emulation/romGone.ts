// Core 4.0.0 (Vonn, 29 Dec 2026: "Xbox 360 games are showing up as play instead of install and wont install from romm").
// His "Send new games to server" script deletes the PC copy once RomM has the game. Until the next start the library still
// said Play and the RomM tile (with Install) stayed hidden. The backend (src-tauri/src/eternal/rom_gone.rs) takes such a
// game out with the start-up prune's own rule: only a file gone while its console's folder is there (an unplugged drive
// drops nothing), hours, choices and pictures kept. Here: when it looks (a game's page, Play, Emulation, the screen back),
// and what follows (the library read again, the page moved to the server's tile, one line).

import { api, isTauri } from "../../api";
import { gameBusy } from "../../gameIdle";
import { t } from "../../i18n";
import { closeGameDetails, refreshLibrary, toast, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { refreshRommLibrary, serverTileFor } from "../romm/rommLibrary";
import { checkAllDue, goneGameIds, goneLine } from "./romGoneRules";

const emulated = (game: Game | null | undefined): game is Game =>
  !!game && game.installed && !!game.emulationPlatform && game.id.startsWith("custom:emu-");

let lastAll = 0;

async function ask(id?: string): Promise<string[]> {
  return goneGameIds(await core<string[]>("emulation_file_gone", id ? { id } : {}).catch((error) => {
    api.log("warn", `[core:emulation] the look at the game files didn't run: ${String(error)}`);
    return [];
  }));
}

/** The library read again; an open page of a game that left moves to the server's tile, or closes; one line. */
async function settle(ids: string[], left: Game[]) {
  await refreshLibrary();
  await refreshRommLibrary().catch(() => undefined);
  const tiles = left.map((game) => [game, serverTileFor(game)] as const);
  const open = useStore.getState().detailsId;
  const page = tiles.find(([game]) => game.id === open);
  if (page) {
    if (page[1]) useStore.setState({ detailsId: page[1].id });
    else closeGameDetails();
  }
  const names = left.map((game) => game.name);
  const line = goneLine(names.length ? names : ids, tiles.length > 0 && tiles.every(([, tile]) => !!tile));
  api.log("info", `[core:emulation] ${ids.length} game(s) left the library, their files are gone; RomM tiles back: ${tiles.filter(([, tile]) => tile).length}`);
  toast(t(line.text, line.vars), "info", "installs");
}

/**
 * Its page opened, or Play pressed: is this emulated game's file still there? True when it isn't (the game left the
 * library, so Play must not go on). A running game is never touched.
 */
export async function gameFileGone(game: Game | null | undefined): Promise<boolean> {
  if (!isTauri || !emulated(game) || useStore.getState().running.some((entry) => entry.id === game.id)) return false;
  const ids = await ask(game.id);
  if (!ids.includes(game.id)) return false;
  await settle(ids, [game]);
  return true;
}

/** Emulation opened, or Core got the screen back: every emulated game's file, at most once a minute, never over a game. */
export async function checkAllGameFiles(): Promise<void> {
  const now = Date.now();
  const state = useStore.getState();
  if (!isTauri || !checkAllDue(now, lastAll, gameBusy() || state.running.length > 0)) return;
  if (!state.games.some(emulated)) return;
  lastAll = now;
  const before = state.games;
  const ids = await ask();
  if (!ids.length) return;
  await settle(ids, before.filter((game) => ids.includes(game.id)));
}

let watching = false;
/** Core getting the screen back (a game closed, the PC woken) looks once. Started once, from the Emulation tab. */
export function watchGameFiles() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener("focus", () => void checkAllGameFiles());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void checkAllGameFiles(); });
}
