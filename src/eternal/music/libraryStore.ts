// Core 2.4.0: the Library's lists on this PC (src-tauri/src/eternal/music_library.rs keeps them in Core's data
// folder). Opening Music shows the saved lists at once; a refresh reads every page again from Core's signed-in
// YouTube Music page and streams each page in (`core:music-library`), so the first 25 show at once and the rest fill
// in. A list already shown isn't replaced by a shorter half-read one: the new read shows once it has caught up.
import { useMemo } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { albumArtistOf } from "../../musicLibrary";
import { core } from "../coreApi";
import { itemKey, type MusicItem } from "./item";
import { fromRawList, type RawItem } from "./ytmItem";
import { useMusicCatalog, loadMusicFiles, tracksFor, type MusicEntry } from "./catalog";
import { bindLibrary } from "./playerEngine";
import { collectionPage } from "./ytmCollections";
import { youTubeStation } from "./ytm";
import { afterHome } from "./homeFirst";

/** YouTube Music's lists (yours and your uploads') and your files'. */
export type LibraryListId = "uploads" | "uploadAlbums" | "uploadArtists" | "songs" | "albums" | "artists" | "playlists"
  | "files" | "fileAlbums" | "fileArtists" | "filePlaylists";
export type YtmListId = Exclude<LibraryListId, `file${string}`>;
export const YTM_LISTS: YtmListId[] = ["uploads", "songs", "uploadAlbums", "albums", "uploadArtists", "artists", "playlists"];
export const UPLOAD_LISTS = new Set<YtmListId>(["uploads", "uploadAlbums", "uploadArtists"]);

export type ListState = { items: MusicItem[]; complete: boolean; loading: boolean; error: string | null; pages: number; at: number };
type Store = { lists: Partial<Record<YtmListId, ListState>>; saved: boolean; refreshing: boolean };
export const useLibraryStore = create<Store>(() => ({ lists: {}, saved: false, refreshing: false }));

/** What the Rust store answers: each list's raw items, whether every page was read, when. */
type SavedList = { items: RawItem[]; complete: boolean; pages: number; at: number };
/** One page of a refresh (`fresh`: the first page of a new read; `done`: the last). */
export type LibraryEvent = { list: YtmListId; items: RawItem[]; page: number; done: boolean; fresh: boolean; error?: string | null; total?: number };

const REFRESH_AFTER = 6 * 3600_000;
/** New reads, per list, while they catch up with what's shown. */
const incoming = new Map<YtmListId, MusicItem[]>();

/** Applies one page of a refresh (exported for tests). */
export function applyLibraryEvent(event: LibraryEvent, now = Date.now()) {
  const upload = UPLOAD_LISTS.has(event.list);
  const page = fromRawList(event.items, upload);
  const fresh = event.fresh ? [] : incoming.get(event.list) ?? [];
  const seen = new Set(fresh.map((item) => item.key));
  const next = [...fresh, ...page.filter((item) => !seen.has(item.key) && !!seen.add(item.key))];
  incoming.set(event.list, next);
  useLibraryStore.setState((state) => {
    const shown = state.lists[event.list];
    // Show the new read once it's done, or as soon as it has as many as what's shown (first read: at once).
    const take = event.done ? !event.error || next.length >= (shown?.items.length ?? 0) : next.length >= (shown?.items.length ?? 0);
    const items = take ? next : shown?.items ?? [];
    const list: ListState = { items, complete: event.done && !event.error ? true : shown?.complete && !take ? shown.complete : false,
      loading: !event.done, error: event.error ?? null, pages: event.page, at: event.done ? now : shown?.at ?? 0 };
    if (event.done) incoming.delete(event.list);
    return { lists: { ...state.lists, [event.list]: list } };
  });
}

