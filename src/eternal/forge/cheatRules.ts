// Core 3.3.0 (board T25Cheats): the rules of Forge's cheats, patches and Cemu graphics packs, kept apart from the page so
// they can be tested on their own (cheatRules.test.mjs). Aster's lists mix them (emulation_game_enhancements): the names and
// what each does to RetroAchievements tell them apart.

export type Improvement = { id: string; name: string; enabled: boolean; retroAchievements: "compatible" | "incompatible" | "unknown" };
export type Lists = { gecko: readonly Improvement[]; patches: readonly Improvement[] };

/** Flycast's own widescreen switch: a picture change that doesn't stop hardcore (Aster's rule, game_enhancements.rs). */
const FREE = "flycast:widescreen";
const PICTURE = /wide\s?-?screen|ultra-?wide|\b(16|21)[:x/]9\b|\baspect\b|\d+\s?fps\b|\bfps\b|\b\d{2,3}\s?(frames|hz)\b|frame\s?rate|interlac|resolution|\bhud\b|anti-?alias|bloom|blur/i;

/** Whether this one stops RetroAchievements' hardcore while it's on. */
export const forbidsHardcore = (entry: Improvement) => entry.retroAchievements === "incompatible" && entry.id !== FREE;

/** Whether it's a Cemu graphics pack. */
export const isPack = (entry: Improvement) => entry.id.startsWith("cemu:");

/** A patch changes the picture or the speed; everything else that hardcore forbids, or that's a typed-in code, is a cheat. */
function isPatch(entry: Improvement, code: boolean): boolean {
  return entry.id === FREE || PICTURE.test(entry.name) || (!code && !forbidsHardcore(entry));
}

const onFirst = (list: Improvement[]) => [...list.filter((entry) => entry.enabled), ...list.filter((entry) => !entry.enabled)];

/** Aster's two lists as the page shows them. */
export function split(lists: Lists | null | undefined): { cheats: Improvement[]; patches: Improvement[]; packs: Improvement[] } {
  const all = [...(lists?.gecko ?? []).map((entry) => ({ entry, code: true })), ...(lists?.patches ?? []).map((entry) => ({ entry, code: false }))];
  const packs = all.filter(({ entry }) => isPack(entry)).map(({ entry }) => entry);
  const rest = all.filter(({ entry }) => !isPack(entry));
  return {
    cheats: rest.filter(({ entry, code }) => !isPatch(entry, code)).map(({ entry }) => entry),
    patches: rest.filter(({ entry, code }) => isPatch(entry, code)).map(({ entry }) => entry),
    packs,
  };
}

/** The first page shows this many cheats, then "All 31 cheats". */
export const FEW = 4;

/** The cheats the page lists. `pinned`: the ids shown first, taken when the page opened, so a switch doesn't move its row. */
export function shownCheats(cheats: readonly Improvement[], all: boolean, query: string, pinned: readonly string[]): Improvement[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (all || words.length) return cheats.filter((entry) => { const name = entry.name.toLowerCase(); return words.every((word) => name.includes(word)); });
  if (cheats.length <= FEW + 1) return [...cheats];
  const first = pinned.map((id) => cheats.find((entry) => entry.id === id)).filter((entry): entry is Improvement => !!entry);
  return first.slice(0, FEW);
}

/** The ids of the cheats shown first: those that are on, then the first of the list. */
export const pinnedCheats = (cheats: readonly Improvement[]) => onFirst([...cheats]).slice(0, FEW).map((entry) => entry.id);

export const countOn = (list: readonly Improvement[]) => list.filter((entry) => entry.enabled).length;

/** Asked once for each game, before the first one that stops hardcore goes on. */
export const asksFirst = (entry: Improvement, on: boolean, game: string, asked: readonly string[]) => on && forbidsHardcore(entry) && !asked.includes(game);

/** Everything "Turn all cheats off" turns off: the cheats that are on, and a patch that stops hardcore too. */
export function toTurnOff(lists: Lists | null | undefined): Improvement[] {
  const { cheats, patches } = split(lists);
  return [...cheats, ...patches.filter(forbidsHardcore)].filter((entry) => entry.enabled);
}

/** The games kept without hardcore (`eternal.cheatGames`, read by emu_launch.rs), after this game's lists were read. Null
 *  when nothing changes. */
export function cheatGamesAfter(list: readonly string[], game: string, lists: Lists): string[] | null {
  const on = [...lists.gecko, ...lists.patches].some((entry) => entry.enabled && forbidsHardcore(entry));
  if (on === list.includes(game)) return null;
  return on ? [...list, game] : list.filter((id) => id !== game);
}

/** The small line under a patch. */
export function patchLine(name: string): string {
  return /\d+\s?fps\b|\b\d{2,3}\s?(frames|hz)\b|frame\s?rate|\bfps\b/i.test(name) ? "Can speed up some scenes" : "Works from the next start";
}

export type PackChoice = { key: string; pack: string; category: string; options: string[]; value: string };
/** A pack's choice, by its own name for it, else the pack's ("Resolution"). */
export const choiceName = (choice: PackChoice) => choice.category || choice.pack;
