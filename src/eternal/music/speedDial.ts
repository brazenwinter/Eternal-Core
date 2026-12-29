// Speed dial (Core Legacy's page of six pinned playlists, albums and stations; 1.4.0): one list, kept in Core's
// settings (settings.aster.coreSpeedDial), shown both as the Control Center Music card's second page and as the
// Music tab's Speed dial shelf. The Music tab's X pins with `toggleSpeedDial`; one press on a pin plays it, the
// same way from either place (src/eternal/music/catalog.ts playEntry).
import { useMemo } from "react";
import { useYouTubeDialItems, youTubeStation, type DialItem } from "./ytm";
import { youtubeMusicOpen } from "../../youtubeMusic";
import { openPodcastShow } from "./source";
import { patchAster } from "../../aster";
import { t } from "../../i18n";
import type { Track } from "../../asterApi";
import { toast, useStore } from "../../store";
import { openFailed, playEntry, tracksFor, type MusicEntry } from "./catalog";
import type { MusicRef, MusicSource } from "./state";
import { settingNotSaved } from "../notices/problem";
import { playYouTubeEpisode } from "./ytmEpisode";

export const SPEED_DIAL_SIZE = 6;

export type SpeedDialPin = {
  /** Unique per source: the YouTube Music path, or "local:" + the first track's path. */
  id: string;
  title: string;
  /** "Playlist", "Album", "Station", "Song": shown under the title. */
  kind: "playlist" | "album" | "station" | "track" | "artist" | "podcast" | "episode";
  art?: string | null;
  source: "youtubeMusic" | "local";
  /** YouTube Music: the item's browse path. */
  path?: string;
  /** Files on this PC: the tracks to queue (at most 200). */
  tracks?: Track[];
  /** The Music tab's words for it: the line under the title, and where it came from (PC, UP, YT). */
  subtitle?: string;
  from?: MusicSource;
  /** Core 2.0.0: a station's seed song and list (it plays as a radio), from YouTube Music's own Speed dial. */
  videoId?: string | null;
  playlistId?: string | null;
  /** Shown from YouTube Music's own Speed dial (not one of your pins). */
  fromYouTube?: boolean;
};

declare module "../../types" {
  interface AsterSettings {
    /** Core 1.4.0: the Music card's Speed dial, in order. */
    coreSpeedDial?: SpeedDialPin[];
  }
}

const EMPTY: SpeedDialPin[] = [];
export const useSpeedDial = () => useStore((state) => state.settings?.aster?.coreSpeedDial ?? EMPTY);
const current = () => useStore.getState().settings?.aster?.coreSpeedDial ?? [];

function save(pins: SpeedDialPin[]) {
  void patchAster({ coreSpeedDial: pins.slice(0, SPEED_DIAL_SIZE) }).catch((error) => settingNotSaved(t("Speed dial"), () => save(pins), error, "music"));
}

export const isPinned = (id: string) => current().some((pin) => pin.id === id);

/** Pins an item, or takes it off when it's already there. A full dial takes nothing new: he unpins first. */
export function toggleSpeedDial(pin: SpeedDialPin): "pinned" | "unpinned" | "full" {
  const pins = current();
  if (pins.some((entry) => entry.id === pin.id)) {
    save(pins.filter((entry) => entry.id !== pin.id));
    return "unpinned";
  }
  if (pins.length >= SPEED_DIAL_SIZE) return "full";
  const tracks = pin.tracks?.slice(0, 200);
  save([...pins, { ...pin, ...(tracks ? { tracks } : {}) }]);
  return "pinned";
}

/** Pins (or unpins) with its toast. */
export function pinToSpeedDial(pin: SpeedDialPin) {
  const done = toggleSpeedDial(pin);
  toast(done === "full" ? t("Speed dial is full. Unpin something first.") : done === "pinned" ? t("Pinned to Speed dial") : t("Taken off Speed dial"), "info");
  return done === "pinned";
}

/** A Music tab item as a pin. Files on this PC keep their tracks, so the pin plays without the library loaded. */
export function pinOf(ref: MusicRef, given?: Track[]): SpeedDialPin {
  const tracks = given?.length ? given : ref.source === "pc" && ref.paths?.length ? tracksFor(ref.paths.slice(0, 200)) : undefined;
  return { id: ref.key, title: ref.title, kind: ref.kind === "song" ? "track" : ref.kind, art: ref.art ?? null,
    source: ref.source === "pc" ? "local" : "youtubeMusic", path: ref.path, subtitle: ref.subtitle, from: ref.source,
    ...(tracks?.length ? { tracks: tracks.slice(0, 200) } : {}) };
}

