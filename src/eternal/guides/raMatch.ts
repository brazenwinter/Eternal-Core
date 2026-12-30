// Core 4.0.0 (guide slice, board M40Guide): which RetroAchievements guide goes with a game. Pure, so guideRules.test.mjs
// runs it with node.
//
// Only about a hundred of the wiki's pages link their own game on RetroAchievements, and the console pages link some
// more (scripts/eternal/ra_guides_index.mjs keeps both). So: a game Core knows the RetroAchievements id of is matched by
// that id first; failing that, by its title and console. A title match is "unsure" unless the console agrees and the
// names are the same; the page then says so ("This guide may be for another version").
import { RA_GUIDE_INDEX, type RaIndexRow } from "./raIndex.ts";

export type GuideMatch = { page: string; how: "link" | "title"; unsure: boolean };
export type GuideGame = { name: string; raId?: number | null; console?: string | null };

/** The wiki's names for consoles, as written in page names, to Core's console ids (emulation_catalog.rs). */
const CONSOLES: Record<string, string> = {
  "nes": "nes", "famicom": "nes", "snes": "snes", "super nintendo": "snes", "super famicom": "snes", "n64": "n64", "nintendo 64": "n64",
  "gamecube": "gc", "gc": "gc", "ngc": "gc", "wii": "wii", "wii u": "wiiu", "game boy": "gb", "gb": "gb", "game boy color": "gbc", "gbc": "gbc",
  "game boy advance": "gba", "gba": "gba", "nds": "nds", "ds": "nds", "nintendo ds": "nds", "3ds": "3ds", "playstation": "ps1",
  "psx": "ps1", "ps1": "ps1", "psone": "ps1", "playstation 2": "ps2", "ps2": "ps2", "playstation portable": "psp", "psp": "psp",
  "master system": "master-system", "sms": "master-system", "genesis": "mega-drive", "mega drive": "mega-drive", "megadrive": "mega-drive",
  "md": "mega-drive", "sega cd": "sega-cd", "mega cd": "sega-cd", "saturn": "saturn", "sega saturn": "saturn", "dreamcast": "dreamcast",
  "dc": "dreamcast", "arcade": "arcade",
};

/** Lower case, accents and punctuation gone, "&" as "and", Roman numerals II to X as digits. */
export function foldTitle(text: string): string {
  const roman: Record<string, string> = { ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10" };
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’'`]/g, "").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ").trim().split(" ").map((word) => roman[word] ?? word).join(" ")
    .replace(/^the /, "").replace(/ the$/, "");
}

/** A page name as a title and the console its brackets name: "Okami-(PlayStation-2)" → "okami", "ps2". */
export function readPageName(page: string): { title: string; console: string | null; subset: boolean; wip: boolean } {
  let text = page.replace(/‐/g, "\u0000").replace(/-/g, " ").replace(/\u0000/g, "-");
  const wip = /\(WIP\)/i.test(text);
  text = text.replace(/\(WIP\)/gi, " ").replace(/~[^~]*~/g, " ");
  const subset = /\bsubset\b/i.test(text);
  text = text.replace(/\[[^\]]*\]/g, " ");
  let console: string | null = null;
  text = text.replace(/\(([^)]*)\)/g, (_all, inside: string) => {
    const named = CONSOLES[foldTitle(inside)] ?? inside.split(/\s+and\s+|\s*&\s*|\s*\/\s*/).map((part) => CONSOLES[foldTitle(part)]).find(Boolean);
    if (named && !console) console = named;
    return " ";
  });
  // What the page is, rather than the game's name.
  text = text.replace(/\b(?:missable achievements guide|achievement guide|achievements guide|mastery roadmap|roadmap|walkthrough|guide|full)\b/gi, " ")
    .replace(/\s+-\s*$/g, " ").replace(/\s+-\s+(?=\s|$)/g, " ");
  return { title: foldTitle(text), console, subset, wip };
}

type Row = { page: string; ids: number[]; console: string | null; linked: boolean; title: string; subset: boolean; wip: boolean };
let rows: Row[] | null = null;
function indexRows(index: RaIndexRow[]): Row[] {
  return index.map(([page, ids, console, linked]) => {
    const read = readPageName(page);
    return { page, ids, console: console ?? read.console, linked: !!linked, title: read.title, subset: read.subset, wip: read.wip };
  });
}

/** The guide for a game: by its RetroAchievements id first, then by title and console. */
export function matchGuide(game: GuideGame, index: RaIndexRow[] = RA_GUIDE_INDEX): GuideMatch | null {
  const list = index === RA_GUIDE_INDEX ? (rows ??= indexRows(index)) : indexRows(index);
  const byWorst = (a: Row, b: Row) => Number(a.wip) - Number(b.wip) || Number(b.linked) - Number(a.linked) || a.ids.length - b.ids.length;
  if (game.raId) {
    const linked = list.filter((row) => row.ids.includes(game.raId!)).sort(byWorst);
    if (linked.length) return { page: linked[0].page, how: "link", unsure: false };
  }
  const wanted = foldTitle(game.name.replace(/[™®©]/g, ""));
  if (wanted.length < 2) return null;
  const subsetWanted = /\bsubset\b/i.test(game.name);
  const candidates = list.filter((row) => row.subset === subsetWanted && row.title.length > 1);
  const exact = candidates.filter((row) => row.title === wanted);
  const sameConsole = (row: Row) => !!game.console && row.console === game.console;
  const otherConsole = (row: Row) => !!game.console && !!row.console && row.console !== game.console;
  const pick = (found: Row[], sure: boolean): GuideMatch | null => {
    const usable = found.filter((row) => !otherConsole(row)).sort((a, b) => Number(sameConsole(b)) - Number(sameConsole(a)) || byWorst(a, b));
    if (!usable.length) return null;
    const best = usable[0];
    return { page: best.page, how: "title", unsure: !(sure && sameConsole(best)) || usable.filter(sameConsole).length > 1 };
  };
  const strict = pick(exact, true);
  if (strict) return strict;
  // A title that begins with the game's whole name ("Okami" ↔ "Okami HD") or the other way round, at word bounds.
  // Never across a number or a long subtitle: "Crash Bandicoot" is not "Crash Bandicoot 2: Cortex Strikes Back".
  const closeEnough = (long: string, short: string) => {
    if (!long.startsWith(short + " ")) return false;
    const extra = long.slice(short.length + 1).split(" ");
    return extra.length <= 2 && !extra.some((word) => /^\d+$/.test(word));
  };
  const near = candidates.filter((row) => closeEnough(row.title, wanted) || closeEnough(wanted, row.title));
  return pick(near, false);
}
