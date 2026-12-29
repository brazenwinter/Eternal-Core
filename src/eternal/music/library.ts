// Core 2.4.0: the Music library the screens read (review 2.3.0, "One library saved on your PC"). Lists come from the
// library store on this PC (src-tauri/src/eternal/music_library.rs), filled page by page from Core's signed-in
// YouTube Music page: the first 25 at once, the rest as they arrive, all 1,000+ uploads with a real count. Your
// files come from Aster's music scan. Albums, artists, playlists, Home and Search are read through the same page.
//
// Stable contract for the Music screens (build/2.4-musicui): the names and shapes here don't change.
import { useEffect, useMemo, useState } from "react";
import { isTauri } from "../../api";
import { useServiceLinks } from "../../serviceLinks";
import { core } from "../coreApi";
import type { MusicItem } from "./item";
import { useFileLists, useLibraryStore, loadLibrary, libraryMore, type LibraryListId, type YtmListId } from "./libraryStore";
import { prefetchItem } from "./playerEngine";
import { collectionPage, homePage, searchPage, type CollectionPage, type HomePage, type SearchPage } from "./ytmCollections";
import { useYouTubeHome } from "./ytm";

export type { LibraryListId } from "./libraryStore";
export type { CollectionPage, HomePage, HomeShelf, SearchPage } from "./ytmCollections";
export type { MusicItem } from "./item";

/** The Library's sections. 2.5.0 (2.4.0 tour, "uploads can be last"): Songs, Albums, Artists, Playlists, then Podcasts
 *  (LibraryScreen.tsx adds it) and Uploads last; the Library opens on Songs. The uploads still load in the background. */
export type LibrarySection = "uploads" | "songs" | "albums" | "artists" | "playlists";
export const LIBRARY_SECTIONS: { id: LibrarySection; label: string }[] = [
  { id: "songs", label: "Songs" }, { id: "albums", label: "Albums" }, { id: "artists", label: "Artists" },
  { id: "playlists", label: "Playlists" }, { id: "uploads", label: "Uploads" },
];
/** Which lists make up each section (YouTube Music's own, your uploads', your files'). */
export const SECTION_LISTS: Record<LibrarySection, LibraryListId[]> = {
  uploads: ["uploads"],
  songs: ["songs", "files"],
  albums: ["albums", "uploadAlbums", "fileAlbums"],
  artists: ["artists", "uploadArtists", "fileArtists"],
  playlists: ["playlists", "filePlaylists"],
};

export type ListView = {
  /** Every item read so far, in the list's own order (most recent first for YouTube Music's lists). */
  items: MusicItem[];
  /** The real count once every page is in; until then, the count so far. */
  total: number;
  /** How many are in so far. */
  loaded: number;
  /** Every page of every list in this view is in. */
  complete: boolean;
  /** Pages are still arriving. */
  loading: boolean;
  /** A short reason when the last read failed (the items read before stay). */
  error?: string | null;
  /** Asks for the rest now (the store fills everything by itself; this only hurries a list that stopped). */
  loadMore(): void;
};

/** One list or one section of the Library. */
export function useList(list: LibraryListId | LibrarySection): ListView {
  const linked = useServiceLinks((links) => links.youtubeMusic);
  const ids = useMemo(() => (list in SECTION_LISTS ? SECTION_LISTS[list as LibrarySection] : [list as LibraryListId]), [list]);
  const lists = useLibraryStore((state) => state.lists);
  const files = useFileLists();
  useEffect(() => { void loadLibrary(linked); }, [linked]);
  return useMemo(() => {
    const parts = ids.map((id) => id.startsWith("file") ? { items: files[id as keyof typeof files] ?? [], complete: true, loading: false, error: null as string | null }
      : lists[id as YtmListId] ?? { items: [] as MusicItem[], complete: !linked, loading: linked, error: null as string | null });
    const items = parts.flatMap((part) => part.items);
    const complete = parts.every((part) => part.complete);
    return { items, total: items.length, loaded: items.length, complete, loading: parts.some((part) => part.loading),
      error: parts.find((part) => part.error)?.error ?? null, loadMore: () => { for (const id of ids) libraryMore(id); } };
  }, [ids, lists, files, linked]);
}

/** Reads the library again (Start › Refresh library). */
export const refreshLibrary = () => loadLibrary(!!useServiceLinks.getState().youtubeMusic, true);

