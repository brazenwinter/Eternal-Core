// Core 3.4.0 (drawing 38, board M34Discover; his 3.3.0 tour, point 30): Discover and Search are one page. These are its small
// rules, pure with no imports (searchRules.test.mjs).

/** Lower case, accents and punctuation gone, single spaces. */
export function plain(text: string): string {
  return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Edit distance (Levenshtein), capped: anything over `cap` reads as cap + 1. */
export function distance(a: string, b: string, cap = 6): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const value = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      next.push(value);
      if (value < low) low = value;
    }
    if (low > cap) return cap + 1;
    row = next;
  }
  return row[b.length];
}

/** "Did you mean …?": the known title closest to what was typed, when it is close enough (about two letters in five
 *  wrong at most, never the same words), or null. Titles Core already shows (Home's rows, Continue watching, Library). */
export function didYouMean(query: string, titles: readonly string[]): string | null {
  const wanted = plain(query);
  if (wanted.length < 3) return null;
  const allowed = Math.max(1, Math.ceil(wanted.length * 0.4));
  let best: { title: string; score: number } | null = null;
  const seen = new Set<string>();
  for (const title of titles) {
    const name = plain(title);
    if (!name || seen.has(name) || name === wanted) continue;
    seen.add(name);
    const score = distance(wanted, name, allowed);
    if (score <= allowed && (!best || score < best.score)) best = { title, score };
  }
  return best?.title ?? null;
}

/** B on the merged page: clear the word first, then go back as usual. */
export function backClears(text: string, query: string): boolean {
  return !!(text.trim() || query.trim());
}
