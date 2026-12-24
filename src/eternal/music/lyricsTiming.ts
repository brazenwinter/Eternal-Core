// Core 3.1.0 (U3, "Lyrics should scroll and show each highlighted word"): where the song is in its timed lyrics. No free
// source times each word, so the sweep across the lit line is an estimate spread over the line's own length. Pure (no
// imports), so node's test runner reads it (lyricsTiming.test.ts).

export type TimedLine = { text: string; startMs: number; endMs: number };

/** The line being sung at `ms` (the last that has started), or -1 before the first. */
export function lineAt(lines: TimedLine[], ms: number): number {
  let low = 0, high = lines.length - 1, found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].startMs <= ms) { found = mid; low = mid + 1; } else high = mid - 1;
  }
  return found;
}

/** How far across the lit line the sweep is (0 to 1), spread over the line's length (a long gap after the last word
 *  counts at most eight seconds, so the sweep doesn't crawl through an instrumental break). */
export function sweepAt(line: TimedLine | undefined, ms: number): number {
  if (!line) return 0;
  const span = Math.min(Math.max(line.endMs - line.startMs, 300), 8000);
  return Math.max(0, Math.min(1, (ms - line.startMs) / span));
}

/** Each word's share of the sweep, by its letters (a long word takes longer), as [start, end] fractions of the line. */
export function wordSpans(text: string): { word: string; from: number; to: number }[] {
  const words = text.split(/(\s+)/).filter((part) => part.length);
  const weight = (part: string) => /^\s+$/.test(part) ? 0.4 : Math.max(1, part.replace(/[^\p{L}\p{N}]/gu, "").length);
  const total = words.reduce((sum, part) => sum + weight(part), 0) || 1;
  let at = 0;
  return words.map((word) => { const from = at / total; at += weight(word); return { word, from, to: at / total }; });
}
