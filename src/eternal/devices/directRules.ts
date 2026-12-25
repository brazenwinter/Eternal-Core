// Core 3.3.0, direct downloads and the install sheet (boards T25SteamSignIn, T25Install): the words and the sums, kept apart so
// node's test runner loads them as they are (directRules.test.mjs). Pure TypeScript, erasable types only, no imports.

type Say = (text: string, values?: Record<string, string>) => string;
const fill: Say = (text, values = {}) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

export type DirectStore = "steam" | "ubisoft";
export type DirectStep = "pick" | "install" | "seen" | "start" | "restart" | "again" | "ready" | "failed";
/** One store as Rust says it (src-tauri/src/eternal/direct_downloads.rs `StoreView`). */
export type StoreView = {
  mode: "off" | "trying" | "usual";
  signedIn: boolean;
  trial: { id: string; name: string; failed: string } | null;
  step: DirectStep | null;
  /** The game that passed the whole trial. */
  proven: string;
};
export const OFF: StoreView = { mode: "off", signedIn: false, trial: null, step: null, proven: "" };
/** The store's own app, the backup. */
export const APP: Record<DirectStore, string> = { steam: "Steam", ubisoft: "Ubisoft Connect" };

/** Whether this game may be downloaded directly (Rust asks itself the same before it does). */
export function allows(view: StoreView, id: string): boolean {
  if (view.mode === "usual") return true;
  return view.mode === "trying" && view.trial?.id === id && !view.trial.failed;
}

/** The line under a store's switch. */
export function storeLine(store: DirectStore, view: StoreView, t: Say = fill): string {
  if (!view.signedIn) return view.mode === "off" ? t("Sign in first") : t("Signed out. {app} downloads them until you sign in again", { app: APP[store] });
  if (view.mode === "usual" || (view.mode === "off" && view.proven)) return t("Signed in · tried on {game}", { game: view.proven });
  if (view.mode === "off") return t("Signed in · tries one game first");
  const game = view.trial?.name ?? "";
  switch (view.step) {
    case "install": return t("Trying {game} · install it from its page", { game });
    case "start": return t("Trying {game} · installed. Start it once", { game });
    case "seen": return t("Trying {game} · waiting for {app} to list it", { game, app: APP[store] });
    case "restart": return t("Trying {game} · it starts. Restart Windows, then start it again", { game });
    case "again": return t("Trying {game} · Windows restarted. Start it once more", { game });
    case "ready": return t("{game} works, also after a restart", { game });
    case "failed": return view.trial?.failed === "removed"
      ? t("{game} was uninstalled before it was tried out", { game })
      : t("{game} didn't download directly, so {app} has it", { game, app: APP[store] });
    default: return t("Pick one small game to try");
  }
}

/** The row under a switch that is trying: what he can do next. */
export function trialRow(store: DirectStore, view: StoreView, t: Say = fill): { id: "pick" | "usual"; label: string; value?: string } | null {
  if (view.mode !== "trying" || !view.signedIn) return null;
  if (view.step === "ready") return { id: "usual", label: store === "steam" ? t("Download every Steam game directly") : t("Download every Ubisoft game directly") };
  return { id: "pick", label: view.trial ? t("Try another game") : t("Pick the game to try"), value: view.trial?.name };
}

/** Who downloads it, on the install sheet. */
export function whoLine(source: string, direct: boolean, t: Say = fill): string {
  if (source === "steam") return direct ? t("Core downloads it straight from Steam. If that fails, Steam takes over.") : t("Steam downloads it out of sight.");
  if (source === "ubisoft") return direct ? t("Core downloads it straight from Ubisoft. If that fails, Ubisoft Connect takes over.") : t("Ubisoft Connect downloads it.");
  if (source === "xbox") return t("Windows downloads it from the Store.");
  return t("Core downloads it itself.");
}

/** Ubisoft's answers that say nothing about the direct way: Ubisoft Connect would only meet them again, or he stopped it. */
const SAME_FOR_CONNECT = new Set(["ubisoft.no_space", "ubisoft.write_failed", "store.canceled", "store.program_missing"]);
export const connectTakesOver = (code: string | undefined): boolean => !SAME_FOR_CONNECT.has(code ?? "");

