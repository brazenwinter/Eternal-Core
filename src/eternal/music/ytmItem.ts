// Core 2.4.0: YouTube Music items as Core's page reads them (src-tauri/src/eternal/ytm_page.js `row`/`card`), turned
// into MusicItems. Pure: node tests import it.
import type { MusicItem, MusicItemKind } from "./item";

// (No value imports: node's tests load this file directly.)
const isVideoId = (value: unknown): value is string => typeof value === "string" && /^[0-9A-Za-z_-]{11}$/.test(value);
const itemKey = (source: string, kind: string, id: string) => `${source}:${kind}:${id}`;

/** One item as the page bridge answers it (titles, ids, art and lengths only). */
export type RawItem = {
  kind: MusicItemKind | "track";
  id: string;
  title: string;
  artist?: string | null;
  album?: string | null;
  subtitle?: string | null;
  art?: string | null;
  seconds?: number;
  upload?: boolean;
  browseId?: string | null;
  albumId?: string | null;
  artistId?: string | null;
  path?: string | null;
  start?: number;
};

export function fromRaw(raw: RawItem, upload = false): MusicItem | null {
  if (!raw || typeof raw.title !== "string" || !raw.title.trim() || typeof raw.id !== "string" || !raw.id) return null;
  const kind: MusicItemKind = raw.kind === "track" ? "song" : raw.kind;
  const song = kind === "song" || kind === "episode";
  if (song && !isVideoId(raw.id)) return null;
  const path = raw.path ?? (song ? `/watch?v=${raw.id}` : raw.browseId ? `/browse/${raw.browseId}` : undefined);
  return {
    key: itemKey("ytm", kind, raw.id), kind, source: "ytm", id: raw.id, title: raw.title.trim(),
    artist: raw.artist ?? raw.subtitle ?? null, album: raw.album ?? null, art: raw.art ?? null,
    duration: typeof raw.seconds === "number" && raw.seconds > 0 ? raw.seconds : undefined,
    isUpload: song ? !!(raw.upload || upload) : !!(raw.upload || upload) || undefined,
    path: path ?? undefined, browseId: raw.browseId ?? (song ? null : raw.id), albumId: raw.albumId ?? null, artistId: raw.artistId ?? null,
    start: typeof raw.start === "number" && raw.start > 0 ? raw.start : undefined,
  };
}

/** A list of raw items, bad ones and repeats left out. */
export function fromRawList(list: RawItem[] | null | undefined, upload = false): MusicItem[] {
  const seen = new Set<string>();
  const out: MusicItem[] = [];
  for (const raw of list ?? []) {
    const item = fromRaw(raw, upload);
    if (item && !seen.has(item.key)) { seen.add(item.key); out.push(item); }
  }
  return out;
}
