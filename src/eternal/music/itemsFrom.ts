// Core 2.4.0: the Music screens' older item shapes as the one MusicItem (item.ts): YouTube Music's own shelves (ytm.ts
// DialItem), Aster's reader (YouTubeMusicItem), the library's entries (catalog.ts MusicEntry) and Speed dial pins. The
// screens hand MusicItems to the player, to prefetch on highlight and to X's sheet.
import type { YouTubeMusicItem } from "../../youtubeMusic";
import type { MusicEntry } from "./catalog";
import { isVideoId, itemKey, type MusicItem, type MusicItemKind } from "./item";
import type { SpeedDialPin } from "./speedDial";
import type { MusicRef } from "./state";
import type { DialItem } from "./ytm";

const DIAL_KIND: Record<DialItem["kind"], MusicItemKind> = {
  track: "song", episode: "episode", album: "album", playlist: "playlist", station: "station", artist: "artist", podcast: "podcast",
};
const browseOf = (path: string | undefined | null) => /^\/browse\/([^/?#]+)/.exec(path ?? "")?.[1] ?? null;
const listOf = (path: string | undefined | null) => /[?&]list=([^&#]+)/.exec(path ?? "")?.[1] ?? null;
const videoOf = (path: string | undefined | null) => /[?&]v=([0-9A-Za-z_-]{11})/.exec(path ?? "")?.[1] ?? null;

/** A collection's browse id: an album's MPRE…, an artist's UC…, a playlist's VL + list id. */
function collectionId(kind: MusicItemKind, path: string | null | undefined, id: string) {
  const browse = browseOf(path);
  if (browse) return browse;
  if (kind === "playlist") { const list = listOf(path) ?? id; return list.startsWith("VL") ? list : `VL${list}`; }
  return id || null;
}

export function fromDial(item: DialItem): MusicItem {
  const kind = DIAL_KIND[item.kind] ?? "song";
  const song = kind === "song" || kind === "episode";
  const id = song ? (item.videoId ?? videoOf(item.path) ?? item.id) : item.id;
  return {
    key: itemKey("ytm", kind, id), kind, source: "ytm", id, title: item.title, artist: item.subtitle ?? null, art: item.art ?? null,
    duration: item.seconds, isUpload: !!item.upload, path: item.path, browseId: song || kind === "station" ? null : collectionId(kind, item.path, item.id),
  };
}

export function fromYouTube(item: YouTubeMusicItem, upload = false): MusicItem {
  const kind: MusicItemKind = item.kind === "track" ? "song" : item.kind;
  const id = kind === "song" ? (videoOf(item.path) ?? item.id) : item.id;
  return {
    key: itemKey("ytm", kind, id), kind, source: "ytm", id, title: item.title, artist: item.subtitle ?? null, art: item.portrait ?? item.art ?? null,
    isUpload: upload, path: item.path, browseId: kind === "song" ? null : collectionId(kind, item.path, item.id),
  };
}

/** A library entry or a remembered item (Recently played, Recent searches). Files keep their path as id. */
export function fromEntry(entry: MusicEntry | MusicRef): MusicItem {
  const full = entry as MusicEntry;
  if (full.yt) return { ...fromYouTube(full.yt, entry.source === "up"), duration: full.duration, album: full.album ?? null };
  const kind: MusicItemKind = entry.kind === "song" ? "song" : entry.kind === "station" && entry.source === "pc" ? "playlist" : entry.kind;
  if (entry.source === "pc") {
    // The same key the library store gives files (libraryStore.ts), so a highlight or a pin finds the same item.
    const id = kind === "song" ? (entry.paths?.[0] ?? entry.key) : entry.key.split(":").slice(2).join(":");
    return { key: itemKey("file", kind, id), kind, source: "file", id, title: entry.title, artist: entry.subtitle ?? null, album: full.album ?? null,
      art: entry.art ?? null, duration: full.duration, path: entry.paths?.[0] };
  }
  const path = entry.path ?? "";
  const video = videoOf(path);
  const id = kind === "song" && video && isVideoId(video) ? video : entry.key.split(":").slice(2).join(":") || path;
  return { key: itemKey("ytm", kind, id), kind, source: "ytm", id, title: entry.title, artist: entry.subtitle ?? null, art: entry.art ?? null,
    duration: full.duration, isUpload: entry.source === "up", path, browseId: kind === "song" || kind === "station" ? null : collectionId(kind, path, id) };
}

/** A Speed dial pin (yours or YouTube Music's). Files are a collection of their tracks. */
export function fromPin(pin: SpeedDialPin): MusicItem {
  const kind: MusicItemKind = pin.kind === "track" ? "song" : pin.kind;
  if (pin.source === "local") {
    // Core 3.4.0 (code check N0481): the pin keeps the library key ("pc:album:X"); the item key is the library's own
    // ("file:album:X"), so the collection's songs are found again.
    const bare = pin.id.replace(/^(pc:[a-z]+:|local:)/, "");
    const id = kind === "song" ? (pin.tracks?.[0]?.path ?? bare) : bare;
    return { key: itemKey("file", kind, id), kind, source: "file", id, title: pin.title,
      artist: pin.subtitle ?? null, art: pin.art ?? null, path: pin.tracks?.[0]?.path };
  }
  const song = kind === "song" || kind === "episode";
  const id = song ? (pin.videoId ?? videoOf(pin.path) ?? pin.id) : (pin.playlistId ?? pin.id);
  return { key: itemKey("ytm", kind, id), kind, source: "ytm", id, title: pin.title, artist: pin.subtitle ?? null, art: pin.art ?? null,
    path: pin.path, browseId: song || kind === "station" ? null : collectionId(kind, pin.path, pin.id) };
}

/** Opens as a page (album, artist, playlist) rather than playing at once. */
export const hasPage = (item: Pick<MusicItem, "kind" | "browseId" | "source">) =>
  item.source === "ytm" && !!item.browseId && (item.kind === "album" || item.kind === "artist" || item.kind === "playlist");