/** Why Steam's quiet restart after a direct install waits (Rust's reasons, aurelia_library.rs). */
export function waitsLine(reason: string, t: Say = fill): string {
  if (reason === "game" || reason === "launch") return t("Installed. Steam restarts quietly once no game is open, then lists it");
  if (reason === "steam-download") return t("Installed. Steam restarts quietly after its own download, then lists it");
  return t("Installed. Steam restarts quietly when it's free, then lists it");
}

// ---- The install sheet ----

export type Place = { location: string; label: string; freeBytes: number | null; isDefault: boolean };

/** What a drive must still have: the same margin Aster asks for a game it installs itself; Steam checks its own. */
export function needs(size: number | null, partial: number, steam: boolean): number {
  if (!size) return 0;
  const left = Math.max(0, size - partial);
  return steam ? left : left + Math.floor(size / 50) + 256 * 1024 ** 2;
}

/** A drive's line, and whether the game fits. "1.4 TB free · 1.3 TB left after this" / "60 GB free · 31 GB too small". */
export function placeLine(free: number | null, size: number | null, need: number, words: (bytes: number) => string, t: Say = fill): { line: string; fits: boolean } {
  if (free === null) return { line: t("Free space not known"), fits: true };
  if (!size) return { line: t("{free} free", { free: words(free) }), fits: free > 0 };
  if (free < need) return { line: t("{free} free · {short} too small", { free: words(free), short: words(need - free) }), fits: false };
  return { line: t("{free} free · {left} left after this", { free: words(free), left: words(Math.max(0, free - size)) }), fits: true };
}

/** The place in focus at first: the one used last, else the store's own, else the first the game fits on. */
export function firstPlace(places: Place[], last: string | null, fits: (place: Place) => boolean): number {
  const same = (place: Place) => !!last && place.location.toLowerCase() === last.toLowerCase();
  for (const test of [same, (place: Place) => place.isDefault, () => true]) {
    const at = places.findIndex((place) => test(place) && fits(place));
    if (at >= 0) return at;
  }
  return 0;
}

/** "Games (D:)" reads "D: Games", as on the board; anything else stays as Windows says it. */
export function driveLabel(label: string): string {
  const read = /^(.*\S)\s*\(([A-Z]:)\)$/i.exec(label.trim());
  return read ? `${read[2].toUpperCase()} ${read[1]}` : label;
}

/** "1.4 TB", "212 GB", "7.4 GB", "820 MB". */
export function bytesWords(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1000) return `${(gb / 1024).toFixed(1)} TB`;
  if (gb >= 100) return `${Math.round(gb)} GB`;
  if (gb >= 1) return `${gb.toFixed(1).replace(/\.0$/, "")} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** The line under "Install {game}". */
export function sizeLine(download: number | null, size: number | null, words: (bytes: number) => string, t: Say = fill): string {
  if (download && size) return t("{download} to download · {size} on the drive", { download: words(download), size: words(size) });
  if (size) return t("{size} on the drive", { size: words(size) });
  return t("Its size isn't known yet");
}

/** Games to try direct downloads on: his, not installed; the smallest first, the ones with no size after them. */
export function trialGames<T extends { id: string; name: string }>(games: T[], sizes: Record<string, number>, most = 40): { game: T; bytes: number | null }[] {
  return games.map((game) => ({ game, bytes: sizes[game.id] ?? null }))
    .sort((a, b) => (a.bytes ?? Infinity) - (b.bytes ?? Infinity) || a.game.name.localeCompare(b.game.name)).slice(0, most);
}

/** The licence's page, for "Page 2 of 6". */
export function pageOf(top: number, height: number, whole: number): { page: number; pages: number } {
  if (height <= 0) return { page: 1, pages: 1 };
  const pages = Math.max(1, Math.ceil((whole - 2) / height));
  return { page: whole - height - top <= 2 ? pages : Math.min(pages, Math.floor(top / height) + 1), pages };
}
