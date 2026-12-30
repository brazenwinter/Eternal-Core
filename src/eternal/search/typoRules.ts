// Core 4.0.0 (roadmap "Forgiving search"; review 28's Search line): typed search finds a game despite a typo, as voice already
// does. Pure (one import, itself pure), so node tests load it as it is (typoRules.test.mjs).
// - Exact and prefix matches stay first: a typo match only fills in after them, and never pushes one out.
// - Numbers only match themselves.
// - Short words need a closer match: under 4 letters, no typo at all; 4 to 5 letters, one; 6 or more, two. Two letters
//   swapped count as one typo.
// - Every word typed has to match a word of the name (a typo'd word, or the start of one); at least one word has to need
//   the typo (otherwise the plain match already found it).
import { distance } from "../streams/searchRules.ts";

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Typos allowed in a word of this length. */
export function allowed(length: number): number {
  return length < 4 ? 0 : length < 6 ? 1 : 2;
}

/** Edits between two words, with two neighbouring letters swapped counting as one. */
export function edits(a: string, b: string, cap = 3): number {
  const plain = distance(a, b, cap);
  if (plain === 2 && a.length === b.length) {
    const differ = [...a].map((ch, i) => (ch === b[i] ? -1 : i)).filter((i) => i >= 0);
    if (differ.length === 2 && differ[1] === differ[0] + 1 && a[differ[0]] === b[differ[1]] && a[differ[1]] === b[differ[0]]) return 1;
  }
  return plain;
}

/** How a typed word meets a word of the name: 0 the same or its start, n typos, or Infinity. */
function wordCost(typed: string, word: string): number {
  if (word.startsWith(typed)) return 0;
  // Numbers only match themselves, as in voice ("Persona 5" is never "Persona 3").
  if (/\d/.test(typed) || /\d/.test(word)) return Infinity;
  const budget = allowed(typed.length);
  if (!budget) return Infinity;
  // The whole word, or its start as long as what was typed (and one letter either side): "zelad" meets "zelda", "witchr" meets "witcher".
  let best = edits(typed, word, budget);
  for (const length of [typed.length - 1, typed.length, typed.length + 1]) {
    if (length < 3 || length >= word.length) continue;
    best = Math.min(best, edits(typed, word.slice(0, length), budget));
  }
  return best <= budget ? best : Infinity;
}

/** The typos a name needs to match the query, or null when it doesn't match even with typos (or matches without any). */
export function typoCost(name: string, query: string): number | null {
  const typed = fold(query).split(" ").filter(Boolean);
  const words = fold(name).split(" ").filter(Boolean);
  if (!typed.length || !words.length) return null;
  if (fold(name).includes(fold(query))) return null; // the plain match finds it
  let total = 0;
  for (const part of typed) {
    let best = Infinity;
    for (const word of words) best = Math.min(best, wordCost(part, word));
    if (best === Infinity) return null;
    total += best;
  }
  return total > 0 ? total : null;
}

/** The games a typo finds, best first (fewest typos, then the given rank), leaving out those already found plainly. */
export function typoMatches<T extends { id: string; name: string }>(games: readonly T[], query: string, found: ReadonlySet<string>,
  rank: (game: T) => number = () => 0, max = 12): T[] {
  if (fold(query).replace(/ /g, "").length < 4) return [];
  return games.flatMap((game) => {
    if (found.has(game.id)) return [];
    const cost = typoCost(game.name, query);
    return cost == null ? [] : [{ game, cost }];
  }).sort((a, b) => a.cost - b.cost || rank(b.game) - rank(a.game)).slice(0, max).map(({ game }) => game);
}
