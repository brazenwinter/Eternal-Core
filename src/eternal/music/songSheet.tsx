// Core 3.1.0 (U2; board Tour30Music, "Every option for the song, in three groups"): the rows of a song's X sheet, with
// their icons and actions, from songRows.ts's plan. The Music tab (CoreMusic.tsx) shows them for the full player, the
// player bar, an Up next song and any song in a list; an album, artist or playlist gets collectionSections.
import { api } from "../../api";
import { t } from "../../i18n";
import { toast } from "../../store";
import { openLocalMusicStage, openYouTubeMusicStage } from "../../music";
import { SHEET_ICONS, sheetIcon, type SheetRow, type SheetSection } from "../ui/OptionsSheet";
import { itemKey, videoIdOf, type MusicItem } from "./item";
import { pinRow, playCollection, refOfItem } from "./itemSheet";
import { hasPage } from "./itemsFrom";
import { openLyricsView } from "./lyricsView";
import { openMusicPage } from "./nav";
import { player } from "./player";
import { sleepValue, stepSleepTimer } from "./sleepTimer";
import { shareAddress, songRowPlan, type SongFacts, type SongRowId } from "./songRows";
import { isPinned } from "./state";
import { youTubeStation } from "./ytm";
import { fromRawList } from "./ytmItem";

