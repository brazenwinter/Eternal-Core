// Core 3.4.0 (drawing 29, board M34Left; tour 29): each show in Continue watching has its episode list read once a day (from
// Cinemeta, which Core already reads when a show opens), so the row can say how many episodes are left and how many are
// new, a show with new episodes moves to the front, and its posters carry a "New" mark. One request at a time, a second
// apart; only the episodes' ids, numbers and dates are kept, in this page's storage.
import { create } from "zustand";
import { api } from "../../api";
import { CINEMETA, getTitleMetadata, type Meta } from "../../stremio";
import { due, episodeCounts, type EpisodeCounts, type EpisodeLite } from "./episodesLeftRules";

const KEY = "core.showEpisodes";
type Known = { at: number; videos: EpisodeLite[] };
type Watched = { videoId: string; updated: number };
type State = { known: Record<string, Known>; watched: Record<string, Watched> };

function load(): Record<string, Known> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}

export const useShowEpisodes = create<State>(() => ({ known: load(), watched: {} }));

type Videos = readonly EpisodeLite[] | undefined;
const lite = (videos: Videos): EpisodeLite[] => (videos ?? []).map(({ id, season, episode, number, released }) => ({ id, season, episode, number, released }));
const keyOf = (meta: { id: string }) => meta.id;

let queue: Meta[] = [];
/** When each show was last asked for this run, so one that fails isn't asked again before the day is out. */
const asked = new Map<string, number>();
let running = false;
async function drain() {
  if (running) return;
  running = true;
  while (queue.length) {
    const meta = queue.shift()!;
    try {
      const found = await getTitleMetadata(CINEMETA, meta, true);
      const videos = lite(found?.meta?.videos);
      if (videos.length) {
        const known = { ...useShowEpisodes.getState().known, [keyOf(meta)]: { at: Date.now(), videos } };
        // Shows no longer watched for 60 days drop out, so the store stays small.
        const trimmed = Object.fromEntries(Object.entries(known).filter(([, value]) => Date.now() - value.at < 60 * 24 * 60 * 60 * 1000));
        useShowEpisodes.setState({ known: trimmed });
        try { localStorage.setItem(KEY, JSON.stringify(trimmed)); } catch { /* full: it lasts this run */ }
      }
    } catch { api.log("info", `[core:streams] episodes left: couldn't read ${meta.name}'s episodes; tried again tomorrow`); }
    await new Promise((resolve) => window.setTimeout(resolve, 1_000));
  }
  running = false;
}

/** Continue watching's shows: their place (for "new since") and a daily look at their episodes. */
export function followShows(entries: readonly { meta: { id: string; type: string; name: string; videos?: Videos }; videoId?: string; updated?: number }[]) {
  const now = Date.now();
  const state = useShowEpisodes.getState();
  const watched = { ...state.watched };
  let changed = false;
  for (const entry of entries) {
    if (entry.meta.type !== "series" || !entry.videoId) continue;
    const key = keyOf(entry.meta);
    const before = watched[key];
    if (!before || before.videoId !== entry.videoId || before.updated !== (entry.updated ?? 0)) {
      watched[key] = { videoId: entry.videoId, updated: entry.updated ?? 0 };
      changed = true;
    }
    if (due(state.known[key]?.at, now) && due(asked.get(key), now) && !queue.some((meta) => meta.id === entry.meta.id)) {
      asked.set(key, now);
      queue.push({ id: entry.meta.id, type: entry.meta.type, name: entry.meta.name } as Meta);
    }
  }
  if (changed) useShowEpisodes.setState({ watched });
  void drain();
}

function countsFrom(state: State, id: string, fallback?: Videos): EpisodeCounts | null {
  const watched = state.watched[id];
  if (!watched) return null;
  const videos = state.known[id]?.videos ?? (fallback ? lite(fallback) : undefined);
  return episodeCounts(videos, watched.videoId, watched.updated, Date.now());
}

/** How many are left for a show he's watching (null: a film, or Core can't count). */
export function useEpisodeCounts(meta: { id: string; type: string; videos?: Videos }): EpisodeCounts | null {
  const known = useShowEpisodes((state) => state.known[meta.id]);
  const watched = useShowEpisodes((state) => state.watched[meta.id]);
  if (meta.type !== "series" || !watched) return null;
  return episodeCounts(known?.videos ?? (meta.videos ? lite(meta.videos) : undefined), watched.videoId, watched.updated, Date.now());
}

/** Tour 29: a show with episodes out since he last watched it. */
export function useFreshShow(meta: { id: string; type: string }): boolean {
  return useShowEpisodes((state) => meta.type === "series" && (countsFrom(state, meta.id)?.fresh ?? 0) > 0);
}

/** The same, read once (for ordering lists). */
export function freshShow(id: string): boolean {
  return (countsFrom(useShowEpisodes.getState(), id)?.fresh ?? 0) > 0;
}
