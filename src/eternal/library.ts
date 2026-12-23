// Core's Library tabs (Vonn, 1.1.0 tour, 19 Dec): Steam is the main store, so its collection leads and is the
// one the Library opens on. 1.3.0 (Vonn, 1.2.0 tour): Steam, Favorites (always shown), VR, Complete (100% of
// achievements, with the Mastery edge), Installed, Other stores. Every other store (Xbox, Game Pass, Epic, GOG, ...)
// is one "Other stores" collection with a store filter inside it (Aster's FilterRibbon on LT/RT), instead of
// a tab per store. Library.tsx calls coreLibraryCollections(...) and renders <CoreStoreFilter> (Core hooks).
import { create } from "zustand";
import { libraryIcons } from "../components/libraryIcons";
import type { Game, Source } from "../types";
import { isVrGame } from "./vr";
import { isSteamUtility } from "./utilities";
import { completedOn } from "./game/complete";

/** The fields of Library.tsx's own Filter that Core reads and writes. */
export type CoreCollection = {
  id: string;
  label: string;
  source?: Source;
  pass?: boolean;
  console?: string;
  games: Game[];
  signIn: ("steam" | "xbox")[];
};

/** One choice of the store filter inside Other stores. */
export type CoreStoreChoice = { id: string; label: string; source?: Source; pass?: boolean; count: number };

export const OTHER_STORES = "others";
export const VR_TAB = "core-vr";
export const COMPLETE_TAB = "core-complete";
export const ALL_STORES = "all";

/** Which store the Other stores collection shows; kept while Core runs. */
export const useCoreStoreFilter = create<{ value: string; set: (value: string) => void }>((set) => ({
  value: ALL_STORES,
  set: (value) => set({ value }),
}));

// Tabler's "Building Store (Outline)", verbatim from assets/shortcuts/icon-catalog.json, for the collection's tab.
libraryIcons[OTHER_STORES] = ["Building Store (Outline)", 0, [["M3 21l18 0"], ["M3 7v1a3 3 0 0 0 6 0v-1m0 1a3 3 0 0 0 6 0v-1m0 1a3 3 0 0 0 6 0v-1h-18l2 -4h14l2 4"], ["M5 21l0 -10.15"], ["M19 21l0 -10.15"], ["M9 21v-4a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v4"]]];

// Tabler's "Cardboards (Filled)" and "Trophy (Filled)", verbatim from src/assets/shortcuts/icon-catalog.json.
libraryIcons[VR_TAB] = ["Cardboards (Filled)", 1, [["M19 5a3 3 0 0 1 3 3v8.5a3.5 3.5 0 0 1 -3.5 3.5h-1.062a4 4 0 0 1 -3.118 -1.504l-1.54 -1.92a1 1 0 0 0 -1.56 0l-1.538 1.917a4 4 0 0 1 -3.122 1.507h-1.06a3.5 3.5 0 0 1 -3.5 -3.5v-8.5a3 3 0 0 1 3 -3zm-11 5a2 2 0 0 0 -1.995 1.85l-.005 .15a2 2 0 1 0 2 -2m8 0a2 2 0 0 0 -1.995 1.85l-.005 .15a2 2 0 1 0 2 -2"]]];
libraryIcons[COMPLETE_TAB] = ["Trophy (Filled)", 1, [["M17 3a1 1 0 0 1 .993 .883l.007 .117v2.17a3 3 0 1 1 0 5.659v.171a6.002 6.002 0 0 1 -5 5.917v2.083h3a1 1 0 0 1 .117 1.993l-.117 .007h-8a1 1 0 0 1 -.117 -1.993l.117 -.007h3v-2.083a6.002 6.002 0 0 1 -4.996 -5.692l-.004 -.225v-.171a3 3 0 0 1 -3.996 -2.653l-.003 -.176l.005 -.176a3 3 0 0 1 3.995 -2.654l-.001 -2.17a1 1 0 0 1 1 -1h10zm-12 5a1 1 0 1 0 0 2a1 1 0 0 0 0 -2m14 0a1 1 0 1 0 0 2a1 1 0 0 0 0 -2"]]];
// 2.1.0 (2.0.0 tour: Library and Emulation tabs behave exactly the same): Emulation's Installed tab had no icon, so its
// name never folded away. It takes the Library's Installed icon.
if (!libraryIcons["emulation:installed"]) libraryIcons["emulation:installed"] = libraryIcons.installed;

/** Every achievement unlocked, by the store's count, or marked complete by hand on its page (1.4.0, game/complete.ts). */
export function isComplete(game: Game): boolean {
  if (completedOn(game.id)) return true;
  const a = game.achievements;
  return !!a && a.total > 0 && (a.unlocked >= a.total || a.percent >= 100);
}

