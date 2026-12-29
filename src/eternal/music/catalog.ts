// One music library for the Music tab (Core 1.4.0, T13MusicLibrary): music on this PC, your YouTube Music
// uploads and your YouTube Music library, merged, each item with its source (PC, UP, YT). Since 2.4.0 YouTube Music's
// lists come from the library store on this PC (libraryStore.ts, every page); this file keeps the files' side and the
// older entry shape for the screens that use it.
import { create } from "zustand";
import { musicLibrary, musicPlaylists, type Track } from "../../asterApi";
import { musicFolders } from "../../homeMedia";
import { groupAlbums, groupArtists, sortTracksByTitle, albumArtistOf } from "../../musicLibrary";
import { startTrack } from "../../music";
import { useStore, toast } from "../../store";
import { t } from "../../i18n";
import type { YouTubeMusicItem } from "../../youtubeMusic";
import type { MusicItem } from "./item";
import { loadLibrary, useLibraryStore, type YtmListId } from "./libraryStore";
import { playerActions } from "./playerEngine";
import { itemKey } from "./item";
import { rememberPlayed, type MusicKind, type MusicRef, type MusicSource } from "./state";

export type MusicEntry = MusicRef & {
  duration?: number;
  /** Album or playlist name, for song rows. */
  album?: string;
  /** Local tracks, in play order, and where in them this entry starts. */
  tracks?: Track[];
  start?: number;
  yt?: YouTubeMusicItem;
};

const kindOf = (item: YouTubeMusicItem): MusicKind => item.kind === "track" ? "song" : item.kind;

export function fromYouTube(item: YouTubeMusicItem, source: MusicSource = "yt"): MusicEntry {
  return { key: `${source}:${item.kind}:${item.id}`, kind: kindOf(item), source, title: item.title, subtitle: item.subtitle ?? undefined,
    art: item.portrait ?? item.art, path: item.path, yt: item };
}

function localEntries(tracks: Track[], locale?: string) {
  const songs: MusicEntry[] = [];
  const byTitle = sortTracksByTitle(tracks, locale);
  byTitle.forEach((track, index) => songs.push({
    key: `pc:song:${track.path}`, kind: "song", source: "pc", title: track.title, subtitle: track.artist, album: track.album,
    art: track.cover, duration: track.durationSeconds, tracks: byTitle, start: index, paths: [track.path],
  }));
  const albums: MusicEntry[] = groupAlbums(tracks, locale).map(([id, items]) => ({
    key: `pc:album:${id}`, kind: "album", source: "pc", title: items[0]?.album || t("Unknown album"),
    subtitle: [t("Album"), albumArtistOf(items)].filter(Boolean).join(" · "), art: items.find((item) => item.cover)?.cover,
    tracks: items, start: 0, paths: items.map((item) => item.path),
  }));
  const byArtist = new Map<string, Track[]>();
  for (const track of tracks) {
    for (const name of new Set([track.artist, track.albumArtist, ...(track.artists ?? [])].filter((value): value is string => !!value))) {
      const list = byArtist.get(name);
      if (list) list.push(track); else byArtist.set(name, [track]);
    }
  }
  const artists: MusicEntry[] = groupArtists(tracks, locale).map(([name, first]) => {
    const own = byArtist.get(name) ?? [first];
    return { key: `pc:artist:${name}`, kind: "artist", source: "pc", title: name, subtitle: t("Artist"),
      art: first.artistPortraits?.[name] ?? first.artistPortrait ?? null, tracks: own, start: 0, paths: own.map((track) => track.path) };
  });
  return { songs, albums, artists };
}

type Library = {
  state: "idle" | "loading" | "ready";
  local: { songs: MusicEntry[]; albums: MusicEntry[]; artists: MusicEntry[]; playlists: MusicEntry[] };
  youtube: Record<"song" | "album" | "artist" | "playlist" | "upSong" | "upAlbum", MusicEntry[]>;
  tracks: Track[];
  loadedFor?: string;
};
const EMPTY_YT: Library["youtube"] = { song: [], album: [], artist: [], playlist: [], upSong: [], upAlbum: [] };

export const useMusicCatalog = create<Library>(() => ({
  state: "idle", local: { songs: [], albums: [], artists: [], playlists: [] }, youtube: EMPTY_YT, tracks: [],
}));

let loads = 0;
let loadingFor: string | undefined;
/** Core 2.4.0: your files only (Aster's scan of your music folders); YouTube Music's lists come from the library store. */
/** 3.4.0 (code check N1232): the read under way, so a caller that needs the files can wait for it. */
let running: Promise<void> | undefined;
export function loadMusicFiles(force = false): Promise<void> {
  const folders = musicFolders(useStore.getState().settings?.aster).map((folder) => folder.path.trim()).filter(Boolean);
  const signature = JSON.stringify(folders);
  const current = useMusicCatalog.getState();
  if (!force && loadingFor === signature && running) return running;
  if (!force && current.state === "ready" && current.loadedFor === signature) return Promise.resolve();
  const read = readMusicFiles(folders, signature);
  running = read;
  return read.finally(() => { if (running === read) running = undefined; });
}

