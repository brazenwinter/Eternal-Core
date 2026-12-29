// Core 2.4.0: X on anything in Music opens one sheet for it (the control rules: "X = options for what's focused, one sheet
// from the right, on every screen"). A song: Play next, Add to queue, Go to album, Go to artist, Pin to Speed dial. An
// album, artist or playlist: Open, Play, Shuffle, Pin. The screen adds its own rows after these (screenOptions.ts).
import { t } from "../../i18n";
import { toast } from "../../store";
import { SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { itemKey, type MusicItem } from "./item";
import { collectionPage } from "./ytmCollections";
import { hasPage } from "./itemsFrom";
import { fileTracksOf } from "./libraryStore";
import { openMusicPage } from "./nav";
import { player } from "./player";
import { isPinned, togglePin, type MusicRef } from "./state";

/** What Speed dial keeps of an item (the 2.3.0 pin shape, so pins made before still match). */
export function refOfItem(item: MusicItem): MusicRef {
  const kind = item.kind === "episode" ? "song" : item.kind === "podcast" ? "playlist" : item.kind;
  // Core 3.4.0 (code check N1229, N0481): a file album, artist or playlist pins all its songs, not none or the first.
  if (item.source === "file") {
    const songs = kind === "song" ? [] : fileTracksOf(item).map((track) => track.path);
    return { key: `pc:${kind}:${item.id}`, kind, source: "pc", title: item.title, subtitle: item.artist ?? undefined, art: item.art ?? null,
      paths: songs.length ? songs : item.path ? [item.path] : undefined };
  }
  return { key: item.key, kind, source: item.isUpload ? "up" : "yt", title: item.title, subtitle: item.artist ?? undefined, art: item.art ?? null,
    path: item.path ?? (item.browseId ? `/browse/${item.browseId}` : undefined) };
}

export function pinRow(ref: MusicRef): SheetRow {
  return { id: "pin", label: isPinned(ref.key) ? t("Take off Speed dial") : t("Pin to Speed dial"), icon: SHEET_ICONS.pin, run: () => {
    const done = togglePin(ref);
    toast(done === "full" ? t("Speed dial is full. Unpin something first.") : done === "pinned" ? t("Pinned to Speed dial") : t("Taken off Speed dial"), "info");
  } };
}

const pageOf = (kind: "album" | "artist", id: string, title: string): MusicItem =>
  ({ key: itemKey("ytm", kind, id), kind, source: "ytm", id, title, browseId: id });

/** Plays a collection's songs (read through its page), shuffled or not. */
export async function playCollection(item: MusicItem, shuffle = false) {
  if (!item.browseId) { void player.playQueue([item], 0); return; }
  try {
    const page = await collectionPage(item.browseId);
    const songs = page?.tracks ?? [];
    if (!songs.length) { toast(t("Nothing to play there yet"), "info"); return; }
    const order = [...songs];
    if (shuffle) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    await player.playQueue(order, 0);
  } catch { toast(t("That didn't open just now. Try again in a moment."), "warn"); }
}

/** The rows for one item. `pin`: the pin it makes where the screen knows a better one than refOfItem's. */
export function itemRows(item: MusicItem | undefined, pin?: MusicRef): SheetRow[] {
  if (!item) return pin ? [pinRow(pin)] : [];
  const ref = pin ?? refOfItem(item);
  const song = item.kind === "song" || item.kind === "episode";
  if (song) return [
    { id: "next", label: t("Play next"), icon: SHEET_ICONS.play, run: () => player.playNext(item) },
    { id: "queue", label: t("Add to queue"), icon: SHEET_ICONS.list, run: () => player.addToQueue(item) },
    ...(item.albumId ? [{ id: "album", label: t("Go to album"), sub: item.album ?? undefined, icon: SHEET_ICONS.library, chevron: true,
      run: () => openMusicPage(pageOf("album", item.albumId!, item.album ?? t("Album"))) }] : []),
    ...(item.artistId ? [{ id: "artist", label: t("Go to artist"), sub: item.artist ?? undefined, icon: SHEET_ICONS.note, chevron: true,
      run: () => openMusicPage(pageOf("artist", item.artistId!, item.artist ?? t("Artist"))) }] : []),
    ...(item.kind === "song" ? [pinRow(ref)] : []),
  ];
  return [
    ...(hasPage(item) || item.source === "file" ? [{ id: "open", label: t("Open"), icon: SHEET_ICONS.library, chevron: true, run: () => openMusicPage(item) }] : []),
    ...(hasPage(item) ? [
      { id: "play", label: t("Play"), icon: SHEET_ICONS.play, run: () => { void playCollection(item); } },
      ...(item.kind !== "artist" ? [{ id: "shuffle", label: t("Shuffle"), icon: SHEET_ICONS.refresh, run: () => { void playCollection(item, true); } }] : []),
    ] : []),
    ...(item.kind !== "podcast" ? [pinRow(ref)] : []),
  ];
}
