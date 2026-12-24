// Core 3.1.0 (U3, "Lyrics should scroll and show each highlighted word"): where the song is in its timed lyrics. No free
// source times each word, so the sweep across the lit line is an estimate spread over the line's own length. Pure (no
// imports), so node's test runner reads it (lyricsTiming.test.ts).
//
// 3.2.0 (3.1.0 tour M3, the word highlight still felt wrong): a smarter estimate. Words share the sweep by syllables
// (vowel groups), not letters; the sweep starts a breath before the line (LEAD_MS); and it runs over the time the words
// would take to sing (about a fifth of a second a syllable), not the whole gap to the next line, so it finishes with the
// singer and holds through an instrumental break. A line whose record stamps each word (enhanced LRC, lyrics.rs) lights
// each word at its own time instead. Plain (untimed) lyrics scroll slowly with the song (plainScrollAt).

export type TimedWord = { text: string; startMs: number };
export type TimedLine = { text: string; startMs: number; endMs: number; words?: TimedWord[] };

/** The sweep starts this long before the line (the eye reads a little ahead of the voice). */
export const LEAD_MS = 150;
/** About how long one sung syllable takes, and a line's least and most sung length. */
const SYLLABLE_MS = 210;
const MIN_SPAN_MS = 400;
const MAX_SPAN_MS = 9000;

/** The line being sung at `ms` (the last that has started), or -1 before the first. */
export function lineAt(lines: TimedLine[], ms: number): number {
  let low = 0, high = lines.length - 1, found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].startMs <= ms) { found = mid; low = mid + 1; } else high = mid - 1;
  }
  return found;
}

/** A word's syllables, roughly: its groups of vowels (y counts), at least one; a silent final "e" doesn't count. */
export function syllables(word: string): number {
  const plain = word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (!plain) return 0;
  if (/^\p{N}+$/u.test(plain)) return Math.max(1, plain.length);
  const groups = plain.replace(/(?<=[^aeiouy])e$/u, "").match(/[aeiouyàáâãäåèéêëìíîïòóôõöùúûüý]+/gu)?.length ?? 0;
  return Math.max(1, groups);
}

/** How long the line's words take to sing (ms), within the line's own length. */
export function sungSpan(line: TimedLine): number {
  const length = Math.max(line.endMs - line.startMs, 0);
  const count = line.text.split(/\s+/).reduce((sum, word) => sum + syllables(word), 0);
  const estimate = Math.min(MAX_SPAN_MS, Math.max(MIN_SPAN_MS, count * SYLLABLE_MS + 250));
  return Math.max(MIN_SPAN_MS, Math.min(length + LEAD_MS, estimate));
}

/** How far across the lit line the sweep is (0 to 1). With word stamps: up to the last word that has started. */
export function sweepAt(line: TimedLine | undefined, ms: number): number {
  if (!line) return 0;
  if (line.words?.length) {
    const spans = wordSpans(line.text).filter((span) => span.word.trim());
    let lit = -1;
    line.words.forEach((word, index) => { if (word.startMs <= ms) lit = index; });
    if (lit < 0) return 0;
    if (lit >= line.words.length - 1) return 1;
    return spans[lit]?.to ?? 1;
  }
  return Math.max(0, Math.min(1, (ms - line.startMs + LEAD_MS) / sungSpan(line)));
}

/** Each word's share of the sweep, by its syllables (a long word takes longer), as [start, end] fractions of the line.
 *  A word is lit once the sweep reaches its start. */
export function wordSpans(text: string): { word: string; from: number; to: number }[] {
  const words = text.split(/(\s+)/).filter((part) => part.length);
  const weight = (part: string) => /^\s+$/.test(part) ? 0.25 : Math.max(1, syllables(part));
  const total = words.reduce((sum, part) => sum + weight(part), 0) || 1;
  let at = 0;
  return words.map((word) => { const from = at / total; at += weight(word); return { word, from, to: at / total }; });
}

/** 3.2.0 (M3): where plain (untimed) lyrics rest, 0 to 1 of their scroll, at `position` seconds into a song `duration`
 *  long: a slow, even scroll that starts after the intro and ends before the outro, so the screen never just sits. */
export function plainScrollAt(position: number, duration: number): number {
  if (!(duration > 0)) return 0;
  const intro = Math.min(12, duration * 0.08), outro = Math.min(20, duration * 0.1);
  const span = Math.max(1, duration - intro - outro);
  return Math.max(0, Math.min(1, (position - intro) / span));
}