let listening = false;
let savedRead: Promise<void> | null = null;
let lastRefresh = 0;
/** Shows the saved library, then reads it again when it's older than six hours, half read, or `force`. */
export async function loadLibrary(linked: boolean, force = false) {
  void loadMusicFiles();
  if (!isTauri) return;
  if (!listening) {
    listening = true;
    const { listen } = await import("@tauri-apps/api/event");
    void listen<LibraryEvent>("core:music-library", ({ payload }) => applyLibraryEvent(payload));
  }
  savedRead ??= core<Partial<Record<YtmListId, SavedList>>>("music_library_saved").then((saved) => {
    useLibraryStore.setState((state) => {
      const lists = { ...state.lists };
      for (const id of YTM_LISTS) {
        const list = saved?.[id];
        if (!list || lists[id]?.items.length) continue;
        lists[id] = { items: fromRawList(list.items, UPLOAD_LISTS.has(id)), complete: list.complete, loading: false, error: null, pages: list.pages, at: list.at };
      }
      return { lists, saved: true };
    });
  }, () => { useLibraryStore.setState({ saved: true }); });
  await savedRead;
  if (!linked) return;
  const { lists, refreshing } = useLibraryStore.getState();
  if (refreshing) return;
  const stale = YTM_LISTS.some((id) => !lists[id] || !lists[id]!.complete || Date.now() - lists[id]!.at > REFRESH_AFTER);
  if (!force && (!stale || Date.now() - lastRefresh < 60_000)) return;
  lastRefresh = Date.now();
  // 3.3.0 (M1): Home first. A stale re-read (47 pages of uploads on his PC) waits until Home has answered, or 10 s,
  // so both don't queue behind each other in YouTube Music's one page.
  if (!force) await afterHome(10_000);
  // Core 3.4.0 (code check N0482): a forced refresh may have started while this one waited for Home; two at once share
  // the pages read so far, and the one that ends first cuts the other's list short.
  if (useLibraryStore.getState().refreshing) return;
  useLibraryStore.setState({ refreshing: true });
  try { await core("music_library_refresh", { lists: null }); }
  catch (error) {
    console.warn("[core:music] library refresh", error);
    // Core 3.4.0 (code check N0479): a list that was never read, or stopped partway, stops showing as loading, with the
    // reason, so the screen can say so and "more" can ask again.
    const reason = String(error);
    useLibraryStore.setState((state) => {
      const lists = { ...state.lists };
      for (const id of YTM_LISTS) {
        const list = lists[id];
        if (!list) lists[id] = { items: [], complete: false, loading: false, error: reason, pages: 0, at: 0 };
        else if (list.loading) lists[id] = { ...list, loading: false, error: reason };
      }
      return { lists };
    });
  }
  finally { useLibraryStore.setState({ refreshing: false }); }
}

/** Asks the store to read the rest of a list that stopped (a failure halfway). */
export function libraryMore(list: LibraryListId) {
  if (list.startsWith("file") || !isTauri) return;
  const state = useLibraryStore.getState().lists[list as YtmListId];
  if (state?.complete || state?.loading || useLibraryStore.getState().refreshing) return;
  void core("music_library_refresh", { lists: [list] }).catch(() => undefined);
}

// ---- Files ----
const fromEntry = (entry: MusicEntry): MusicItem => {
  const kind = entry.kind === "station" ? "playlist" : entry.kind;
  const id = kind === "song" ? entry.paths?.[0] ?? entry.key : entry.key.split(":").slice(2).join(":");
  return { key: itemKey("file", kind, id), kind, source: "file", id, title: entry.title,
    artist: kind === "song" ? entry.subtitle ?? null : entry.subtitle ?? (entry.tracks ? albumArtistOf(entry.tracks) : null) ?? null,
    album: entry.album ?? null, art: entry.art ?? null, duration: entry.duration, path: kind === "song" ? id : undefined };
};

/** Your files as Library lists (Aster's scan of your music folders). */
export function useFileLists(): Record<"files" | "fileAlbums" | "fileArtists" | "filePlaylists", MusicItem[]> {
  const local = useMusicCatalog((state) => state.local);
  return useMemo(() => ({ files: local.songs.map(fromEntry), fileAlbums: local.albums.map(fromEntry), fileArtists: local.artists.map(fromEntry),
    filePlaylists: local.playlists.map(fromEntry) }), [local]);
}

/** The Track objects of a file collection (album, artist, playlist: in play order), for playing it. */
export function fileTracksOf(item: MusicItem) {
  const { local } = useMusicCatalog.getState();
  const list = item.kind === "album" ? local.albums : item.kind === "artist" ? local.artists : item.kind === "playlist" ? local.playlists : local.songs;
  return list.find((entry) => fromEntry(entry).key === item.key)?.tracks ?? [];
}

const trackItem = (track: import("../../asterApi").Track): MusicItem => ({ key: itemKey("file", "song", track.path), kind: "song", source: "file", id: track.path,
  title: track.title, artist: track.artist ?? null, album: track.album ?? null, art: track.cover ?? null, duration: track.durationSeconds, path: track.path });

// The player finds files' Track objects and a collection's songs through the library.
bindLibrary((item) => tracksFor([item.id])[0], async (item) => {
  if (item.source === "file") return fileTracksOf(item).map(trackItem);
  if (item.kind === "station" || (item.kind === "playlist" && /^RD/.test(item.id))) {
    const url = new URL(item.path ?? `/watch?list=${item.id}`, "https://music.youtube.com");
    const station = await youTubeStation(url.searchParams.get("list") ?? item.id, url.searchParams.get("v"));
    return fromRawList(station.tracks.map((track) => ({ kind: "song" as const, id: track.id, title: track.title, artist: track.subtitle ?? null, art: track.art ?? null })));
  }
  const page = await collectionPage(item.browseId ?? item.id);
  return page?.tracks ?? [];
});