type Loaded<T> = { page: T | null; loading: boolean; error: string | null };
function usePage<T>(key: string | null | undefined, read: (key: string) => Promise<T | null>): Loaded<T> {
  const [value, setValue] = useState<Loaded<T>>({ page: null, loading: !!key, error: null });
  useEffect(() => {
    if (!key) { setValue({ page: null, loading: false, error: null }); return; }
    let live = true;
    setValue((old) => ({ page: old.page && key === lastKey.get(read) ? old.page : null, loading: true, error: null }));
    lastKey.set(read, key);
    read(key).then((page) => { if (live) setValue({ page, loading: false, error: page ? null : "nothing there" }); },
      (error) => { if (live) setValue({ page: null, loading: false, error: String(error ?? "failed") }); });
    return () => { live = false; };
  }, [key, read]);
  return value;
}
const lastKey = new WeakMap<object, string>();

/** An album's page: its header and every track. `id`: the album's browse id (MPRE…) or its playlist id (OLAK5uy…). */
export function useAlbum(id: string | null | undefined) {
  const { page, loading, error } = usePage<CollectionPage>(id, collectionPage);
  return { album: page?.header ?? null, tracks: page?.tracks ?? [], page, loading, error };
}

/** An artist's page: header, top songs and their shelves (albums, singles, more). `id`: UC… browse id. */
export function useArtist(id: string | null | undefined) {
  const { page, loading, error } = usePage<CollectionPage>(id, collectionPage);
  return { artist: page?.header ?? null, songs: page?.tracks ?? [], shelves: page?.shelves ?? [], page, loading, error };
}

/** A playlist's page: header and every track (all pages). `id`: VL…/PL… id. */
export function usePlaylist(id: string | null | undefined) {
  const { page, loading, error } = usePage<CollectionPage>(id, collectionPage);
  return { playlist: page?.header ?? null, tracks: page?.tracks ?? [], total: page?.total ?? page?.tracks.length ?? 0, page, loading, error };
}

/** Home as rows: Speed dial first (your pins are the screens' to add), then Quick picks, Listen again and the rest. */
export function useHome(active = true) {
  const linked = useServiceLinks((links) => links.youtubeMusic);
  const [state, setState] = useState<{ home: HomePage | null; loading: boolean; error: string | null }>({ home: homeKept, loading: false, error: null });
  const [ask, setAsk] = useState(0);
  // 3.4.0 (code check N0478): Home follows the shared Home store: a newer answer (the warm-up's, or a retry a minute
  // after a failure) shows when it comes, and the store's error shows instead of an empty Home.
  const storeAt = useYouTubeHome((home) => home.at);
  const storeError = useYouTubeHome((home) => home.error);
  useEffect(() => {
    if (!active || !linked || !isTauri) return;
    let live = true;
    setState((old) => ({ ...old, loading: true }));
    homePage(ask > 0).then((home) => {
      if (!live) return;
      homeKept = home ?? homeKept;
      setState({ home: homeKept, loading: false, error: null });
    }, (error) => { if (live) setState((old) => ({ ...old, loading: false, error: String(error ?? "failed") })); });
    return () => { live = false; };
  }, [active, linked, ask, storeAt]);
  const error = state.error ?? (!state.home?.shelves.length && !state.home?.speedDial.length && storeError ? storeError : null);
  return { ...state, error, speedDial: state.home?.speedDial ?? [], shelves: state.home?.shelves ?? [], signedIn: linked, refresh: () => setAsk((n) => n + 1) };
}
let homeKept: HomePage | null = null;

/** Search results for `query` (empty: nothing). Asked 300 ms after the last change. */
export function useSearch(query: string) {
  const [state, setState] = useState<{ results: SearchPage | null; loading: boolean; error: string | null }>({ results: null, loading: false, error: null });
  useEffect(() => {
    const words = query.trim();
    if (!words) { setState({ results: null, loading: false, error: null }); return; }
    let live = true;
    setState((old) => ({ ...old, loading: true }));
    const timer = setTimeout(() => {
      searchPage(words).then((results) => { if (live) setState({ results, loading: false, error: null }); },
        (error) => { if (live) setState((old) => ({ ...old, loading: false, error: String(error ?? "failed") })); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  return { ...state, ...(state.results ?? EMPTY_SEARCH) };
}
const EMPTY_SEARCH: SearchPage = { top: null, songs: [], albums: [], artists: [], playlists: [], podcasts: [], episodes: [] };

/** Highlighting a song readies it to play (a moment after; a newer highlight cancels the last). Albums and playlists
 *  aren't looked up until they're opened. */
export function prefetch(item: MusicItem | null | undefined) { prefetchItem(item); }

/** Library counts for Settings › Health › Music (the self-check). */
export const libraryCounts = () => core<Record<string, { songs: number; pages: number; complete: boolean }>>("music_library_counts");