/** A pin as the Music tab's item. */
export function refOfPin(pin: SpeedDialPin): MusicRef & { tracks?: Track[] } {
  const kind = pin.kind === "track" || pin.kind === "episode" ? "song" : pin.kind === "podcast" ? "playlist" : pin.kind;
  return { key: pin.id, title: pin.title, kind, art: pin.art, path: pin.path, subtitle: pin.subtitle,
    source: pin.from ?? (pin.source === "local" ? "pc" : "yt"), paths: pin.tracks?.map((track) => track.path), tracks: pin.tracks };
}

/** The Music tab's shelf: the same pins, as its items. */
export function useSpeedDialRefs() {
  const pins = useSpeedDial();
  return useMemo(() => pins.map(refOfPin), [pins]);
}

export function unpinFromSpeedDial(id: string) { save(current().filter((pin) => pin.id !== id)); }

/** A tile of YouTube Music's own Speed dial as a pin (pressing X on it pins it for good). */
export function pinOfDial(item: DialItem): SpeedDialPin {
  return { id: `yt:${item.kind}:${item.id}`, title: item.title, kind: item.kind, art: item.art ?? null,
    source: "youtubeMusic", path: item.path, subtitle: item.subtitle ?? undefined, from: "yt", videoId: item.videoId, playlistId: item.playlistId, fromYouTube: true };
}

/** Core 2.0.0 (tour 1.4.0, "Speed dial empty"): your pins first, then YouTube Music's own Speed dial shelf (with
 *  its history and last good dial as fallbacks, ytm.ts), `limit` tiles at most. */
export function useSpeedDialTiles(limit: number, active = true) {
  const pins = useSpeedDial();
  const dial = useYouTubeDialItems(active);
  return useMemo(() => {
    const taken = new Set(pins.map((pin) => pin.path ?? pin.id));
    const extra = dial.map(pinOfDial).filter((pin) => !taken.has(pin.path ?? pin.id) && !pins.some((own) => own.id === pin.id));
    return [...pins, ...extra].slice(0, limit);
  }, [pins, dial, limit]);
}

/** One press: plays the pin, as the Music tab would (an album or playlist from its first song; a station as a
 *  radio; an episode on its own; a podcast opens its page). */
export async function playSpeedDial(pin: SpeedDialPin) {
  if (pin.source === "local" ? !pin.tracks?.length : !pin.path) { toast(t("Couldn't play {name}", { name: pin.title }), "warn"); return; }
  try {
    if (pin.kind === "station" && pin.playlistId) {
      const station = await youTubeStation(pin.playlistId, pin.videoId);
      if (!station.tracks.length) { toast(t("Nothing to play there yet"), "info"); return; }
      await youtubeMusicOpen(station.tracks[0].path, station.tracks);
      return;
    }
    if (pin.kind === "episode" && pin.path) {
      // 3.4.0 (code check N1239): an episode plays the way the Podcasts tab plays it, from its saved place, and saves a
      // new one as it goes.
      const id = /[?&]v=([0-9A-Za-z_-]{11})/.exec(pin.path)?.[1] ?? pin.videoId ?? null;
      if (id) { playYouTubeEpisode({ id, title: pin.title, show: pin.subtitle ?? null, art: pin.art ?? null }); return; }
      await youtubeMusicOpen(pin.path, [{ id: pin.id, title: pin.title, subtitle: pin.subtitle ?? null, art: pin.art ?? null, kind: "track", path: pin.path }], false);
      return;
    }
    if (pin.kind === "podcast" && pin.path) {
      openPodcastShow({ id: pin.path.replace("/browse/", ""), title: pin.title, art: pin.art, feed: `ytm:${pin.path.replace("/browse/", "")}` });
      return;
    }
  } catch (error) { openFailed(error); return; }
  await playEntry(refOfPin(pin) as MusicEntry);
}

export const speedDialKind = (pin: SpeedDialPin) => t(pin.kind === "playlist" ? "Playlist" : pin.kind === "album" ? "Album"
  : pin.kind === "station" ? "Station" : pin.kind === "artist" ? "Artist" : pin.kind === "podcast" ? "Podcast" : pin.kind === "episode" ? "Episode" : "Song");
