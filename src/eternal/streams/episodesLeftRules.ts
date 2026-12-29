// Core 3.4.0 (drawing 29, board M34Left; his 3.3.0 tour, point 29: "New episodes not indicated"): how many episodes are
// left after the one he's on, and how many came out since he last watched. Core 3.5.0 (drawing 56): a card shows only
// "New episode", "2 left" or "1 left" (cardMark); the hero's lines about where he is are gone (it's under the card once). Pure, no imports, so node's test runner reads it
// (episodesLeftRules.test.mjs). Only episodes already out count; specials (season 0) and episodes without a date don't.
// It says nothing rather than guess: a film, or a show whose list doesn't hold the episode he's on, gets no count.

export type EpisodeLite = { id: string; season?: number; episode?: number; number?: number; released?: string };
export type EpisodeCounts = { left: number; fresh: number };

/** The episodes that count, in watching order: season above 0, a real date that has passed. */
export function countable(videos: readonly EpisodeLite[] | undefined, now: number): EpisodeLite[] {
  if (!Array.isArray(videos)) return [];
  const number = (video: EpisodeLite) => [video.episode, video.number].find((value) => typeof value === "number" && Number.isFinite(value)) ?? 0;
  return videos.filter((video) => {
    if (!video || typeof video.id !== "string" || !(typeof video.season === "number" && video.season > 0)) return false;
    const day = typeof video.released === "string" ? Date.parse(video.released) : NaN;
    return Number.isFinite(day) && day <= now;
  }).sort((a, b) => (a.season! - b.season!) || number(a) - number(b));
}

/** Left after `currentId`, and of those, how many came out after `lastWatched` (ms). Null when Core can't count. */
export function episodeCounts(videos: readonly EpisodeLite[] | undefined, currentId: string | undefined, lastWatched: number, now: number): EpisodeCounts | null {
  if (!currentId) return null;
  const list = countable(videos, now);
  const at = list.findIndex((video) => video.id === currentId);
  if (at < 0) return null;
  const after = list.slice(at + 1);
  const fresh = lastWatched > 0 ? after.filter((video) => Date.parse(video.released!) > lastWatched).length : 0;
  return { left: after.length, fresh };
}

/** Core 3.5.0 (his 3.4.0 tour, note 22: "Only indicator should be shown is new episode or countdown starting at less than 3
 *  remaining"; drawing 56 T34Stremio, which replaces drawing 29): all a card can say about episodes. One came out since he
 *  last watched: "New episode". Only two or one left: "2 left", "1 left". Everything else, nothing at all (no "94 left"
 *  and no mark on the newest episode either). One mark a card at most, the news first. */
export type CardMark = "new" | "2 left" | "1 left";
export function cardMark(counts: EpisodeCounts | null): CardMark | null {
  if (!counts) return null;
  if (counts.fresh > 0) return "new";
  if (counts.left === 2) return "2 left";
  if (counts.left === 1) return "1 left";
  return null;
}

/** "S2 E3, 23 min left", "48 min left", "1 h 4 min left": the one line under a Continue watching card (drawing 56). */
export function cardLine(entry: { videoId?: string; position: number; duration: number; type: string }, left: string | undefined): string {
  const match = entry.type === "series" && entry.videoId ? /:(\d+):(\d+)$/.exec(entry.videoId) : null;
  const code = match ? `S${Number(match[1])} E${Number(match[2])}` : undefined;
  return [code, left].filter(Boolean).join(", ");
}

/** Tour 29: shows with new episodes since he last watched move to the front of Continue watching; the rest keep their order. */
export function freshFirst<T>(list: readonly T[], isFresh: (item: T) => boolean): T[] {
  return [...list.filter(isFresh), ...list.filter((item) => !isFresh(item))];
}

/** One look a day per show. */
export const RECHECK_MS = 24 * 60 * 60 * 1000;
export function due(checkedAt: number | undefined, now: number): boolean {
  return !checkedAt || now - checkedAt >= RECHECK_MS || checkedAt > now + 60_000;
}
