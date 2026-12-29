// Core 3.1.0 (board M31Console, signed off 23 Dec 2026): the pure rules of a console's own page in Emulation: the line under
// its name, Continue playing, the From RomM chips, the empty page, and each console's colour. No imports, so node's tests
// read it as it is (consoleModel.test.mjs).

export type PageGame = {
  id: string; name: string; installed: boolean; lastPlayed?: number | null; playtimeMinutes: number;
  /** A tile of a game that is only on his RomM (romm:<id>). */
  server: boolean;
};
export type ServerRom = { id: number; console: string; name: string };
export type RommCollection = { id: number; name: string; romIds: number[] };
export type Chip = { id: number | null; name: string; count: number };

/** "42 games on your server · 18 on this PC"; without RomM only the games here. */
export function countLine(server: number, here: number): string {
  const pc = here === 0 ? "none on this PC" : here === 1 ? "1 on this PC" : `${here} on this PC`;
  if (server > 0) return `${server === 1 ? "1 game" : `${server} games`} on your server · ${pc}`;
  return here === 1 ? "1 game on this PC" : `${here} games on this PC`;
}

/** Continue playing: the console's games on this PC played most recently, newest first, four at most. */
export function continueGames<T extends PageGame>(games: readonly T[], limit = 4): T[] {
  return games.filter((game) => game.installed && !game.server && (game.lastPlayed ?? 0) > 0)
    .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, limit);
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When it was last played, in the board's words: "2 hours ago", "Yesterday", "Sunday", "Dec 14". */
export function whenWords(seconds: number, now: number = Date.now()): string {
  const at = new Date(seconds * 1000);
  const ago = Math.max(0, now - at.getTime());
  const minutes = Math.floor(ago / 60_000);
  if (minutes < 2) return "Just now";
  if (minutes < 60) return `${minutes} minutes ago`;
  const today = new Date(now);
  const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const hours = Math.floor(minutes / 60);
  if (at.getTime() >= startOfDay) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.ceil((startOfDay - at.getTime()) / 86_400_000);
  if (days <= 1) return "Yesterday";
  if (days < 7) return DAYS[at.getDay()];
  return `${MONTHS[at.getMonth()]} ${at.getDate()}`;
}

/** Time played: "14 h", "45 min", nothing for a game not played yet. */
export function hoursWords(minutes: number): string {
  if (!(minutes > 0)) return "";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  return `${Math.round(minutes / 60)} h`;
}

