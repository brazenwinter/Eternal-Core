// Core 4.0.0 (guide slice, board M40Guide, loop "Reading a guide" of M40Motion): the rules for reading a guide on the
// monitor. Pure, so guideRules.test.mjs runs it with node.
//
// - Up and Down go from stop to stop: every heading, and every spoiler under it. The dot on the right follows the heading.
// - A opens the spoiler in focus, and only that one: opening another closes the first. Nothing opens by itself.
// - The right stick scrolls inside the part. Nothing ever scrolls by itself.
// - Each game keeps its place (setting guidePlace: game id → guide page, part, offset), the 200 most recent games.
// - "Jump to this part?" is offered when the achievement he just unlocked is named in a heading he isn't reading, once
//   per part, never by reading the game's memory.
// - Asking Jarvis searches the open guide only, on the PC.
import { foldTitle } from "./raMatch.ts";
import type { GuidePart } from "./markdown.ts";

/** Guide text is 52 px at 1080p, about 60 letters a line: Inter's average letter is about half its size. */
export const GUIDE_TEXT_PX = 52;
export const LETTERS_PER_LINE = 60;
export const AVERAGE_LETTER_EM = 0.5;
/** The line's width for a size and a number of letters (1560 px for 52 px and 60 letters). */
export const lineWidth = (fontPx = GUIDE_TEXT_PX, letters = LETTERS_PER_LINE) => Math.round(fontPx * AVERAGE_LETTER_EM * letters);
/** How many letters fit on a line that wide. */
export const lettersPerLine = (widthPx: number, fontPx = GUIDE_TEXT_PX) => Math.floor(widthPx / (fontPx * AVERAGE_LETTER_EM));

// ——— Stops ———

export type Stop = { part: number; spoiler: string | null };
/** Every heading and every spoiler, in reading order. */
export function stopsOf(parts: Pick<GuidePart, "blocks">[]): Stop[] {
  const stops: Stop[] = [];
  parts.forEach((part, index) => {
    stops.push({ part: index, spoiler: null });
    for (const block of part.blocks) if (block.kind === "spoiler") stops.push({ part: index, spoiler: block.id });
  });
  return stops;
}
/** The next stop up or down; it stops at the ends (no wrap: the end of a guide is the end). */
export function moveStop(count: number, at: number, step: -1 | 1): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, at + step));
}
/** The stop for a part's heading. */
export const stopOfPart = (stops: Stop[], part: number) => Math.max(0, stops.findIndex((stop) => stop.part === part && !stop.spoiler));

/** A opens the spoiler in focus; A on the open one closes it. Only one is ever open. */
export function toggleSpoiler(open: string | null, focused: string | null): string | null {
  if (!focused) return open;
  return open === focused ? null : focused;
}

// ——— The place kept per game ———

export type GuidePlace = { page: string; part: number; offset: number; at: number };
export type GuidePlaces = Record<string, GuidePlace>;
export const KEEP_PLACES = 200;

/** Where he was in this game's guide, if it is the same guide. */
export function placeFor(places: GuidePlaces | null | undefined, gameId: string, page: string): GuidePlace | null {
  const place = places?.[gameId];
  return place && place.page === page ? place : null;
}
/** The places with this game's new one; the oldest go past 200 games. */
export function withPlace(places: GuidePlaces | null | undefined, gameId: string, place: GuidePlace, keep = KEEP_PLACES): GuidePlaces {
  const next: GuidePlaces = { ...(places ?? {}), [gameId]: { ...place, part: Math.max(0, Math.floor(place.part)), offset: Math.max(0, Math.round(place.offset)) } };
  const ids = Object.keys(next);
  if (ids.length <= keep) return next;
  ids.sort((a, b) => next[a].at - next[b].at).slice(0, ids.length - keep).forEach((id) => { delete next[id]; });
  return next;
}
/** How far through the guide a part is ("You stopped at The Flooded Hall, 62%"). */
export const progressOf = (part: number, count: number) => count > 1 ? Math.round(part / (count - 1) * 100) : 0;

// ——— Words ———