async function readMusicFiles(folders: string[], signature: string) {
  const current = useMusicCatalog.getState();
  loadingFor = signature;
  const token = ++loads;
  if (current.state !== "ready") useMusicCatalog.setState({ state: "loading" });
  // Core 3.4.0 (code check N0466): a folder that can't be read keeps the songs it had, and the next look tries it again,
  // instead of the library going empty and staying that way.
  let failed = false;
  const before = (folder: string) => {
    const root = folder.replace(/[\\/]+$/, "").toLowerCase();
    return current.tracks.filter((track) => track.path.toLowerCase().startsWith(root));
  };
  const [tracks, playlists] = await Promise.all([
    Promise.all(folders.map((folder) => musicLibrary(folder).catch((error) => {
      failed = true;
      console.warn("[core:music] folder not read, keeping what it had", error);
      return before(folder);
    }))).then((lists) => lists.flat()),
    Promise.all(folders.map((folder) => musicPlaylists(folder).catch(() => []))).then((lists) => lists.flat()),
  ]);
  const local = localEntries(tracks);
  const byPath = new Map(tracks.map((track) => [track.path.toLowerCase(), track]));
  const localPlaylists = playlists.map((list): MusicEntry => {
    const items = list.paths.map((path) => byPath.get(path.toLowerCase())).filter((track): track is Track => !!track);
    return { key: `pc:playlist:${list.id}`, kind: "playlist", source: "pc", title: list.title,
      subtitle: `${t("Playlist")} · ${items.length} ${t(items.length === 1 ? "song" : "songs")}`, art: items.find((item) => item.cover)?.cover,
      tracks: items, start: 0, paths: items.map((item) => item.path) };
  }).filter((entry) => entry.tracks!.length);
  if (token !== loads) return; // a newer read is on its way
  loadingFor = undefined;
  useMusicCatalog.setState({ state: "ready", local: { ...local, playlists: localPlaylists }, tracks, loadedFor: failed ? undefined : signature });
}

// YouTube Music's lists, from the library store (every page; 2.3.0 read only the first 25 of each), as entries for the
// screens that still use this shape.
const ENTRY_LISTS: [keyof Library["youtube"], YtmListId][] = [["song", "songs"], ["album", "albums"], ["artist", "artists"], ["playlist", "playlists"],
  ["upSong", "uploads"], ["upAlbum", "uploadAlbums"]];
const entryOfItem = (item: MusicItem): MusicEntry => {
  const source: MusicSource = item.isUpload ? "up" : "yt";
  const kind = item.kind === "episode" ? "song" : item.kind === "podcast" ? "playlist" : item.kind;
  const yt: YouTubeMusicItem = { id: item.id, title: item.title, subtitle: item.artist ?? null, art: item.art ?? null, path: item.path ?? "",
    kind: kind === "song" ? "track" : kind === "station" ? "playlist" : kind };
  return { key: `${source}:${yt.kind}:${item.id}`, kind, source, title: item.title, subtitle: item.artist ?? undefined, art: item.art ?? null,
    path: item.path, duration: item.duration, album: item.album ?? undefined, yt };
};
let following = false;
function followStore() {
  if (following) return;
  following = true;
  let last: unknown;
  const copy = () => {
    const lists = useLibraryStore.getState().lists;
    if (lists === last) return;
    last = lists;
    const youtube = { ...EMPTY_YT };
    for (const [key, id] of ENTRY_LISTS) youtube[key] = (lists[id]?.items ?? []).map(entryOfItem);
    useMusicCatalog.setState({ youtube });
  };
  copy();
  useLibraryStore.subscribe(copy);
}

/** Reads the library: your files, and YouTube Music's lists through the library store (again when `force`). */
export async function loadMusicCatalog(youtubeLinked: boolean, force = false) {
  followStore();
  await Promise.all([loadMusicFiles(force), loadLibrary(youtubeLinked, force)]);
}

/** What Speed dial and Recently played keep of an entry (no track objects). */
export function refOf(entry: MusicEntry | MusicRef): MusicRef {
  const { tracks: _tracks, yt: _yt, start: _start, duration: _duration, album: _album, ...ref } = entry as MusicEntry;
  return ref;
}

/** 3.4.0 (code check N0469/N1231): the newest press wins (an earlier one still opening no longer blocks it), and only a
 *  song that started goes into Recently played. */
