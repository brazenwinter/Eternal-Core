// Core 3.4.0 (build notes, "Simkl in place of Trakt", his yes 27 Dec 2:50 PM ET): Simkl's saved places join Continue
// watching, and the newer of Simkl and Stremio wins. A place missing on Simkl (a free account keeps them 7 days) never
// erases Core's or Stremio's: the merge only adds, or replaces with something newer. Pure, no imports (simklRules.test.mjs).

/** One saved place as simkl.rs `simkl_playback` gives it: a Stremio id ("tt1" or "tt2:1:3"), progress 0 to 100, and the
 *  title's own Simkl page (Simkl's rule: titles shown from its data link to it). */
export type SimklPlace = { id: string; kind: string; progress: number; paused_at: string; runtime: number | null; title: string;
  episode_title: string | null; page: string | null };

type MetaLike = { id: string; type: string; name: string; poster?: string };
type EntryLike<M extends MetaLike> = { meta: M; videoId: string; videoTitle: string; position: number; duration: number; updated: number };

/** Cinemeta's own poster for an IMDb id (portrait, so it is never cropped into a wide tile). */
export const cinemetaPoster = (imdb: string) => `https://images.metahub.space/poster/small/${imdb}/img`;

/** Simkl's places folded into Continue watching. Per title the newer place wins: Simkl's when it was saved after Stremio's
 *  last update, Stremio's otherwise. A place with no length to measure it by (neither Stremio's for that same episode nor
 *  Simkl's runtime) is left out, and so is one at the very start or end. Nothing already in the list is ever removed. */
export function mergeSimkl<M extends MetaLike, E extends EntryLike<M>>(entries: readonly E[], places: readonly SimklPlace[], shell: (place: SimklPlace, imdb: string) => M): E[] {
  const out = [...entries];
  for (const place of places) {
    const imdb = place.id.split(":")[0];
    const at = Date.parse(place.paused_at);
    if (!imdb || !Number.isFinite(at) || place.progress < 1 || place.progress > 95) continue;
    const index = out.findIndex((entry) => entry.meta.id === imdb);
    const existing = index >= 0 ? out[index] : undefined;
    if (existing && existing.updated >= at) continue;
    const duration = existing && existing.videoId === place.id && existing.duration > 0 ? existing.duration
      : place.runtime && place.runtime > 0 ? place.runtime * 60 : 0;
    if (!duration) continue;
    const entry = { ...(existing ?? {}), meta: existing?.meta ?? shell(place, imdb), videoId: place.id,
      videoTitle: place.episode_title || place.title, position: Math.round(duration * place.progress / 100), duration, updated: at } as E;
    if (existing) out[index] = entry; else out.push(entry);
  }
  return out.sort((a, b) => (b.updated || 0) - (a.updated || 0));
}

/** The Simkl page for a title (IMDb id), from his saved places. */
export function simklPageOf(places: readonly SimklPlace[], imdb: string): string | null {
  for (const place of places) if (place.page && place.id.split(":")[0] === imdb) return place.page;
  return null;
}

/** What to tell Simkl when the player's state changes: start on playing, pause on a pause, nothing twice. */
export function scrobbleAction(before: "start" | "pause" | null, playing: boolean): "start" | "pause" | null {
  const next = playing ? "start" : "pause";
  if (before === next) return null;
  if (!playing && before === null) return null;
  return next;
}

/** Percent watched, 0 to 100, for a scrobble. */
export const percent = (position: number, duration: number) =>
  duration > 0 && Number.isFinite(position) ? Math.max(0, Math.min(100, position / duration * 100)) : 0;

/** Simkl's rule: no background polling; ask on start or a visible action, at most every 15 to 30 minutes. Core: 20. */
export const SIMKL_READ_GAP_MS = 20 * 60_000;
export const simklReadDue = (readAt: number, now: number, force = false) => force || !readAt || now - readAt >= SIMKL_READ_GAP_MS;
