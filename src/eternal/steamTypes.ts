// Core 2.3.0: Steam's own type for each Steam app in the library (src-tauri/src/eternal/steam_types.rs reads Steam's
// local appinfo cache). `isTool` (utilities.ts) treats what Steam calls a Tool or an Application (and the other
// non-game types) as a tool, so Quick Resume, the Home rail and Now Playing leave them out without a hand-kept list.
// Read once per set of new Steam ids; nothing configured or no Steam: the map stays empty and nothing changes.
import { create } from "zustand";
import { isTauri } from "../api";
import type { Game } from "../types";
import { isToolType } from "./steamTypeRules";

export { isToolType };

interface SteamTypes {
  /** Steam app id → Steam's type, lower case. Ids Steam's cache doesn't hold are absent. */
  types: Record<number, string>;
}

export const useSteamTypes = create<SteamTypes>(() => ({ types: {} }));

/** Ids already asked about (found or not), so each is read once per run. */
const asked = new Set<number>();
let pending: Promise<void> | null = null;
/** A library that changed while a read was running; read after it. */
let queued: readonly Game[] | null = null;

/** Steam's type for an app id, if Core has read it. */
export function steamTypeOf(appId: number | null | undefined): string | undefined {
  return appId ? useSteamTypes.getState().types[appId] : undefined;
}

/** True when Steam itself says this library entry isn't a game (Tool, Application, Config, …). */
export function isSteamNonGame(game: Game): boolean {
  if (game.source !== "steam" || !game.steamAppId) return false;
  const kind = steamTypeOf(game.steamAppId);
  return !!kind && isToolType(kind);
}

let onToolsFound: (() => void) | null = null;

/** Keeps Steam's types read as the library changes (src/eternal/index.ts). `refresh` hands the same games on again. */
export function watchSteamTypes(subscribe: (listener: (games: readonly Game[]) => void) => void, games: readonly Game[], refresh: () => void) {
  if (!isTauri || typeof window === "undefined" || new URLSearchParams(location.search).get("overlay")) return; // main window only
  onToolsFound = refresh;
  subscribe(loadSteamTypes);
  loadSteamTypes(games);
}

/** Reads Steam's types for any Steam games not asked about yet. Safe to call on every library change. */
export function loadSteamTypes(games: readonly Game[]): void {
  if (!isTauri) return;
  if (pending) { queued = games; return; }
  const ids = [...new Set(games.filter((game) => game.source === "steam" && !!game.steamAppId).map((game) => game.steamAppId!))]
    .filter((id) => !asked.has(id));
  if (!ids.length) return;
  for (const id of ids) asked.add(id);
  // coreApi is loaded when needed: utilities.ts (and so store.ts) imports this file.
  pending = import("./coreApi").then(({ core }) => core<Record<string, string>>("steam_app_types", { ids }))
    .then((found) => {
      const next: Record<number, string> = {};
      for (const [id, kind] of Object.entries(found ?? {})) next[Number(id)] = kind;
      if (!Object.keys(next).length) return;
      useSteamTypes.setState((state) => ({ types: { ...state.types, ...next } }));
      // Lists built from the library (Quick Resume, the Home rail, Now Playing) are memoised on the games array: when a
      // Steam tool turns up, the same games are handed on once more so those lists drop it.
      if (Object.values(next).some(isToolType)) onToolsFound?.();
    })
    .catch((error) => {
      console.warn("[core:tools] steam types", error);
      for (const id of ids) asked.delete(id);
    })
    .finally(() => {
      pending = null;
      const next = queued;
      queued = null;
      if (next) loadSteamTypes(next);
    });
}