let openRequest = 0;
/** Plays an entry: a song with the rest of its list after it, or a whole album, artist or playlist. */
export async function playEntry(entry: MusicEntry | MusicRef, list: (MusicEntry | MusicRef)[] = []) {
  const mine = ++openRequest;
  let started: boolean | void = true;
  try {
    const full = entry as MusicEntry;
    if (entry.source === "pc") {
      // N1232: Recently played can be pressed before the library has been read: it waits for the read first.
      if (!full.tracks && useMusicCatalog.getState().state !== "ready") await loadMusicFiles().catch(() => undefined);
      if (mine !== openRequest) return;
      const tracks = full.tracks ?? tracksFor(entry.paths ?? []);
      if (!tracks.length) { toast(t("Those files aren't in the library any more"), "warn"); return; }
      startTrack(tracks, Math.min(full.start ?? 0, tracks.length - 1));
    } else if (entry.kind === "station" && entry.path && /[?&]list=RD/.test(entry.path)) {
      // Core 2.0.0: a mix or radio plays as YouTube Music's Up next from its list (2.4.0: through the one player).
      started = await playerActions.playQueue([itemOfEntry(entry)], 0);
    } else if (entry.kind === "song" && entry.path) {
      // 2.4.0: through the one player (the title shows at once; the list's other songs follow as Up next).
      const songs = list.filter((item) => item.source !== "pc" && item.kind === "song" && item.path).map(itemOfEntry);
      const chosen = itemOfEntry(entry);
      const at = songs.findIndex((item) => item.id === chosen.id);
      started = await playerActions.playQueue(at >= 0 ? songs : [chosen], Math.max(0, at));
    } else if (entry.path) {
      // 2.4.0: an album, artist or playlist plays every one of its songs (its page read whole, not the first 25).
      started = await playerActions.playQueue([itemOfEntry(entry)], 0);
    } else return;
    if (started !== false && mine === openRequest) rememberPlayed(refOf(full));
  } catch (error) {
    if (mine === openRequest) openFailed(error);
  }
}

/** Core 2.3.0: YouTube Music allows one stream per account; when it says another device is playing, Core says that
 *  calmly (in a few words, not the same line each time) instead of "Could not open". */
const ELSEWHERE_LINES = [
  "YouTube Music is playing on another device. Press the song again to play it here.",
  "Your account is busy on another device. Press the song again and it plays here instead.",
  "Another device has YouTube Music just now. One more press brings it here.",
];
let elsewhereSaid = 0;
export const isElsewhere = (error: unknown) => String(error ?? "").includes("youtube-music-elsewhere");
export function openFailed(error: unknown) {
  if (isElsewhere(error)) toast(t(ELSEWHERE_LINES[elsewhereSaid++ % ELSEWHERE_LINES.length]), "info");
  else toast(t("Could not open YouTube Music"), "warn");
}

/** An entry as the one player's item (2.4.0). */
function itemOfEntry(ref: MusicEntry | MusicRef): MusicItem {
  const full = ref as MusicEntry;
  const path = ref.path ?? "";
  const video = /[?&]v=([0-9A-Za-z_-]{11})/.exec(path)?.[1];
  const list = /[?&]list=([0-9A-Za-z_-]+)/.exec(path)?.[1];
  const browse = path.startsWith("/browse/") ? path.slice(8) : path.startsWith("/channel/") ? path.slice(9) : null;
  const kind = ref.kind === "song" ? "song" : ref.kind;
  const id = kind === "song" ? video ?? full.yt?.id ?? ref.key : browse ?? (list ? (kind === "playlist" ? "VL" + list : list) : full.yt?.id ?? ref.key);
  return { key: itemKey("ytm", kind, id), kind, source: "ytm", id, title: ref.title, artist: ref.subtitle ?? null, art: ref.art ?? null,
    duration: full.duration, isUpload: ref.source === "up", path: path || undefined, browseId: kind === "song" ? null : id };
}


/** The library's tracks for these file paths, in their order (Speed dial keeps them with a pin). */
// Core 3.4.0 (code check X3): one lower-cased path map per library, built once and reused until the library changes.
// Before, every call built it again, and playing one song from a long list of files built it once per song
// (25 million entries for 5,000 files), which froze the interface.
let pathMap: { of: Track[]; byPath: Map<string, Track> } | null = null;
function tracksByPath(all: Track[]) {
  if (pathMap?.of !== all) pathMap = { of: all, byPath: new Map(all.map((track) => [track.path.toLowerCase(), track])) };
  return pathMap.byPath;
}

export function tracksFor(paths: string[]) {
  const byPath = tracksByPath(useMusicCatalog.getState().tracks);
  return paths.map((path) => byPath.get(path.toLowerCase())).filter((track): track is Track => !!track);
}

/** Songs, albums, artists and playlists on this PC that match the words. */
export function searchLocal(query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const { local } = useMusicCatalog.getState();
  const match = (entry: MusicEntry) => {
    const text = [entry.title, entry.subtitle, entry.album].filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return [...local.artists.filter(match).slice(0, 4), ...local.albums.filter(match).slice(0, 6), ...local.songs.filter(match).slice(0, 8)];
}
