// Core 1.4.0 Streaming tab (signed off 20 Dec, boards T14StreamHome, T14StreamBrowse, T14StreamTitle, T14StreamSearch):
// the small pieces of logic StreamingTab.tsx asks for. Aster mode keeps Aster's own tab; every hook in
// StreamingTab.tsx is behind useCoreMarks().
import { useCallback, useEffect, useRef, useState } from "react";
import type { CinemaHistory, CinemaItem, CinemaWatched } from "../../cinemaState";
import type { CinemaAccountEntry } from "../../asterApi";
import { getCatalogPage, type Catalog, type Meta } from "../../stremio";
import { t } from "../../i18n";

// ---- Words -------------------------------------------------------------------------------------------

/** "S1 · E5" from a Stremio episode id ("tt123:1:5"), or nothing for a film. */
export function episodeCode(videoId: string | undefined, meta: Meta): string | undefined {
  if (meta.type !== "series" || !videoId) return undefined;
  const match = /:(\d+):(\d+)$/.exec(videoId);
  return match ? `S${Number(match[1])} · E${Number(match[2])}` : undefined;
}

/** "22 min left", "1 h 4 min left". */
export function timeLeft(position: number, duration: number): string | undefined {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return undefined;
  const minutes = Math.max(1, Math.round((duration - position) / 60));
  const hours = Math.floor(minutes / 60);
  return hours ? t("{h} h {m} min left", { h: hours, m: minutes % 60 }) : t("{m} min left", { m: minutes });
}

/** "1:28:10". */
export function clockTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Where a Continue Watching card stopped: "S1 · E5 · 22 min left" or "38 min left". */
export function whereYouStopped(entry: Pick<CinemaHistory, "videoId" | "position" | "duration" | "meta">): string {
  return [episodeCode(entry.videoId, entry.meta), timeLeft(entry.position, entry.duration)].filter(Boolean).join(" · ");
}

/** "1 title · 14.2 GB on disk". */
export function storageLine(titles: number, bytes: number, locale: string): string {
  const size = bytes > 0 ? new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1024 ** 3) + " GB" : undefined;
  return [t(titles === 1 ? "{n} title" : "{n} titles", { n: titles }), size && t("{size} on disk", { size })].filter(Boolean).join(" · ");
}

export function bytesText(bytes: number, locale: string): string {
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return bytes >= 1024 ** 3 ? `${number.format(bytes / 1024 ** 3)} GB` : `${number.format(Math.max(1, bytes / 1024 ** 2))} MB`;
}

// ---- Library -----------------------------------------------------------------------------------------

export type LibraryFilter = "all" | "movie" | "series" | "watchlist";

/** Watchlist: saved and not started yet (no session here, nothing to resume, nothing watched on the account). */
export function onWatchlist(item: CinemaItem, id: string, watched: CinemaWatched[], history: CinemaHistory[], account: CinemaAccountEntry[]): boolean {
  if (watched.some((entry) => entry.id === id)) return false;
  if (history.some((entry) => entry.meta.id === item.meta.id && entry.meta.type === item.meta.type)) return false;
  const remote = account.find((entry) => entry.id === item.meta.id && entry.type === item.meta.type);
  return !(remote && ((remote.timesWatched ?? 0) > 0 || !!remote.lastWatched || (remote.position ?? 0) > 0));
}

// ---- Recent searches ---------------------------------------------------------------------------------

const RECENT_KEY = "core.watch.recentSearches";
const recentKey = (profile: string) => `${RECENT_KEY}.${profile}`;

export function readRecentSearches(profile: string): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(recentKey(profile)) ?? "[]");
    return Array.isArray(list) ? list.filter((value): value is string => typeof value === "string" && !!value.trim()).slice(0, 8) : [];
  } catch { return []; }
}

export function rememberRecentSearch(profile: string, text: string): string[] {
  const value = text.trim().slice(0, 80);
  const next = value ? [value, ...readRecentSearches(profile).filter((entry) => entry.toLocaleLowerCase() !== value.toLocaleLowerCase())].slice(0, 8)
    : readRecentSearches(profile);
  try { localStorage.setItem(recentKey(profile), JSON.stringify(next)); } catch { /* full or private: the chips just don't stay */ }
  return next;
}

export function forgetRecentSearch(profile: string, text: string): string[] {
  const next = readRecentSearches(profile).filter((entry) => entry !== text);
  try { localStorage.setItem(recentKey(profile), JSON.stringify(next)); } catch { /* as above */ }
  return next;
}

/** Browse Genres: Cinemeta's own genre names, in the board's order first. */
export const WATCH_GENRES = ["Action", "Comedy", "Drama", "Sci-Fi", "Horror", "Documentary", "Animation", "Thriller", "Romance", "Crime", "Fantasy", "Family"] as const;
export const GENRE_TINT: Record<string, string> = {
  Action: "#E0314A", Comedy: "#F5C451", Drama: "#C98A6A", "Sci-Fi": "#8E7BEF", Horror: "#9A3A3A", Documentary: "#7FD49A",
  Animation: "#5FB8E6", Thriller: "#B0B0B8", Romance: "#E58AA8", Crime: "#C9A36A", Fantasy: "#A77BEF", Family: "#8FD0C0",
};

// ---- Discover's quick filters --------------------------------------------------------------------------

