import type { Game } from "./types";

type Entry = Pick<Game, "id" | "name" | "source" | "installed" | "installedAt" | "addedAt" | "hidden" | "kind" | "emulationPlatform">;
const playable = (game: Entry) => game.installed && !game.hidden && game.kind !== "app";
/** Not installed by a store: added by hand, from a folder, or one of an emulator's. */
const imported = (game: Entry) => !!game.emulationPlatform || game.source === "custom";
/** An installation recorded this recently is a new one, also when its game was never listed before. */
const RECENT_S = 24 * 60 * 60;
/** More unknown games than this at once are an account or a folder just linked, not installations. */
const APPEARED = 3;

/** The new games still without an answer. Kept on the PC: a long pass can end with Aster, or with the service saying
 *  stop. What is left then is asked for once at the next start, never again and again against a service that refuses. */
export function newGameQueue(store: Pick<Storage, "getItem" | "setItem">, key = "aster:new-game-themes") {
  let ids = new Set<string>();
  try {
    const kept: unknown = JSON.parse(store.getItem(key) ?? "[]");
    if (Array.isArray(kept)) ids = new Set(kept.filter((id) => typeof id === "string"));
  } catch { /* Not readable: nothing was waiting. */ }
  const asked = new Set<string>();
  const save = () => { try { store.setItem(key, JSON.stringify([...ids])); } catch { /* Kept for this run only. */ } };
  return {
    add(found: readonly string[]) {
      if (!found.length) return;
      for (const id of found) { ids.add(id); asked.delete(id); }
      save();
    },
    /** Those not asked for yet in this run. */
    next() {
      const games = [...ids].filter((id) => !asked.has(id));
      for (const id of games) asked.add(id);
      return games;
    },
    done(found: Iterable<string>) {
      const before = ids.size;
      for (const id of found) ids.delete(id);
      if (ids.size !== before) save();
    },
    clear() { if (ids.size) { ids.clear(); save(); } },
  };
}

/** The games installed or imported between two readings of the library, whoever installed them: Aster, the store's own
 *  program, or either of them while Aster was closed. */
export function justInstalled(before: readonly Entry[], after: readonly Entry[], nowS: number) {
  if (before === after || !before.length) return [];
  const known = new Map(before.map((game) => [game.id, game]));
  const recorded = (game: Entry) => !!game.installedAt && nowS - game.installedAt < RECENT_S;
  const appeared = after.filter((game) => playable(game) && !imported(game) && !known.has(game.id));
  return after.filter((game) => {
    if (!playable(game)) return false;
    const was = known.get(game.id);
    // However many arrive together, they were chosen. Those of a drive that comes back were added long ago.
    if (imported(game)) return !was && (!game.addedAt || nowS - game.addedAt < RECENT_S);
    if (!was) return recorded(game) || appeared.length <= APPEARED;
    // The Store's copy of a game is recorded a moment after it is first listed.
    return !was.installed || recorded(game) && was.installedAt !== game.installedAt;
  }).map((game) => game.id);
}