/** A plain key for matching a game on this PC with its file on RomM: case, marks and tags off. */
export function nameKey(name: string): string {
  return name.toLowerCase().replace(/\s*[([].*?[)\]]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** The RomM ids a game of the page stands for: a tile's own, or the console's server games with the same name. */
export function romIdsOf(game: PageGame, server: readonly ServerRom[]): number[] {
  if (game.server) {
    const id = Number(game.id.replace(/^romm:/, ""));
    return Number.isFinite(id) ? [id] : [];
  }
  const key = nameKey(game.name);
  return server.filter((rom) => nameKey(rom.name) === key).map((rom) => rom.id);
}

/** The chips: All first, then each of his collections that has games of this console, in RomM's order. */
export function collectionChips(games: readonly PageGame[], server: readonly ServerRom[], collections: readonly RommCollection[]): Chip[] {
  const chips: Chip[] = [{ id: null, name: "All", count: games.length }];
  if (!collections.length) return chips;
  const ids = games.map((game) => new Set(romIdsOf(game, server)));
  for (const collection of collections) {
    const inside = new Set(collection.romIds);
    const count = ids.filter((set) => [...set].some((id) => inside.has(id))).length;
    if (count > 0) chips.push({ id: collection.id, name: collection.name, count });
  }
  return chips;
}

/** The games a chip shows (All: every one). */
export function pickGames<T extends PageGame>(games: readonly T[], server: readonly ServerRom[], collection: RommCollection | null): T[] {
  if (!collection) return [...games];
  const inside = new Set(collection.romIds);
  return games.filter((game) => romIdsOf(game, server).some((id) => inside.has(id)));
}

/** Core 3.3.0 (3.2.0 tour E2, board Tour32Tabs): nothing is hidden any more. A console with nothing on this PC shows every
 *  game with a one-line note; this only says whether that note shows. */
export function nothingHere(games: readonly PageGame[]): boolean {
  return games.length > 0 && games.every((game) => game.server);
}

/** Core 3.3.0 (E2): the games in the grid: the ones on this PC first, each group in the order it came (A to Z); with
 *  "Only on this PC" (X, saved per console) only those. */
export function hereFirst<T extends PageGame>(games: readonly T[], onlyHere = false): T[] {
  const here = games.filter((game) => !game.server);
  return onlyHere ? here : [...here, ...games.filter((game) => game.server)];
}

/** Core 3.4.0 (tour 24, board M34Emulation): the grid's order on a console page. "played" (the default): the game played
 *  last comes first, then the others he has played, newest first, then the rest of what's on this PC, then his server's;
 *  "az": the games on this PC first, each group as it came (A to Z). Only on this PC keeps just this PC's games. */
export type PageOrder = "played" | "az";
export function pageOrder<T extends PageGame>(games: readonly T[], onlyHere = false, order: PageOrder = "played"): T[] {
  const here = games.map((game, at) => ({ game, at })).filter(({ game }) => !game.server);
  if (order === "played") here.sort((a, b) => (b.game.lastPlayed ?? 0) - (a.game.lastPlayed ?? 0) || a.at - b.at);
  const first = here.map(({ game }) => game);
  return onlyHere ? first : [...first, ...games.filter((game) => game.server)];
}

/** Core 3.4.0 (board M34Emulation): the tile that carries "Continue": the console's game on this PC played last. */
export function continueTile<T extends PageGame>(games: readonly T[]): T | undefined {
  return continueGames(games, 1)[0];
}

/** Core 3.4.0 (board M34Emulation, X sheet): the line under the sheet's title, "39 games, 3 on this PC". */
export function sheetCount(total: number, here: number): string {
  const games = total === 1 ? "1 game" : `${total} games`;
  return here > 0 && here < total ? `${games}, ${here} on this PC` : here === total && total > 0 ? `${games}, all on this PC` : games;
}

/** Core 3.3.0 (E2): the "On this PC" row under the name: the console's installed games, most recently played first, then A to Z. */
export function onThisPc<T extends PageGame>(games: readonly T[], limit = 8): T[] {
  return games.map((game, at) => ({ game, at })).filter(({ game }) => game.installed && !game.server)
    .sort((a, b) => (b.game.lastPlayed ?? 0) - (a.game.lastPlayed ?? 0) || a.at - b.at).slice(0, limit).map(({ game }) => game);
}

/** Core 3.3.0 (3.2.0 tour E3, board Tour32Console): Continue playing sits beside the name, so it holds two at most. */
export const BESIDE_NAME = 2;

/** 3.3.0 (review): how many of those cards fit beside Continue playing (`beside` cards of it): the page is about 113 rem wide,
 *  a small card 13.9 rem with its gap, Continue playing 29 rem with one card and 50 with two. More of them slid under its cards. */
export function hereRoom(beside: number): number {
  return beside >= 2 ? 4 : beside === 1 ? 6 : 8;
}

/** The line over the grid: "All 39 games · on this PC first", "Only on this PC · 3", or for a mixed tab "1,240 games · every
 *  console". `shown`: the games the grid really holds, fewer with a RomM chip or a filter on ("5 of 39 games"). */
export function gridCaption(total: number, here: number, onlyHere: boolean, collection: boolean, shown = onlyHere ? here : total): string {
  if (collection) return `${total === 1 ? "1 game" : `${total.toLocaleString("en-US")} games`} · every console`;
  if (onlyHere) return `Only on this PC · ${shown}`;
  if (shown < total) return `${shown} of ${total} games`;
  return here > 0 && here < total ? `All ${total} games · on this PC first` : `All ${total} games`;
}

/** Where the focus can be on the page's top part, top to bottom. */
export type HeadRow = "setup" | "continue" | "here" | "chips" | "empty" | "name"; // "name": 3.4.0, see consolePage.tsx
/** Core 3.2.0 (tour E3, board Tour31Cores): `setup`, a console that isn't ready gets its one button first, focused first.
 *  Core 3.3.0 (board Tour32Console): `here`, the On this PC row; `empty` only for a console with no games at all. */
export function headRows(continueCount: number, chipCount: number, empty: boolean, setup = false, hereCount = 0): HeadRow[] {
  const rows: HeadRow[] = [];
  if (setup) rows.push("setup");
  if (continueCount) rows.push("continue");
  if (hereCount) rows.push("here");
  if (empty) rows.push("empty");
  else if (chipCount > 1) rows.push("chips");
  return rows;
}

/** Each console's colour, for the bloom behind its name (two stops: light and deep). Others get Core's crimson. */
const COLORS: Record<string, [string, string]> = {
  nes: ["#c8323c", "#4a0f18"], fds: ["#c8783c", "#4a2a10"], snes: ["#6a5acd", "#1c1446"], n64: ["#2f9a57", "#0c3420"],
  gc: ["#6a4fc8", "#1a1046"], wii: ["#5ab4e0", "#0e3048"], wiiu: ["#1fa0c8", "#06303f"], gb: ["#8aa83a", "#25300c"],
  gbc: ["#b04ab8", "#2e0c34"], gba: ["#5a4fd0", "#16114a"], nds: ["#8a94b8", "#232842"], "3ds": ["#d84a4a", "#3c0c10"],
  switch: ["#e0443a", "#3e0c0c"], ps1: ["#8a8fa0", "#22252e"], ps2: ["#2f5ad0", "#0c1846"], ps3: ["#3a3f4a", "#101216"],
  ps4: ["#1f6fe0", "#08204a"], psp: ["#5a6a8a", "#161c2a"], vita: ["#2f7ae0", "#0c2450"], "master-system": ["#d03a3a", "#3a0c0c"],
  "mega-drive": ["#3a6ad0", "#0c1c46"], saturn: ["#4a5ac0", "#121640"], dreamcast: ["#e0782e", "#46200a"],
  xbox: ["#3fa03a", "#0e300c"], xbox360: ["#7ac83a", "#1e3a0c"], arcade: ["#e0a12e", "#7a2f12"],
  // Core 3.3.0 (board T25Systems): Sega's blue, orange and beige for the others.
  "sega-cd": ["#2F7BFF", "#0b2c6b"], fbneo: ["#FF8A3C", "#5a2408"], dos: ["#c9b48f", "#4a3214"], scummvm: ["#FF8A3C", "#5c2a0c"],
};
/** Core 3.3.0: the word before the count on the four new systems' pages ("RetroArch · 14 games on this PC"). */
const KINDS: Record<string, string> = { "sega-cd": "RetroArch", fbneo: "Arcade", dos: "RetroArch", scummvm: "Point and click" };
export const systemKind = (console: string): string | null => KINDS[console] ?? null;
export function consoleColors(console: string): [string, string] {
  return COLORS[console] ?? ["#E0314A", "#3a0a12"];
}

/** Picture styles the page offers, and which fit this console (the console look draws a tube TV or a handheld's screen). */
export type Look = "sharp" | "tube" | "handheld";
const HANDHELD_SCREENS = new Set(["gb", "gbc", "gba"]);
const TUBE_CONSOLES = new Set(["nes", "fds", "snes", "master-system", "mega-drive", "n64", "ps1", "saturn", "sega-cd"]);
export function lookFits(console: string, look: Look): boolean {
  if (look === "sharp") return true;
  return look === "handheld" ? HANDHELD_SCREENS.has(console) : TUBE_CONSOLES.has(console);
}
/** The look on show, from the console look switch (on: its tube TV or handheld screen; off: sharp). */
export function lookOf(console: string, lookOn: boolean): Look {
  if (!lookOn) return "sharp";
  return HANDHELD_SCREENS.has(console) ? "handheld" : TUBE_CONSOLES.has(console) ? "tube" : "sharp";
}

// ---- Board M31Updates: each emulator Core keeps, and what it can go back to ----

export type VersionRow = { id: string; current: string | null; kept: { version: string; keptAt: number } | null;
  waiting: { version: string; why: string; since: number } | null; held: boolean };
export type VersionState = "current" | "updating" | "waiting" | "back";

/** The word at the right of an emulator's row. */
export function versionState(row: VersionRow, busy: boolean): VersionState {
  if (busy) return "updating";
  if (row.waiting) return "waiting";
  if (row.held) return "back";
  return "current";
}

export const VERSION_WORDS: Record<VersionState, string> = {
  current: "Up to date", updating: "Updating", waiting: "Waiting for the handheld", back: "You went back",
};

/** The second number on the row: the one kept beside it ("newest kept" after going back, since the newer one is kept). */
export function keptWords(row: VersionRow): string {
  if (!row.kept) return "Nothing kept yet";
  return row.held ? "newest kept" : `${row.kept.version} kept`;
}

/** X on a row: going back needs a kept version that is older than the one running. */
export const canGoBack = (row: VersionRow): boolean => !!row.kept && !row.held;
