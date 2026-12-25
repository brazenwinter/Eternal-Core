// Core 3.3.0 (M1, his 3.2.0 tour "Music Home takes a while on first launch"; the log: nothing warmed YouTube Music's
// hidden page, and a full library re-read, 47 pages of uploads, ran through it at the very moment Home asked).
// Three small rules, pure where they can be:
// - the last good Home is kept in this PC's page storage (Core's own WebView2 profile under %LOCALAPPDATA%, never
//   OneDrive) and shown at once, with a quiet "Updating" until the fresh one lands;
// - Home goes first: a stale library re-read waits until Home has answered, or 10 s;
// - the page is warmed with Home a little after Core starts, while nothing else needs the PC (warm.ts).

/** Where the last good Home is kept, and how old a copy may be to show at all. */
export const HOME_SAVED = "core.music.home.v1";
export const HOME_SAVED_MAX_MS = 3 * 24 * 60 * 60_000;

type Shelf = { title: string; layout: string; items: unknown[] };
export type SavedHome<C, S extends Shelf> = { at: number; chips: C[]; shelves: S[] };

/** A saved Home worth showing (shelves with something in them, under three days old), or null. */
export function usableSavedHome<C, S extends Shelf>(raw: unknown, now: number): SavedHome<C, S> | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<SavedHome<C, S>>;
  if (typeof value.at !== "number" || now - value.at > HOME_SAVED_MAX_MS || now < value.at - 60_000) return null;
  const shelves = Array.isArray(value.shelves) ? value.shelves.filter((shelf) => shelf && Array.isArray(shelf.items) && shelf.items.length) : [];
  if (!shelves.length) return null;
  return { at: value.at, chips: Array.isArray(value.chips) ? value.chips : [], shelves };
}

/** What is kept: at most 12 shelves of 30 items (titles, art and ids only, as the answer already is). */
export function homeToSave<C, S extends Shelf>(chips: C[], shelves: S[], now: number): SavedHome<C, S> {
  return { at: now, chips: chips.slice(0, 20), shelves: shelves.slice(0, 12).map((shelf) => ({ ...shelf, items: shelf.items.slice(0, 30) })) };
}

// ---- Home first, the library after ----
let settle: () => void = () => {};
const settled = new Promise<void>((resolve) => { settle = resolve; });
/** Home answered (or failed): a library re-read waiting on it goes ahead. */
export function homeSettled() { settle(); }
/** Waits until Home has answered, or `ms` at most. */
export function afterHome(ms = 10_000): Promise<void> {
  return Promise.race([settled, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
}

// ---- The warm-up a little after start ----
/** How long after Core starts the page is warmed, and how often it looks again while a game runs (10 tries). */
export const WARM_AFTER_MS = 20_000;
export const WARM_RETRY_MS = 60_000;
export const WARM_TRIES = 10;

/** Whether to warm now: signed in to YouTube Music, no game running, Core on screen, and Home not loaded yet. */
export function warmDue(state: { linked: boolean; gameRunning: boolean; hidden: boolean; homeAt: number; loading: boolean }): "warm" | "later" | "never" {
  if (!state.linked || state.homeAt > 0 || state.loading) return "never";
  return state.gameRunning || state.hidden ? "later" : "warm";
}
