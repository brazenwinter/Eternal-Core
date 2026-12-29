// Forge's calls to Core's Rust plugin (src-tauri/src/eternal/forge) and the little state the frontend keeps:
// each game's tile summary, the open Forge page, and downloads mirrored into Activities like game downloads.
import { create } from "zustand";
import { isTauri } from "../../api";
import { emulatedGameSettings } from "../../emulator";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { isEmulatedGame } from "../../views/libraryView";
import { core } from "../coreApi";

/** A library game as Forge Legacy's import matches it (installed, with a folder, not an app). */
export type LegacyGame = { id: string; name: string; dir: string | null; appid: number | null };
/** One of Forge Legacy's games Core couldn't match: its Nexus name and the mods placed for it. */
export type LegacyLeftover = { domain: string; mods: number };

export type GameRef = { id: string; name: string; dir?: string | null; appid?: number | null; kind: "pc" | "rom"; rom?: string | null; platform?: string | null; running?: boolean };

export type Summary = { id: string; modsOn: number; total: number; updates: number; antiCheat: boolean; profile: string; lastGood: number | null; waiting: boolean; patched: boolean; patchedCopy: boolean };
export type Tile = { summary: Summary | null; antiCheat: boolean; product: string | null };
export type Verdict = { protected: boolean; product: string | null; foundBy: string | null; officialOffline: boolean };
export type RomPatch = { format: string; crc32: string | null; matches: boolean | null };
export type ModView = { id: string; name: string; version: string; author: string; category: string; source: string; kind: string; place: string; on: boolean;
  clashes: number; update: string | null; previous: string | null; warning: string | null; size: number; files: number; legacy: boolean; page: string | null; patch: RomPatch | null };
export type Clash = { rel: string; mods: string[]; winner: string };
export type Plugin = { name: string; on: boolean };
export type SaveCopy = { id: string; at: number; why: string; bytes: number; files: number };
export type GameView = {
  id: string; name: string; kind: "pc" | "rom"; found: boolean; engine: string; modsDir: string; antiCheat: Verdict;
  profiles: { name: string; mods: number; offline: boolean }[]; active: string; mods: ModView[]; clashes: Clash[]; bethesda: boolean; plugins: Plugin[];
  frameworks: { id: string; name: string; installed: boolean; from: string }[]; lastGood: number | null; changedSinceGood: boolean; waiting: boolean; running: boolean;
  saves: SaveCopy[]; romChoice: string | null; romPatched: string | null; domain: string | null; thunderstore: boolean;
};
export type Listing = { source: string; id: string; name: string; author: string; summary: string; version: string; downloads: number; likes: number;
  image: string | null; category: string | null; page: string | null; updated: string | null; domain: string | null; size: number | null };
export type BrowseAnswer = { items: Listing[]; sources: { id: string; name: string; ok: boolean; note: string | null }[] };
export type Choice = { name: string; description: string; image: string | null; kind: string; flags: [string, string][] };
export type Installer = { name: string; image: string | null; steps: { name: string; visible: { flag: string; value: string }[]; visibleAny: boolean;
  groups: { name: string; kind: string; options: Choice[] }[] }[] };
export type Job = { id: string; gameId: string; gameName: string; name: string; source: string; state: string; received: number; total: number | null;
  error: string | null; note: string | null; installer: Installer | null; modId: string | null; page: string | null; at: number };
export type NexusStatus = { key: boolean; premium: boolean | null; name: string | null };
export type Phone = { open: boolean; kind: string; url: string | null; state: string; received: number; file: string | null; job: string | null; error: string | null };
export type Spare = { kind: string; gameId: string; modId: string | null; label: string; bytes: number; path: string };
export type Space = { games: { id: string; name: string; staged: number; saves: number }[]; patched: number; spare: Spare[]; total: number };

const romPaths = new Map<string, string>();

/** What Forge needs to know about a game, from the game page's own record (a ROM's file is asked of Aster once). */
export async function gameRef(game: Game): Promise<GameRef> {
  const running = useStore.getState().running.some((entry) => entry.id === game.id);
  if (isEmulatedGame(game)) {
    let rom = romPaths.get(game.id);
    if (!rom && isTauri) {
      const saved = await emulatedGameSettings(game.id).catch(() => null);
      if (saved?.romPath) { rom = saved.romPath; romPaths.set(game.id, rom); }
    }
    return { id: game.id, name: game.name, kind: "rom", rom: rom ?? null, platform: game.emulationPlatform ?? null, running };
  }
  const appid = game.steamAppId ?? (game.source === "steam" ? Number(game.sourceId) || null : null);
  return { id: game.id, name: game.name, kind: "pc", dir: game.installDir ?? null, appid, running };
}

/** A game Forge can work on: installed, a game (not an app), with a folder or a ROM. */
export function forgeable(game: Game | null | undefined): boolean {
  if (!game || game.kind === "app" || game.site || !game.installed) return false;
  return isEmulatedGame(game) || !!game.installDir;
}

