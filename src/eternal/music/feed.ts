// YouTube Music's own items (Home's shelves, Speed dial) as Music tab entries, and how one plays (Core 2.1.0,
// T20Music). A song plays with the rest of its shelf after it; a mix or radio as YouTube Music's Up next; an
// episode on its own; a show opens its page; an album, playlist or artist from its first song.
import type { YouTubeMusicItem } from "../../youtubeMusic";
import { playEntry, type MusicEntry } from "./catalog";
import { pinOfDial, playSpeedDial } from "./speedDial";
import type { MusicKind } from "./state";
import type { DialItem } from "./ytm";

const KIND: Record<DialItem["kind"], MusicKind> = { track: "song", episode: "song", album: "album", playlist: "playlist", station: "station", artist: "artist", podcast: "playlist" };

/** An item from YouTube Music's page as a Music tab entry (an upload keeps "up" as its source). */
export function entryOf(item: DialItem): MusicEntry {
  const yt: YouTubeMusicItem = { id: item.id, title: item.title, subtitle: item.subtitle ?? null, art: item.art ?? null, path: item.path,
    kind: item.kind === "track" || item.kind === "episode" ? "track" : item.kind === "station" || item.kind === "podcast" ? "playlist" : item.kind };
  return { key: `yt:${item.kind}:${item.id}`, kind: KIND[item.kind], source: item.upload ? "up" : "yt", title: item.title,
    subtitle: item.subtitle ?? undefined, art: item.art ?? null, path: item.path, duration: item.seconds, yt };
}

/** Plays an item of a shelf; a song takes the shelf's other songs after it. */
export function playItem(item: DialItem, shelf: DialItem[] = []) {
  if (item.kind === "track") {
    const songs = shelf.filter((other) => other.kind === "track").map(entryOf);
    return playEntry(entryOf(item), songs.length ? songs : [entryOf(item)]);
  }
  return playSpeedDial(pinOfDial(item));
}

export const isRound = (item: Pick<DialItem, "kind">) => item.kind === "artist";