/** Installed first, then the rest, each in the order given. */
const installedFirst = (games: Game[]) => [...games.filter((game) => game.installed), ...games.filter((game) => !game.installed)];

/** What Core's own tabs need beyond Aster's collections: the library's games and the VR answers. */
export type CoreLibraryExtras = { games: Game[]; vr: ReadonlySet<number> };

/** The store choices of the Other stores collection (Library.tsx's copies of the entry keep the field). */
export function coreStoreChoices(entry: object): CoreStoreChoice[] {
  return (entry as { coreStores?: CoreStoreChoice[] }).coreStores ?? [];
}

/**
 * Aster's collections in Core's order: Steam, Favorites, VR, Complete, Installed, Other Stores (Favorites, VR and
 * Complete always, 1.4.0). `store` is the store
 * filter's choice: Other stores then holds only that store's games. The store tabs and Game Pass go into
 * Other stores; Aster's "Downloadable" collection goes too, since Steam and Other stores already hold
 * each store's games that aren't installed (it stays when Aster made no store collections at all).
 */
export function coreLibraryCollections<T extends CoreCollection>(list: T[], store: string, extras?: CoreLibraryExtras): T[] {
  const steam = list.find((entry) => entry.id === "steam");
  const installed = list.find((entry) => entry.id === "installed");
  const asterFavorites = list.find((entry) => entry.id === "fav");
  const others = list.filter((entry) => (entry.source || entry.pass) && entry.id !== "steam");
  const base = steam ?? installed ?? list[0];
  // Core's own tabs take Aster's collection shape from the first one (no store, no sign-in tiles).
  const own = (id: string, label: string, games: Game[]) => base ? { ...base, id, label, source: undefined, pass: undefined, console: undefined,
    games, signIn: [] } as T : undefined;
  const games = extras?.games ?? [];
  // Favorites: every favourite, installed first (Aster's held only the installed ones), shown even when empty.
  const favorites = extras ? own("fav", asterFavorites?.label ?? "Favorites", installedFirst(games.filter((game) => game.favorite))) : asterFavorites;
  const vrGames = extras ? installedFirst(games.filter((game) => !isSteamUtility(game) && isVrGame(game, extras.vr))) : [];
  const completeGames = extras ? installedFirst(games.filter(isComplete)) : [];
  // 1.4.0 (owner's tour): Favorites, VR and Complete are always there, with a line saying so when empty.
  const vr = extras ? own(VR_TAB, "VR", vrGames) : undefined;
  const complete = extras ? own(COMPLETE_TAB, "Complete", completeGames) : undefined;
  const out = [steam, favorites, vr, complete, installed].filter((entry): entry is T => !!entry);
  if (others.length) {
    const seen = new Set<string>();
    const all: Game[] = [];
    // Installed first across the stores, then the rest, each in the order Aster gave them.
    for (const here of [true, false]) for (const entry of others) for (const game of entry.games) {
      if (!!game.installed !== here || seen.has(game.id)) continue;
      seen.add(game.id);
      all.push(game);
    }
    const choices: CoreStoreChoice[] = [
      { id: ALL_STORES, label: "All stores", count: all.length },
      ...others.map((entry) => ({ id: entry.id, label: entry.label, source: entry.source, pass: entry.pass, count: entry.games.length })),
    ];
    const picked = others.find((entry) => entry.id === store);
    out.push({
      ...others[0],
      id: OTHER_STORES,
      label: "Other Stores",
      // A source keeps Aster's store-collection defaults (installed first in Sort and filter); the tab's
      // own icon comes from libraryIcons, so no store's icon shows on it.
      source: picked?.source ?? others[0].source,
      pass: undefined,
      games: picked ? picked.games : all,
      signIn: [...new Set((picked ? [picked] : others).flatMap((entry) => entry.signIn))],
      coreStores: choices,
    });
  }
  const storeTabs = !!steam || others.length > 0;
  // Anything else Aster adds later keeps its place after Core's own.
  for (const entry of list) {
    if (out.includes(entry) || others.includes(entry) || entry === asterFavorites || (storeTabs && entry.id === "uninstalled")) continue;
    out.push(entry);
  }
  return out.length ? out : list;
}

/** The line an empty Core tab shows (Library.tsx), or undefined for Aster's own. */
export function coreEmptyLine(id: string): string | undefined {
  if (id === VR_TAB) return "No VR games yet. Games that play in a headset gather here.";
  if (id === COMPLETE_TAB) return "Nothing complete yet. Finish one, or mark it complete on its page.";
  // 3.0.0 (2.5.0 tour P1, Emulation left blank): an empty Installed tab says how games get here, not just "Nothing here".
  if (id === "emulation:installed") return "No games on this PC yet. Pick one in All games to download it from RomM, or add your ROM folders in Settings › Emulation.";
  return undefined;
}
