// Core 3.3.0 (board T25GameSettings, approved 24 Dec: "Every row is always there. A row a store can't do says why instead
// of vanishing"): when a game's files can be moved, checked, or their language changed, and why not. No imports, so the
// tests run them as they are; the words are the page's (fileRows.tsx).

/** What stands in the way of touching a game's files, or null. `blocker`: another game Steam must not close for. */
export type FilesNow = {
  source: string;
  /** Core (Aster's code) installed it itself. */
  managed: boolean;
  /** This game runs, or is suspended in Quick Resume. */
  inUse: boolean;
  /** Something of it downloads, or waits in the queue. */
  downloading: boolean;
  /** Its files are moving. */
  moving: boolean;
  /** Any game running or suspended (Steam closes for a move, never with one of those). */
  blocker?: string;
};
export type Why =
  | "close_game" | "close_other" | "downloading" | "moving" | "asking" | "store_moves" | "nowhere" | "store_checks"
  | "needs_direct" | "store_language" | "one_language" | "permission";

function busy(now: FilesNow): Why | null {
  if (now.moving) return "moving";
  if (now.downloading) return "downloading";
  return now.inUse ? "close_game" : null;
}

const MOVES: ReadonlySet<string> = new Set(["steam", "epic", "gog"]);
/** `places`: where it could go; undefined while asked, null when its store refused. */
export function moveWhy(now: FilesNow, places: number | null | undefined, permissionLost = false): Why | null {
  if (!now.managed && !MOVES.has(now.source)) return "store_moves";
  const wait = busy(now);
  if (wait) return wait;
  if (permissionLost) return "permission";
  if (places === undefined) return "asking";
  if (places === null) return "store_moves";
  if (now.source === "steam" && now.blocker) return "close_other";
  // A game Core installed goes in any folder; Steam's only to another library or drive.
  return places === 0 && now.source === "steam" ? "nowhere" : null;
}

/** `canCheck`: Aster's own answer for Epic, GOG and Ubisoft games; undefined while asked. */
export function checkWhy(now: FilesNow, canCheck: boolean | undefined): Why | null {
  if (now.source !== "steam" && canCheck === false) return "store_checks";
  const wait = busy(now);
  if (wait) return wait;
  return now.source !== "steam" && canCheck === undefined ? "asking" : null;
}

/** `offered`: the languages it has; undefined while asked, null when there is nothing to choose. */
export function languageWhy(now: FilesNow, direct: boolean, offered: number | null | undefined): Why | null {
  if (now.source === "steam" && !direct) return "needs_direct";
  if (now.source !== "steam" && !(now.managed && (now.source === "gog" || now.source === "epic"))) return "store_language";
  if (offered === undefined) return "asking";
  if (!offered || offered < 2) return "one_language";
  // Epic's is only how the game starts; the others swap files.
  return now.source === "epic" ? null : busy(now);
}
