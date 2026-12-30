// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Home): the Continue watching row's rules, kept apart so node's test
// runner reads them (home/continueRules.test.mjs). The same list Streaming's own Continue watching row shows
// (views/StreamingTab.tsx `viewing`): this PC's history and the Stremio account's half-watched titles, newest first,
// one entry per title. Leaf file: no imports.

export type WatchVideo = { id: string; thumbnail?: string };
export type WatchMeta = { id: string; type: string; name: string; poster?: string; background?: string; logo?: string;
  /** Stremio's shape of `poster`: "landscape" means the poster itself is wide art. */ posterShape?: string; videos?: readonly WatchVideo[] };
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

/** 3.1.0 (3.0.0 tour H1, board Tour30Home): how far Home's stage (its art, hero and shelf) slides up while Continue
 *  watching is up, so the whole shelf sits above the row: the row's top (where its fade starts) less the shelf's bottom,
 *  both measured from the foot of the screen in px. Never negative: a short row moves nothing. */
export function stageLift(input: { rowHeight: number; rowBottom: number; shelfBottom: number; gap?: number }): number {
  const lift = input.rowBottom + input.rowHeight - input.shelfBottom + (input.gap ?? 0);
  return Number.isFinite(lift) ? Math.max(0, Math.round(lift)) : 0;
}

// ——— 3.1.0 (his words, 23 Dec: "The main problem with continue watching was the artwork getting cut off") ———
// The cut: a title Stremio's account knows (watched on the phone, or last on another device) comes with its portrait poster
// only (the account's library item has no background: asterApi.ts CinemaAccountItem), and 3.0.0 drew that poster with
// object-fit: cover in a 16:9 tile, so only its middle third showed (Miles with no head in Into the Spider-Verse; heads cut in
// The Falcon and the Winter Soldier). Now: real wide art first, a poster only ever shown whole.

/** Where a tile's picture came from, for `[core:home] continue art: <title> <source>`. */
export type ArtSource = "episode" | "episode-cinemeta" | "background" | "landscape" | "background-known" | "background-cinemeta" | "poster" | "none";
export type ArtPick = { src: string; source: ArtSource };

const IMDB = /^tt\d+$/;
const EPISODE = /^(tt\d+):(\d+):(\d+)$/;

/** The wide pictures to try for a tile, best first (each is checked to really be wide when it loads), and the poster to show
 *  whole (on a blurred copy of itself) if none of them is. `known` is what this PC knows of the same title (Streaming's own
 *  history and library keep the full Cinemeta meta, background and episodes included).
 *  Order: the episode's own thumbnail for a series (the item you're on), the title's background, a poster Stremio marks as
 *  landscape, the background this PC knew, then Cinemeta's background for an IMDb id (images.metahub.space, the same host
 *  Stremio's posters come from). */
export function continueArt(entry: Pick<ContinueEntry, "meta" | "videoId">, known?: WatchMeta | null): { wide: ArtPick[]; poster: string | null } {
  const { meta } = entry;
  const picks: ArtPick[] = [];
  const add = (src: string | null | undefined, source: ArtSource) => {
    if (typeof src === "string" && /^(https?:|data:|asset:|[a-z]:[\\/]|\/)/i.test(src.trim()) && !picks.some((pick) => pick.src === src.trim())) picks.push({ src: src.trim(), source });
  };
  if (meta.type === "series" && entry.videoId) {
    const video = meta.videos?.find((item) => item.id === entry.videoId) ?? known?.videos?.find((item) => item.id === entry.videoId);
    add(video?.thumbnail, "episode");
    const parts = EPISODE.exec(entry.videoId);
    if (parts) add(`https://episodes.metahub.space/${parts[1]}/${parts[2]}/${parts[3]}/w780.jpg`, "episode-cinemeta");
  }
  add(meta.background, "background");
  if (meta.posterShape === "landscape") add(meta.poster, "landscape");
  add(known?.background, "background-known");
  if (IMDB.test(meta.id)) add(`https://images.metahub.space/background/medium/${meta.id}/img`, "background-cinemeta");
  const poster = meta.posterShape === "landscape" ? null : meta.poster ?? known?.poster ?? null;
  return { wide: picks, poster };
}

/** Which source a loaded picture was (the tile's Img reports the candidate it showed). */
export function artSourceOf(wide: readonly ArtPick[], src: string): ArtSource {
  return wide.find((pick) => pick.src === src)?.source ?? "background";
}

/** The log line for a tile's picture (one per title and source per run). */
export const artLine = (title: string, source: ArtSource) => `[core:home] continue art: ${title} ${source}`;

/** What this PC knows of each title (by "type:id"), from Streaming's history and library: the first meta with wide art or
 *  episode thumbnails wins. An account-only entry borrows its background from here. */
export function knownMetas(metas: readonly (WatchMeta | null | undefined)[]): Record<string, WatchMeta> {
  const out: Record<string, WatchMeta> = {};
  for (const meta of metas) {
    if (!meta?.id || !meta.type) continue;
    const key = `${meta.type}:${meta.id}`;
    const had = out[key];
    if (!had) { out[key] = { id: meta.id, type: meta.type, name: meta.name, poster: meta.poster, background: meta.background, videos: meta.videos }; continue; }
    had.background ??= meta.background;
    had.poster ??= meta.poster;
    if (!had.videos?.length && meta.videos?.length) had.videos = meta.videos;
  }
  return out;
}

/** Core 4.0.0 (his 3.5.0 tour, item 3, proven at his TV's 1280x720): while Continue watching is up, the games row must stay
 *  clear of the top bar with the room the row now leaves. All in rem (1rem = 10.67 CSS px at 1280x720, 16 at 1080p): the
 *  screen's height, the row's height and how far up it sits, where the games row ends and how tall it is, the gap between
 *  the two rows and where the top bar ends. The hero (name and logo) fades away, so it may go under the top bar. */
export function continueRoom(input: { screen: number; rowHeight: number; rowBottom: number; shelfBottom: number; shelfHeight: number; gap: number; topBar: number }) {
  const lift = input.rowBottom + input.rowHeight - input.shelfBottom + input.gap;
  const shelfTop = input.screen - input.shelfBottom - input.shelfHeight - Math.max(0, lift);
  const rowTop = input.screen - input.rowBottom - input.rowHeight;
  const shelfEnd = input.screen - input.shelfBottom - Math.max(0, lift);
  return { lift: Math.max(0, lift), shelfTop, between: rowTop - shelfEnd, clearOfTopBar: shelfTop >= input.topBar };
}