export type DiscoverFilter = "all" | "trending" | "movie" | "series" | "top";
export const DISCOVER_FILTERS: { id: DiscoverFilter; label: string }[] = [
  { id: "all", label: "All" }, { id: "trending", label: "Trending" }, { id: "movie", label: "Movies" },
  { id: "series", label: "Series" }, { id: "top", label: "Top Rated" },
];

/** The heading over the grid for a quick filter (All keeps the catalog's own name). */
export function discoverHeading(filter: DiscoverFilter): { title: string; note?: string } | undefined {
  if (filter === "trending") return { title: t("Trending This Week"), note: t("Films and series") };
  if (filter === "movie") return { title: t("Popular Films") };
  if (filter === "series") return { title: t("Popular Series") };
  if (filter === "top") return { title: t("Top Rated"), note: t("Films and series") };
  return undefined;
}

type Source = { url: string; catalog: Catalog };
/** Which of Cinemeta's catalogs a quick filter reads: (type, catalog id). */
const PRESET: Record<Exclude<DiscoverFilter, "all">, [string, string][]> = {
  trending: [["movie", "top"], ["series", "top"]],
  movie: [["movie", "top"]],
  series: [["series", "top"]],
  top: [["movie", "imdbRating"], ["series", "imdbRating"]],
};

/** A quick filter's titles, films and series taken in turn, a page at a time. `find` gives Cinemeta's catalog
 *  for a type and id (from the add-ons already read), so nothing new is asked of anyone else. */
export function useDiscoverPreset(filter: DiscoverFilter, find: (type: string, id: string) => Source | undefined, active: boolean) {
  const [state, setState] = useState<{ key: string; items: CinemaItem[]; offsets: (number | null)[]; failed: boolean }>();
  const [loading, setLoading] = useState(false);
  const sources = filter === "all" ? [] : PRESET[filter].map(([type, id]) => find(type, id)).filter((source): source is Source => !!source);
  const key = filter + "|" + sources.map((source) => source.url + source.catalog.type + source.catalog.id).join(",");
  // 3.4.0 (N0573): which filter is loading, so a filter picked mid-load starts its own load instead of waiting forever.
  const busy = useRef<string | null>(null);
  const current = state?.key === key ? state : undefined;
  const live = useRef(key);
  live.current = key;
  const load = useCallback(() => {
    if (!active || !sources.length || busy.current === key) return;
    const offsets = current?.offsets ?? sources.map(() => 0);
    if (current && offsets.every((offset) => offset === null)) return;
    busy.current = key;
    setLoading(true);
    const asked = key;
    void Promise.allSettled(sources.map((source, index) => offsets[index] === null ? Promise.resolve({ items: [] as Meta[], nextOffset: null })
      : getCatalogPage(source.url, source.catalog, offsets[index] ?? 0))).then((pages) => {
      if (live.current !== asked) return;
      const lists = pages.map((page) => page.status === "fulfilled" ? page.value.items : []);
      const mixed: CinemaItem[] = [];
      for (let row = 0; row < Math.max(0, ...lists.map((list) => list.length)); row++) {
        lists.forEach((list, index) => { const meta = list[row]; if (meta) mixed.push({ meta, addon: sources[index].url }); });
      }
      const failed = pages.every((page) => page.status === "rejected");
      setState((previous) => {
        const before = previous?.key === asked ? previous.items : [];
        const seen = new Set(before.map((item) => item.meta.type + item.meta.id));
        return { key: asked, failed: failed && !before.length, items: [...before, ...mixed.filter((item) => !seen.has(item.meta.type + item.meta.id))],
          offsets: pages.map((page, index) => page.status === "fulfilled" ? page.value.nextOffset : offsets[index]) };
      });
    }).finally(() => {
      if (busy.current === asked) busy.current = null;
      if (live.current === asked || busy.current === null) setLoading(false);
    });
  }, [active, key, current]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!current) load(); }, [current, load]);
  return {
    items: current?.items ?? [],
    loading: loading || (!!sources.length && !current),
    failed: !!current?.failed,
    more: current && current.offsets.some((offset) => offset !== null) ? load : undefined,
    retry: () => setState(undefined),
    available: filter === "all" || !!sources.length,
  };
}

// ---- A title asked for from elsewhere --------------------------------------------------------------------

/** Core's search (src/eternal/search/CoreSearch.tsx) sends "core:open-title" {type, id, name} for a Watch result
 *  as it switches to this tab. The tab may not be mounted yet, so the ask waits here until the tab takes it. */
let pendingTitle: Meta | null = null;
const titleListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("core:open-title", (event) => {
    const detail = (event as CustomEvent<Partial<Meta> | undefined>).detail;
    if (!detail?.id || (detail.type !== "movie" && detail.type !== "series")) return;
    pendingTitle = { id: detail.id, type: detail.type, name: detail.name ?? "", poster: detail.poster, background: detail.background };
    titleListeners.forEach((listen) => listen());
  });
}

/** The tab, once it's ready to open a page: calls open with the asked-for title, now and whenever another arrives. */
export function useOpenTitleRequests(ready: boolean, open: (meta: Meta) => void) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!ready) return;
    const take = () => {
      const meta = pendingTitle;
      if (!meta) return;
      pendingTitle = null;
      latest.current(meta);
    };
    take();
    titleListeners.add(take);
    return () => { titleListeners.delete(take); };
  }, [ready]);
}
