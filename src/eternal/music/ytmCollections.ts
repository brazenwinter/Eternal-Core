// Core 2.4.0: album, artist and playlist pages, Home and Search, read through Core's signed-in YouTube Music page
// (src-tauri/src/eternal/ytm_page.js `collection`, `search`, `home`). Kept a few minutes so going back is instant.
import { core } from "../coreApi";
import type { MusicItem } from "./item";
import { fromRaw, fromRawList, type RawItem } from "./ytmItem";
import { loadYouTubeHome, useYouTubeHome, type DialItem } from "./ytm";

export type HomeShelf = { title: string; strapline?: string | null; layout: "dial" | "list" | "tiles"; items: MusicItem[] };
export type HomePage = { speedDial: MusicItem[]; shelves: HomeShelf[] };
export type CollectionPage = {
  kind: "album" | "artist" | "playlist";
  header: MusicItem;
  /** "Album · 2019", "Playlist · 2 hours"; an artist's subscribers line. */
  subtitle?: string | null;
  description?: string | null;
  year?: string | null;
  /** The real track count when YouTube Music gives one (a playlist read in parts). */
  total?: number;
  tracks: MusicItem[];
  /** An artist's albums, singles and the rest, as YouTube Music lays them out. */
  shelves: HomeShelf[];
};
export type SearchPage = { top: MusicItem | null; songs: MusicItem[]; albums: MusicItem[]; artists: MusicItem[]; playlists: MusicItem[]; podcasts: MusicItem[]; episodes: MusicItem[] };

type RawShelf = { title: string; strapline?: string | null; layout?: HomeShelf["layout"]; items: RawItem[] };
type RawCollection = { kind: CollectionPage["kind"]; header: RawItem; subtitle?: string | null; description?: string | null; year?: string | null;
  total?: number; tracks: RawItem[]; shelves: RawShelf[]; upload?: boolean };

const KEEP = 5 * 60_000;
const kept = new Map<string, { at: number; page: Promise<unknown> }>();
function once<T>(key: string, read: () => Promise<T>): Promise<T> {
  const old = kept.get(key);
  if (old && Date.now() - old.at < KEEP) return old.page as Promise<T>;
  const page = read();
  kept.set(key, { at: Date.now(), page });
  page.catch(() => kept.delete(key));
  if (kept.size > 40) kept.delete(kept.keys().next().value!);
  return page;
}

const shelfOf = (shelf: RawShelf, upload = false): HomeShelf => ({ title: shelf.title, strapline: shelf.strapline ?? null, layout: shelf.layout ?? "tiles",
  items: fromRawList(shelf.items, upload) });

/** An album, artist or playlist page (`id`: its browse id; a playlist's PL… id works too). */
export function collectionPage(id: string): Promise<CollectionPage | null> {
  return once(`collection:${id}`, async () => {
    const raw = await core<RawCollection | null>("ytm_collection", { browseId: id });
    if (!raw?.header) return null;
    const upload = !!raw.upload;
    const header = fromRaw(raw.header, upload);
    if (!header) return null;
    const tracks = fromRawList(raw.tracks, upload).map((track) => ({ ...track, art: track.art ?? header.art ?? null,
      album: track.album ?? (raw.kind === "album" ? header.title : null), albumId: track.albumId ?? (raw.kind === "album" ? header.browseId ?? null : null) }));
    return { kind: raw.kind, header, subtitle: raw.subtitle ?? null, description: raw.description ?? null, year: raw.year ?? null,
      total: raw.total, tracks, shelves: (raw.shelves ?? []).map((shelf) => shelfOf(shelf, upload)).filter((shelf) => shelf.items.length) };
  });
}

const dialRaw = (item: DialItem): RawItem => ({ kind: item.kind === "track" ? "song" : item.kind, id: item.kind === "track" || item.kind === "episode" ? item.videoId ?? item.id : item.id,
  title: item.title, subtitle: item.subtitle ?? null, art: item.art ?? null, seconds: item.seconds, upload: item.upload, path: item.path,
  browseId: item.kind === "track" || item.kind === "episode" ? null : item.path.startsWith("/browse/") ? item.path.slice(8) : item.kind === "playlist" || item.kind === "station" ? item.playlistId ?? item.id : item.id });

/** Home's shelves (YouTube Music's own, no mood chips), Speed dial first. */
export async function homePage(force = false): Promise<HomePage | null> {
  await loadYouTubeHome(null, force);
  const { shelves } = useYouTubeHome.getState();
  const mapped = shelves.map((shelf) => ({ title: shelf.title, strapline: shelf.strapline ?? null, layout: shelf.layout, items: fromRawList(shelf.items.map(dialRaw)) }))
    .filter((shelf) => shelf.items.length);
  const dial = mapped.find((shelf) => shelf.layout === "dial");
  return { speedDial: dial?.items ?? [], shelves: mapped.filter((shelf) => shelf !== dial) };
}

/** Search results, sorted by kind (the top result first). */
export function searchPage(query: string): Promise<SearchPage | null> {
  return once(`search:${query.toLowerCase()}`, async () => {
    const raw = await core<{ top: RawItem | null; items: RawItem[] } | null>("ytm_search", { query });
    if (!raw) return null;
    const items = fromRawList(raw.items);
    const of = (...kinds: MusicItem["kind"][]) => items.filter((item) => kinds.includes(item.kind));
    return { top: raw.top ? fromRaw(raw.top) : null, songs: of("song"), albums: of("album"), artists: of("artist"), playlists: of("playlist", "station"),
      podcasts: of("podcast"), episodes: of("episode") };
  });
}
