// Core 2.2.0: the per-game Customization page's small rules (CustomizePage.tsx). A leaf with no imports, so node's test
// runner reads it as it is (src/customizeRules.test.mjs).

/** A value button's next choice: the first one above the current value, round to the first again. */
export function cycleValue(choices: readonly number[], current: number): number {
  if (!choices.length) return current;
  return choices.find((choice) => choice > current) ?? choices[0];
}

export type Column = { ids: number[]; perLine: number };

/** Core 2.3.0 (2.2.0 tour, causes-shell §4): the page's three columns as the D-pad sees them, built here so the page and
 *  its test can't drift. Artwork is one tile to a line; the Launch curtain's four tiles always two to a line, as drawn
 *  (`.core-cz-grid`); the Theme music's tiles two to a line while there's a track (one "Track" tile without).
 *  2.5.0 (2.4.0 tour): one order everywhere: Artwork, Launch curtain, Theme music (was Artwork, Game theme, Launch curtain). */
export const CUSTOMIZE_COLUMNS = ["Artwork", "Launch curtain", "Theme music"] as const;
export function customizeLayout(columns: readonly (readonly number[])[], theme: boolean): Column[] {
  return columns.map((ids, column) => ({ ids: [...ids], perLine: column === 0 ? 1 : column === 2 && !theme ? 1 : 2 }));
}
type Move = "up" | "down" | "left" | "right";

/** The D-pad on three columns side by side, each a grid of `perLine` tiles to a line. Left and right step within a
 *  line, then over into the next column at about the same height; up and down stay in the column. Returns `at`
 *  when there's nowhere to go. */
export function gridMove(columns: Column[], at: number, move: Move): number {
  const column = columns.findIndex((entry) => entry.ids.includes(at));
  if (column < 0) return at;
  const { ids, perLine } = columns[column];
  const place = ids.indexOf(at);
  const line = Math.floor(place / perLine);
  const slot = place % perLine;
  if (move === "up") return line > 0 ? ids[place - perLine] : at;
  if (move === "down") {
    const below = place + perLine;
    if (below < ids.length) return ids[below];
    const lastLine = Math.floor((ids.length - 1) / perLine);
    return line < lastLine ? ids[ids.length - 1] : at;
  }
  const step = move === "left" ? -1 : 1;
  if ((step < 0 && slot > 0) || (step > 0 && slot < perLine - 1 && place + 1 < ids.length)) return ids[place + step];
  // Over to the next column with tiles, at the same share of its height.
  for (let next = column + step; next >= 0 && next < columns.length; next += step) {
    const target = columns[next];
    if (!target.ids.length) continue;
    const lines = Math.ceil(ids.length / perLine);
    const targetLines = Math.ceil(target.ids.length / target.perLine);
    const targetLine = Math.min(targetLines - 1, Math.round(line * (targetLines - 1) / Math.max(1, lines - 1)));
    const targetSlot = step > 0 ? 0 : target.perLine - 1;
    return target.ids[Math.min(target.ids.length - 1, targetLine * target.perLine + targetSlot)];
  }
  return at;
}

// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Customization): Apply to the whole series, Back to default and one
// undo. Leaf rules, no imports, so node's runner reads them as they are.

type Track = { src: string; downloaded?: boolean; volume?: number; start?: number; enabled?: boolean; [key: string]: unknown };
type Curtain = { [key: string]: unknown };
export type MediaEntry = { theme?: Track; curtain?: Curtain };

const word = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Umbrella collections that hold unrelated games (sagaOrder.ts keeps the same list for the Library). */
const UMBRELLAS = new Set(["lego"]);

/** The series this game shares with the most other games of the library, and those games (never itself). Games are
 *  matched by IGDB collection name, the same lookup the Library's series order uses (gameSeries.ts). */
export function seriesMates(id: string, collections: ReadonlyMap<string, readonly string[] | undefined>): { name: string; ids: string[] } | null {
  const own = (collections.get(id) ?? []).filter((name) => word(name) && !UMBRELLAS.has(word(name)));
  let best: { name: string; ids: string[] } | null = null;
  for (const name of own) {
    const key = word(name);
    const ids = [...collections].filter(([other, list]) => other !== id && (list ?? []).some((entry) => word(entry) === key)).map(([other]) => other);
    if (ids.length && (!best || ids.length > best.ids.length)) best = { name, ids };
  }
  return best;
}

/** Curtain choices that belong to the game's own art (its background and where its logo sits) stay with that game. */
const CURTAIN_OWN = new Set(["background", "backgroundX", "backgroundY", "zoom", "logoX", "logoY"]);

/** What "Apply to the whole series" copies from one game: its theme music (unless it's a file downloaded for that game,
 *  which other games mustn't share, since removing one game's downloads would take it from the rest) and its curtain's
 *  choices, never the art of its own. Undefined parts are left alone on the other games. */
export function seriesCopy(entry: MediaEntry | undefined): MediaEntry {
  const out: MediaEntry = {};
  if (entry?.theme && !entry.theme.downloaded) out.theme = { ...entry.theme };
  if (entry?.curtain) {
    const curtain: Curtain = {};
    for (const [key, value] of Object.entries(entry.curtain)) {
      if (CURTAIN_OWN.has(key) || value === undefined) continue;
      // Core 3.4.0 (code check N1257): a sound downloaded for this game stays its own, as a downloaded theme does.
      if (key === "track" && (value as { downloaded?: boolean } | null)?.downloaded) continue;
      curtain[key] = value;
    }
    if (Object.keys(curtain).length) out.curtain = curtain;
  }
  return out;
}

/** The whole page back as it came: the theme keeps its track (choosing none is a choice of its own) with its values
 *  reset, and the curtain is Core's default again. */
export function defaultEntry(entry: MediaEntry | undefined): MediaEntry {
  const out: MediaEntry = {};
  if (entry?.theme) {
    const { volume: _volume, start: _start, enabled: _enabled, ...track } = entry.theme;
    out.theme = track as Track;
  }
  return out;
}

/** True when the page has anything to put back. */
export function differsFromDefault(entry: MediaEntry | undefined, picks: Readonly<Record<string, string | null | undefined>>): boolean {
  if (Object.values(picks).some(Boolean)) return true;
  if (entry?.curtain && Object.values(entry.curtain).some((value) => value !== undefined)) return true;
  const theme = entry?.theme;
  return !!theme && ((theme.volume ?? 50) !== 50 || (theme.start ?? 0) !== 0 || theme.enabled === false);
}

/** A picture can come back after an undo only when it's a web link or the store's own art (null); a picture copied
 *  from this PC goes to Core's media bin when it's replaced, so its path is gone. */
export const artUndoable = (picked: string | null | undefined) => !picked || picked.startsWith("https://");

/** gameMedia with `entries` written over it: an undefined entry removes that game's media (as it had none). */
export function withEntries<T>(all: Readonly<Record<string, T>>, entries: Readonly<Record<string, T | undefined>>): Record<string, T> {
  const out: Record<string, T> = { ...all };
  for (const [id, entry] of Object.entries(entries)) {
    if (entry === undefined) delete out[id];
    else out[id] = entry;
  }
  return out;
}