export const forge = {
  overview: () => core<Summary[]>("forge_overview"),
  tile: (game: GameRef) => core<Tile>("forge_tile", { game }),
  game: (game: GameRef) => core<GameView>("forge_game", { game }),
  setEnabled: (game: GameRef, modId: string, on: boolean) => core<string[]>("forge_set_enabled", { game, modId, on }),
  order: (game: GameRef, order: string[]) => core<string[]>("forge_order", { game, order }),
  plugins: (game: GameRef, plugins: Plugin[], sort: boolean) => core<string[]>("forge_plugins", { game, plugins, sort }),
  swap: (game: GameRef, rel: string, winner: string) => core<string[]>("forge_swap", { game, rel, winner }),
  profile: (game: GameRef, action: "switch" | "add" | "rename" | "copy" | "remove", name: string, newName?: string) =>
    core<string[]>("forge_profile", { game, action, name, newName: newName ?? null }),
  nextProfile: (game: GameRef) => core<string>("forge_next_profile", { game }),
  remove: (game: GameRef, modId: string) => core<string[]>("forge_remove", { game, modId }),
  browse: (game: GameRef, query: string, source: string | null, page = 1) => core<BrowseAnswer>("forge_browse", { game, query, source, page }),
  install: (request: Record<string, unknown>) => core<string>("forge_install", { request }),
  installFramework: (game: GameRef, id: string) => core<string>("forge_install_framework", { game, id }),
  jobs: () => core<Job[]>("forge_jobs"),
  cancel: (id: string) => core<void>("forge_job_cancel", { id }),
  clearJobs: () => core<void>("forge_jobs_clear"),
  fomodFinish: (id: string, picks: { step: number; group: number; option: number }[]) => core<void>("forge_fomod_finish", { id, picks }),
  nexusOpen: (id: string) => core<void>("forge_nexus_open", { id }),
  nexusStatus: (check = false) => core<NexusStatus>("forge_nexus_status", { check }),
  requirements: (game: GameRef, modId: number) => core<[number, string][]>("forge_requirements", { game, modId }),
  checkUpdates: () => core<Record<string, number>>("forge_check_updates"),
  update: (game: GameRef, modId: string) => core<string>("forge_update", { game, modId }),
  saveNow: (game: GameRef) => core<SaveCopy | null>("forge_save_now", { game }),
  saveRestore: (game: GameRef, id: string) => core<number>("forge_save_restore", { game, id }),
  beforePlay: (game: GameRef) => core<{ repaired: number; updated: boolean; offline: boolean; loader?: boolean; notes: string[] }>("forge_before_play", { game }),
  session: (gameId: string, event: "start" | "end", seconds?: number, normal?: boolean) =>
    core<{ offerLastGood: boolean; savedLastGood: boolean; placedWaiting: boolean }>("forge_session", { gameId, event, seconds: seconds ?? null, normal: normal ?? null }),
  lastGood: (game: GameRef) => core<string[]>("forge_last_good", { game }),
  offlineLaunch: (game: GameRef) => core<void>("forge_offline_launch", { game }),
  /** Core 3.4.0 (code check 15): the game through its script extender's loader (skse64_loader.exe and the like). */
  loaderLaunch: (game: GameRef) => core<void>("forge_loader_launch", { game }),
  storage: () => core<Space>("forge_storage"),
  free: (items: Spare[]) => core<number>("forge_free", { items }),
  phoneStart: (kind: "mod" | "key", game?: GameRef) => core<string>("forge_phone_start", { kind, game: game ?? null }),
  phoneStatus: () => core<Phone>("forge_phone_status"),
  phoneStop: () => core<void>("forge_phone_stop"),
  legacy: () => core<{ found: boolean; done: boolean }>("forge_legacy"),
  legacyImport: (library: LegacyGame[]) =>
    core<{ games: number; mods: number; unmatched: string[]; leftovers?: LegacyLeftover[] }>("forge_legacy_import", { library }),
  /** Core 3.0.0: the game he picked for one of Forge Legacy's games Core couldn't match. The mods brought over. */
  legacyAssign: (domain: string, game: LegacyGame) => core<number>("forge_legacy_assign", { domain, game }),
  legacySkip: () => core<void>("forge_legacy_skip"),
  romChoice: (game: GameRef, choice: "patched" | "original") => core<void>("forge_rom_choice", { game, choice }),
};

/** Each game's tile summary, refreshed after any change. */
export const useForgeTiles = create<{ byId: Record<string, Tile> }>(() => ({ byId: {} }));

export async function refreshTile(game: Game) {
  if (!isTauri || !forgeable(game)) return;
  try {
    const tile = await forge.tile(await gameRef(game));
    useForgeTiles.setState((state) => ({ byId: { ...state.byId, [game.id]: tile } }));
  } catch { /* the tile stays as it was */ }
}

export async function refreshOverview() {
  if (!isTauri) return;
  try {
    const list = await forge.overview();
    useForgeTiles.setState((state) => {
      const byId = { ...state.byId };
      for (const summary of list) byId[summary.id] = { ...(byId[summary.id] ?? { antiCheat: false, product: null }), summary };
      return { byId };
    });
  } catch { /* nothing to show yet */ }
}

/** The Forge page over the game page. */
export type ForgeTab = "installed" | "browse" | "order" | "updates" | "saves";
/** 2.5.0: `asked`, the tab the caller asked for (Find mods asks for Browse); with none, a game with no mods opens on Browse. */
export const useForgePage = create<{ game: Game | null; tab: ForgeTab; asked?: ForgeTab | null }>(() => ({ game: null, tab: "installed", asked: null }));

export function sizeText(bytes: number) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}

const SOURCE_NAMES: Record<string, string> = { nexus: "Nexus Mods", thunderstore: "Thunderstore", gamebanana: "GameBanana", framework: "GitHub",
  phone: "From your phone", legacy: "Forge Legacy", local: "This PC" };
export const sourceName = (source: string) => SOURCE_NAMES[source] ?? source;