const ICONS: Record<SongRowId, ReturnType<typeof sheetIcon>> = {
  like: sheetIcon("M7 10v11H3V10zM7 10l4-8c1.7 0 3 1.3 3 3v3h5.5a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.1 21H7"),
  dislike: sheetIcon("M17 14V3h4v11zM17 14l-4 8c-1.7 0-3-1.3-3-3v-3H4.5a2 2 0 0 1-2-2.3l1.4-8A2 2 0 0 1 5.9 3H17"),
  save: sheetIcon("M4 4h4v16H4zM12 8v8M8 12h8M16 5l3.5-1 2.5 15-3.5 1z"),
  playlist: sheetIcon("M3 6h12M3 11h12M3 16h7M17 13v7M13.5 16.5h7"),
  radio: sheetIcon(<><circle cx="12" cy="12" r="2" /><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" /></>),
  album: sheetIcon(<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /></>),
  artist: sheetIcon(<><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>),
  credits: SHEET_ICONS.list,
  lyrics: sheetIcon("M4 6h16M4 11h11M4 16h14M4 21h8"),
  share: SHEET_ICONS.share,
  sleep: sheetIcon("M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"),
  stage: SHEET_ICONS.eye,
  pin: SHEET_ICONS.pin,
};

/** What the page knows of the song's thumbs and library (source.ts useSongExtras), with its two actions. */
export type SheetExtras = { state: "idle" | "loading" | "ready" | "error"; liked: boolean; disliked: boolean; saved: boolean | null; canSave: boolean;
  rate: (rating: "like" | "dislike" | "none") => Promise<void>; toggleSave: () => Promise<void> };

/** The second sheets a row opens (CoreMusic.tsx draws them). */
export type SongSheetNext = "playlists" | "credits" | "share";

export function songFacts(song: MusicItem, extras: SheetExtras | null, sleep: string): SongFacts {
  return { source: song.source, kind: song.kind === "episode" ? "episode" : "song", upload: !!song.isUpload, videoId: videoIdOf(song),
    albumId: song.albumId ?? null, artistId: song.artistId ?? null, album: song.album ?? null, artist: song.artist ?? null,
    extras: song.source === "ytm" && extras ? extras : null, pinned: isPinned(refOfItem(song).key), sleep, stage: song.source !== "podcast" };
}

/** Starts YouTube Music's radio from a song (its own "Start radio"). The song playing carries on where it is. */
async function startRadio(song: MusicItem, position: number | null) {
  const id = videoIdOf(song);
  if (!id) return;
  try {
    const station = await youTubeStation(`RDAMVM${id}`, id);
    const items = fromRawList(station.tracks.map((track) => ({ kind: "song" as const, id: track.id, title: track.title, artist: track.subtitle ?? null, art: track.art ?? null })));
    const at = Math.max(0, items.findIndex((item) => item.id === id));
    const list = items.length ? items : [song];
    if (position != null && list[at]) list[at] = { ...list[at], start: position };
    api.log("info", `[core:music] options: radio from ${id} (${items.length} songs)`);
    await player.playQueue(list, items.length ? at : 0);
    toast(t("Radio from {title}", { title: song.title }), "info");
  } catch { toast(t("YouTube Music didn't start that radio. Try again in a moment."), "warn"); }
}

const pageOf = (kind: "album" | "artist", id: string, title: string): MusicItem => ({ key: itemKey("ytm", kind, id), kind, source: "ytm", id, title, browseId: id });

/** The song's 13 rows in three groups. `playing`: the song is the one playing now (Start radio carries on from where it
 *  is). `open`: the second sheets (Add to playlist, Credits, Share to phone). */
export function songSections(song: MusicItem, extras: SheetExtras | null, playing: { position: number } | null, open: (next: SongSheetNext) => void): SheetSection[] {
  const facts = songFacts(song, extras, sleepValue());
  const run: Record<SongRowId, () => void | "stay"> = {
    like: () => { void extras?.rate(extras.liked ? "none" : "like"); return "stay"; },
    dislike: () => { void extras?.rate(extras.disliked ? "none" : "dislike"); return "stay"; },
    save: () => { void extras?.toggleSave(); return "stay"; },
    playlist: () => { open("playlists"); return "stay"; },
    radio: () => { void startRadio(song, playing ? playing.position : null); },
    album: () => { if (song.albumId) openMusicPage(pageOf("album", song.albumId, song.album ?? t("Album"))); },
    artist: () => { if (song.artistId) openMusicPage(pageOf("artist", song.artistId, song.artist ?? t("Artist"))); },
    credits: () => { open("credits"); return "stay"; },
    lyrics: () => openLyricsView(),
    share: () => { open("share"); return "stay"; },
    sleep: () => { stepSleepTimer(); return "stay"; },
    stage: () => { if (song.source === "file") openLocalMusicStage(); else openYouTubeMusicStage(); },
    pin: () => { pinRow(refOfItem(song)).run(); },
  };
  const groups = new Map<string, SheetRow[]>();
  for (const plan of songRowPlan(facts)) {
    const row: SheetRow = { id: plan.id, label: t(plan.label), sub: plan.sub ? t(plan.sub) : undefined, value: plan.value ? t(plan.value) : undefined,
      disabled: plan.disabled, chevron: plan.chevron, icon: ICONS[plan.id], run: run[plan.id] };
    groups.set(plan.group, [...(groups.get(plan.group) ?? []), row]);
  }
  return [...groups].map(([title, rows]) => ({ title: t(title), rows }));
}

/** Play next and Add to queue, for a song in a list (not the one playing, nor already in Up next). */
export function queueSection(song: MusicItem): SheetSection {
  return { title: t("Play"), rows: [
    { id: "next", label: t("Play next"), icon: SHEET_ICONS.play, run: () => player.playNext(song) },
    { id: "queue", label: t("Add to queue"), icon: SHEET_ICONS.list, run: () => player.addToQueue(song) },
  ] };
}

/** An album, artist or playlist: open, play, shuffle, share, pin. Rows that can't work are dimmed with why. */
export function collectionSections(item: MusicItem, open: (next: SongSheetNext) => void, pin?: ReturnType<typeof refOfItem>): SheetSection[] {
  const page = hasPage(item);
  const file = item.source === "file";
  const share = shareAddress(item);
  const noPage = t("YouTube Music gave no page for this one");
  return [
    { title: t("This {kind}", { kind: t(item.kind) }), rows: [
      { id: "open", label: t("Open"), icon: SHEET_ICONS.library, chevron: page || file, disabled: !(page || file), sub: page || file ? undefined : noPage,
        run: () => openMusicPage(item) },
      { id: "play", label: t("Play"), icon: SHEET_ICONS.play, disabled: !page, sub: page ? undefined : file ? t("Open it to play its songs") : noPage,
        run: () => { void playCollection(item); } },
      ...(item.kind !== "artist" ? [{ id: "shuffle", label: t("Shuffle"), icon: SHEET_ICONS.refresh, disabled: !page,
        sub: page ? undefined : file ? t("Open it to play its songs") : noPage, run: () => { void playCollection(item, true); } }] : []),
    ] },
    { title: t("More"), rows: [
      { id: "share", label: t("Share to phone"), icon: SHEET_ICONS.share, value: share ? t("QR code") : undefined, disabled: !share,
        sub: share ? undefined : item.isUpload ? t("Your uploads are private") : file ? t("Files on this PC aren't on YouTube Music") : noPage, run: () => { open("share"); return "stay" as const; } },
      ...(item.kind !== "podcast" ? [pinRow(pin ?? refOfItem(item))] : []),
    ] },
  ];
}
