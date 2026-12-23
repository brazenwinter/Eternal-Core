// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Home): the Continue watching row's rules, kept apart so node's test
// runner reads them (home/continueRules.test.mjs). The same list Streaming's own Continue watching row shows
// (views/StreamingTab.tsx `viewing`): this PC's history and the Stremio account's half-watched titles, newest first,
// one entry per title. Leaf file: no imports.

export type WatchMeta = { id: string; type: string; name: string; poster?: string; background?: string; logo?: string };
export type WatchHistory = { meta: WatchMeta; videoId: string; videoTitle: string; position: number; duration: number; updated: number };
export type WatchAccount = WatchMeta & { videoId?: string; position?: number; duration?: number; lastWatched?: string };
export type ContinueEntry = { meta: WatchMeta; videoId: string; title: string; position: number; duration: number; updated: number };

/** Up to `limit` titles to carry on with, newest first; a title seen twice keeps its newest place. */
export function continueList(history: readonly WatchHistory[], account: readonly WatchAccount[], limit = 12): ContinueEntry[] {
  const all: ContinueEntry[] = [];
  for (const item of history) {
    if (!item?.meta?.id || !(item.duration > 0)) continue;
    all.push({ meta: item.meta, videoId: item.videoId, title: item.videoTitle, position: item.position, duration: item.duration, updated: item.updated || 0 });
  }
  for (const item of account) {
    if (!item?.id || !item.videoId || !item.position || !item.duration || item.position >= item.duration - 5) continue;
    const at = Date.parse(item.lastWatched ?? "");
    all.push({ meta: { id: item.id, type: item.type, name: item.name, poster: item.poster }, videoId: item.videoId, title: item.name,
      position: item.position, duration: item.duration, updated: Number.isFinite(at) ? at : 0 });
  }
  all.sort((a, b) => b.updated - a.updated);
  const seen = new Set<string>();
  const out: ContinueEntry[] = [];
  for (const entry of all) {
    const key = `${entry.meta.type}:${entry.meta.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Finished (the last 5 % or under a minute left): Streaming moves it on to the next episode itself.
    if (entry.position >= entry.duration * 0.95 || entry.duration - entry.position < 60) continue;
    out.push(entry);
    if (out.length >= limit) break;
  }
  return out;
}

/** "23 min left" or "1 h 5 min left". */
export function leftText(entry: Pick<ContinueEntry, "position" | "duration">): { h: number; m: number } {
  const minutes = Math.max(1, Math.round((entry.duration - entry.position) / 60));
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

/** How far along, 0 to 1. */
export const progressOf = (entry: Pick<ContinueEntry, "position" | "duration">) =>
  entry.duration > 0 ? Math.min(1, Math.max(0, entry.position / entry.duration)) : 0;

/** Core 2.4.0: Home's first row is labelled like the Quick Resume widget. 2.5.0 (2.4.0 tour, his correction of 22 Dec):
 *  Home's own row says only "Quick Resume", and only while the focused tile is a suspended game; any other game shows
 *  no label. The Control Center's Quick Resume widget keeps its own words (controlCenter/cc24.ts, unchanged). */
export function shelfLabel(focusedSuspended: boolean): "Quick Resume" | null {
  return focusedSuspended ? "Quick Resume" : null;
}
