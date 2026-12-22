// One music library for the Music tab (Core 1.4.0, T13MusicLibrary): music on this PC, your YouTube Music
// uploads and your YouTube Music library, merged, each item with its source (PC, UP, YT). Read once per visit
// and kept; a source that isn't set up (no music folder, YouTube Music signed out) is simply absent.
import { create } from "zustand";
import { musicLibrary, musicPlaylists, type Track } from "../../asterApi";
import { musicFolders } from "../../homeMedia";
import { groupAlbums, groupArtists, sortTracksByTitle, albumArtistOf } from "../../musicLibrary";
import { startTrack } from "../../music";
import { useStore, toast } from "../../store";
import { t } from "../../i18n";
import { youtubeLibraryPaths, youtubeMusicBrowse, youtubeMusicOpen, type YouTubeMusicItem } from "../../youtubeMusic";
import { rememberPlayed, type MusicKind, type MusicRef, type MusicSource } from "./state";
import { youTubeStation } from "./ytm";

export type MusicEntry = MusicRef & {
  duration?: number;
  /** Album or playlist name, for song rows. */
  album?: string;
  /** Local tracks, in play order, and where in them this entry starts. */
  tracks?: Track[];
  start?: number;
  yt?: YouTubeMusicItem;
};

const UPLOADS = { song: "/library/uploaded_songs", album: "/library/uploaded_albums" } as const;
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
/** Reads the library (again when the folders or the YouTube Music sign-in changed, or when `force`). */
export async function loadMusicCatalog(youtubeLinked: boolean, force = false) {
  const folders = musicFolders(useStore.getState().settings?.aster).map((folder) => folder.path.trim()).filter(Boolean);
  const signature = JSON.stringify([folders, youtubeLinked]);
  const current = useMusicCatalog.getState();
  if (!force && (loadingFor === signature || (current.state === "ready" && current.loadedFor === signature))) return;
  loadingFor = signature;
  const token = ++loads;
  if (current.state !== "ready") useMusicCatalog.setState({ state: "loading" });
  const [tracks, playlists] = await Promise.all([
    Promise.all(folders.map((folder) => musicLibrary(folder).catch(() => [] as Track[]))).then((lists) => lists.flat()),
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
  const youtube = { ...EMPTY_YT };
  if (youtubeLinked) {
    const read = (path: string | undefined, source: MusicSource = "yt") => path
      ? youtubeMusicBrowse("library", undefined, path).then((items) => items.map((item) => fromYouTube(item, source)), () => [] as MusicEntry[])
      : Promise.resolve([] as MusicEntry[]);
    const [song, album, artist, playlist, upSong, upAlbum] = await Promise.all([
      read(youtubeLibraryPaths.track), read(youtubeLibraryPaths.album), read(youtubeLibraryPaths.artist), read(youtubeLibraryPaths.playlist),
      read(UPLOADS.song, "up"), read(UPLOADS.album, "up"),
    ]);
    Object.assign(youtube, {
      song: song.filter((entry) => entry.kind === "song"), album: album.filter((entry) => entry.kind === "album"),
      artist: artist.filter((entry) => entry.kind === "artist"), playlist: playlist.filter((entry) => entry.kind === "playlist"),
      upSong: upSong.filter((entry) => entry.kind === "song"), upAlbum: upAlbum.filter((entry) => entry.kind !== "song" && entry.kind !== "artist"),
    });
  }
  if (token !== loads) return; // a newer read is on its way
  loadingFor = undefined;
  useMusicCatalog.setState({ state: "ready", local: { ...local, playlists: localPlaylists }, youtube, tracks, loadedFor: signature });
}

/** What Speed dial and Recently played keep of an entry (no track objects). */
export function refOf(entry: MusicEntry | MusicRef): MusicRef {
  const { tracks: _tracks, yt: _yt, start: _start, duration: _duration, album: _album, ...ref } = entry as MusicEntry;
  return ref;
}

let opening = false;
/** Plays an entry: a song with the rest of its list after it, or a whole album, artist or playlist. */
export async function playEntry(entry: MusicEntry | MusicRef, list: (MusicEntry | MusicRef)[] = []) {
  if (opening) return;
  opening = true;
  try {
    const full = entry as MusicEntry;
    if (entry.source === "pc") {
      const tracks = full.tracks ?? tracksFor(entry.paths ?? []);
      if (!tracks.length) { toast(t("Those files aren't in the library any more"), "warn"); return; }
      startTrack(tracks, Math.min(full.start ?? 0, tracks.length - 1));
    } else if (entry.kind === "station" && entry.path && /[?&]list=RD/.test(entry.path)) {
      // Core 2.0.0: a mix or radio plays as YouTube Music's Up next from its list.
      const url = new URL(entry.path, "https://music.youtube.com");
      const station = await youTubeStation(url.searchParams.get("list")!, url.searchParams.get("v"));
      if (!station.tracks.length) { toast(t("Nothing to play there yet"), "info"); return; }
      await youtubeMusicOpen(station.tracks[0].path, station.tracks);
    } else if (entry.kind === "song" && entry.path) {
      const queue = list.filter((item) => item.source !== "pc" && item.kind === "song" && item.path)
        .map((item) => (item as MusicEntry).yt ?? asItem(item));
      await youtubeMusicOpen(entry.path, queue.length ? queue : [full.yt ?? asItem(entry)]);
    } else if (entry.path) {
      const items = await youtubeMusicBrowse("library", undefined, entry.path);
      const songs = items.filter((item) => item.kind === "track");
      if (!songs.length) { toast(t("Nothing to play there yet"), "info"); return; }
      await youtubeMusicOpen(songs[0].path, songs);
    } else return;
    rememberPlayed(refOf(full));
  } catch (error) {
    openFailed(error);
  } finally { opening = false; }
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

function asItem(ref: MusicRef): YouTubeMusicItem {
  const id = ref.key.split(":").slice(2).join(":") || ref.path || ref.title;
  return { id, title: ref.title, subtitle: ref.subtitle ?? null, art: ref.art ?? null, kind: ref.kind === "song" ? "track" : ref.kind === "station" ? "playlist" : ref.kind, path: ref.path ?? "" };
}

/** The library's tracks for these file paths, in their order (Speed dial keeps them with a pin). */
export function tracksFor(paths: string[]) {
  const all = useMusicCatalog.getState().tracks;
  const byPath = new Map(all.map((track) => [track.path.toLowerCase(), track]));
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