const STOP = new Set(["the", "a", "an", "of", "to", "in", "on", "at", "and", "or", "for", "is", "are", "be", "it", "its", "this", "that",
  "with", "by", "from", "as", "my", "your", "i", "you", "we", "do", "does", "did", "can", "how", "where", "what", "which", "when", "who",
  "find", "get", "reach", "whats", "wheres", "hows", "there", "here", "about", "please", "jarvis", "show", "me", "tell", "guide", "part"]);
const ORDINALS: Record<string, string[]> = { first: ["1st", "1"], second: ["2nd", "2"], third: ["3rd", "3"], fourth: ["4th", "4"], fifth: ["5th", "5"],
  sixth: ["6th", "6"], seventh: ["7th", "7"], eighth: ["8th", "8"], ninth: ["9th", "9"], tenth: ["10th", "10"] };
const stem = (word: string) => word.length > 4 && word.endsWith("es") && !word.endsWith("ses") ? word.slice(0, -2)
  : word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;

/** The words that matter in a phrase, folded and stemmed ("Where's the second key?" → second, key). */
export function keyWords(text: string): string[] {
  return [...new Set(foldTitle(text).split(" ").filter((word) => word && !STOP.has(word)).map(stem))];
}
/** A word set with ordinals in all their forms ("second" also as "2nd" and "2"). */
function wordSet(text: string): Set<string> {
  const set = new Set<string>();
  for (const word of foldTitle(text).split(" ")) {
    if (!word) continue;
    set.add(stem(word));
    for (const [name, forms] of Object.entries(ORDINALS)) if (word === name || forms.includes(word)) { set.add(name); forms.forEach((form) => set.add(form)); }
  }
  return set;
}

function blockText(block: GuidePart["blocks"][number]): string {
  switch (block.kind) {
    case "p": case "li": return block.text;
    case "row": return block.cells.join(" ");
    case "img": return block.alt;
    case "spoiler": return [block.title, ...block.blocks.map(blockText)].join(" ");
  }
}

// ——— Jarvis: "Where's the second key?" ———

export type Found = { part: number; spoiler: string | null };
/** The part (and the spoiler in it) that best answers a question, searching only this guide. */
export function findInGuide(parts: GuidePart[], question: string): Found | null {
  const wanted = keyWords(question);
  if (!wanted.length) return null;
  let best: (Found & { score: number }) | null = null;
  parts.forEach((part, index) => {
    const heading = wordSet(part.title);
    const body = wordSet(part.blocks.map(blockText).join(" "));
    let spoiler: string | null = null;
    let spoilerHits = 0;
    for (const block of part.blocks) {
      if (block.kind !== "spoiler") continue;
      const title = wordSet(block.title);
      const hits = wanted.filter((word) => title.has(word)).length;
      if (hits > spoilerHits) { spoilerHits = hits; spoiler = block.id; }
    }
    const headingHits = wanted.filter((word) => heading.has(word)).length;
    const covered = wanted.filter((word) => heading.has(word) || body.has(word)).length;
    // At least half of what he asked must be in the part.
    if (covered * 2 < wanted.length || covered === 0) return;
    const score = headingHits * 3 + spoilerHits * 3 + covered;
    if (!best || score > best.score) best = { part: index, spoiler: spoilerHits ? spoiler : null, score };
  });
  const found = best as (Found & { score: number }) | null;
  return found ? { part: found.part, spoiler: found.spoiler } : null;
}

// ——— "Jump to this part?" ———

/** The part an achievement he just unlocked is named in, if it isn't the one open and hasn't been offered before. */
export function partReached(parts: GuidePart[], unlock: string, current: number, offered: ReadonlySet<string>, page: string): number | null {
  const title = foldTitle(unlock);
  const words = keyWords(unlock).filter((word) => word.length >= 4);
  if (!title) return null;
  for (let index = 0; index < parts.length; index++) {
    if (index === current || offered.has(`${page}#${index}`)) continue;
    const heading = foldTitle(parts[index].title);
    const set = wordSet(parts[index].title);
    // The whole name inside the heading (two words or more), or the heading being exactly its name.
    const whole = heading === title || (title.includes(" ") && (` ${heading} `).includes(` ${title} `));
    const shared = words.filter((word) => set.has(word)).length;
    if (whole || (words.length >= 2 && shared >= 2)) return index;
  }
  return null;
}
/** The key that marks a part as offered (so it is never offered twice). */
export const offerKey = (page: string, part: number) => `${page}#${part}`;
