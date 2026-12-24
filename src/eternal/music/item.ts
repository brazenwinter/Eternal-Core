// Core 2.4.0: the one item shape the Music screens, the player and the library share (review 2.3.0, "one item
// shape"). Pure: no React, no Tauri, so node tests can import it.

export type MusicItemKind = "song" | "album" | "artist" | "playlist" | "station" | "episode" | "podcast";
/** Where an item lives: YouTube Music (songs, uploads, episodes), a file on this PC, or a podcast feed (RSS). */
export type MusicItemSource = "ytm" | "file" | "podcast";

export type MusicItem = {
  /** Stable across reads: `${source}:${kind}:${id}`. */
  key: string;
  kind: MusicItemKind;
  source: MusicItemSource;
  /** A song's video id, a collection's browse id (MPRE…, VL…, UC…), a station's list id, a file's path, an episode's id. */
  id: string;
  title: string;
  /** Artist name(s) for songs and albums; a short line (\"Playlist · 24 songs\") for other kinds. */
  artist?: string | null;
  /** Album name for songs, where the list shows one. */
  album?: string | null;
  /** Artwork address (already sized by the source). */
  art?: string | null;
  /** Seconds, where known. */
  duration?: number;
  /** One of your YouTube Music uploads (plays in Core's hidden YouTube Music page). */
  isUpload?: boolean;
  /** YouTube Music path (/watch?v=…, /playlist?list=…, /browse/…); a file's path for files. */
  path?: string;
  /** Collections: the browse id that opens their page (album, artist, playlist). */
  browseId?: string | null;
  /** The album's browse id for a song, and the artist's, where the list gives them (Go to album / Go to artist). */
  albumId?: string | null;
  artistId?: string | null;
  /** An episode: where you stopped (seconds). */
  start?: number;
  /** 3.1.0 (U4): an Up next song Core added as the radio that follows a list ("Radio continues"). */
  radio?: boolean;
};

const VIDEO = /^[0-9A-Za-z_-]{11}$/;
export const isVideoId = (value: unknown): value is string => typeof value === "string" && VIDEO.test(value);

export function itemKey(source: MusicItemSource, kind: MusicItemKind, id: string) { return `${source}:${kind}:${id}`; }

/** The song's video id (YouTube Music songs, uploads and episodes), else null. */
export function videoIdOf(item: Pick<MusicItem, "source" | "kind" | "id" | "path"> | null | undefined): string | null {
  if (!item || item.source !== "ytm") return null;
  if ((item.kind === "song" || item.kind === "episode") && isVideoId(item.id)) return item.id;
  return /[?&]v=([0-9A-Za-z_-]{11})/.exec(item.path ?? "")?.[1] ?? null;
}

/** Plays as one song (rather than opening a page). */
export const isPlayable = (item: Pick<MusicItem, "kind">) => item.kind === "song" || item.kind === "episode";
