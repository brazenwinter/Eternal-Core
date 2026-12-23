// Which source the Music tab shows (Core 1.3.0): music on this PC or YouTube Music. YouTube Music is always a
// source, signed in or not (signed out, it shows a sign-in prompt). Spotify's hidden code went in 2.4.0.
import { create } from "zustand";
import { toast, useStore } from "../../store";
import type { PodcastShow } from "./state";
import { useEffect, useMemo, useState } from "react";
import { openMusicPlayer } from "./nav";
import { t } from "../../i18n";
import { core } from "../coreApi";
import { jumpPodcast, setPodcastVolume, togglePodcast, usePodcastPlayer } from "./podcastPlayer";
import type { ActiveMusicSource } from "./activeSource";
import { videoIdOf, type MusicItem } from "./item";
import { playerActions, usePlayerState } from "./playerEngine";
import { setEternal } from "../settings";
import { useServiceLinks } from "../../serviceLinks";

export type CoreMusicSource = "local" | "youtubeMusic";
// 2.4.0: the choice lives in Core's settings file (eternal.musicSource). The window's own storage (2.3.0's key) is only
// read once, to carry an older choice over; a sign-out that clears that storage no longer loses it.
const OLD_KEY = "core.musicSource";
function oldChoice(): CoreMusicSource | null {
  try { const value = localStorage.getItem(OLD_KEY); return value === "youtubeMusic" || value === "local" ? value : null; } catch { return null; }
}
/** The source from settings; not chosen yet: YouTube Music when it's signed in, else files. */
export function musicSourceFrom(saved: CoreMusicSource | null | undefined, linked: boolean): CoreMusicSource {
  return saved ?? (linked ? "youtubeMusic" : "local");
}
const current = () => musicSourceFrom(useStore.getState().settings?.aster?.eternal?.musicSource ?? oldChoice(), !!useServiceLinks.getState().youtubeMusic);

/** `signIn`: bumped to ask the Music tab to open YouTube Music's sign-in at once (from the Music widget).
 *  `show`: a podcast page to open (from Speed dial). */
export const useCoreMusic = create<{ source: CoreMusicSource; signIn: number; show?: { at: number; show: PodcastShow };
  /** 2.1.0: a Music tab to open (the full player of a podcast opens Podcasts). */
  tab?: "home" | "search" | "library" | "podcasts" }>(() => ({ source: current(), signIn: 0 }));

// Follows the settings file (and the sign-in, while nothing is chosen); carries a 2.3.0 choice over once settings load.
let carried = false;
const follow = () => {
  const settings = useStore.getState().settings;
  if (settings && !carried) {
    carried = true;
    const old = oldChoice();
    if (old && !settings.aster?.eternal?.musicSource) void setEternal({ musicSource: old });
  }
  const source = current();
  if (useCoreMusic.getState().source !== source) useCoreMusic.setState({ source });
};
useStore.subscribe(follow);
useServiceLinks.subscribe(follow);

/** Opens a podcast's page in the Music tab (a YouTube Music show's feed is "ytm:" + its id). */
export function openPodcastShow(show: PodcastShow) {
  useCoreMusic.setState({ show: { at: Date.now(), show } });
  useStore.setState({ view: "music", detailsId: null });
}

export function chooseMusicSource(source: CoreMusicSource) {
  useCoreMusic.setState({ source });
  void setEternal({ musicSource: source });
}

/** Opens the Music tab on YouTube Music, optionally straight into its sign-in. */
export function openYouTubeMusicSource(signIn = false) {
  chooseMusicSource("youtubeMusic");
  if (signIn) useCoreMusic.setState((state) => ({ signIn: state.signIn + 1 }));
  useStore.setState({ view: "music", detailsId: null });
}

// ---- What's playing, for the Control Center's Music widget, the bar and Warp ----
// Core 2.4.0: one player behind all of them (player.ts / playerEngine.ts). These names stay for the widget and Warp;
// they read the same events-driven state, so the 1.5 s poll of 2.1.0 to 2.3.0 is gone and presses show at once.
export { chooseWidgetSource, useActiveMusicSource, type ActiveMusicSource } from "./activeSource";

/** A podcast as the widget's source: what plays and where it is. */
export function usePodcastWidget() {
  const { episode, playing, position, duration, volume } = usePodcastPlayer();
  return { title: episode?.title, artist: episode?.show, cover: episode?.art ?? null, playing, elapsed: position, duration, volume };
}

/** The widget's buttons on a podcast: play and pause, 30 seconds on (Next), 10 back (Previous), volume. */
export function podcastControl(change: { action?: string; volume?: number }) {
  if (typeof change.volume === "number") setPodcastVolume(change.volume);
  if (change.action === "toggle" || change.action === "play" || change.action === "pause") togglePodcast();
  else if (change.action === "next") jumpPodcast(30);
  else if (change.action === "previous") jumpPodcast(-10);
}

export type PlayerRepeat = "off" | "all" | "one";
export type PlayerNow = {
  source: ActiveMusicSource;
  title: string;
  artist?: string | null;
  album?: string | null;
  art?: string | null;
  playing: boolean;
  /** Seconds. */
  elapsed: number;
  duration: number;
  shuffle: boolean;
  repeat: PlayerRepeat;
  /** 0 to 100. */
  volume: number;
  /** YouTube Music: the song's video id (thumbs, Save, lyrics); null for files and podcasts. */
  videoId: string | null;
  /** A podcast: Previous and Next are 10 s back and 30 s on. */
  podcast: boolean;
  canShuffle: boolean;
  canRepeat: boolean;
  /** A short line for a few seconds after the player skipped a song that wouldn't play. */
  notice?: string | null;
  /** 2.4.0: the song is on its way after a press. */
  loading?: boolean;
  isUpload?: boolean;
};
export type UpNextItem = { id: string; uri: string; title: string; artist?: string | null; art?: string | null;
  /** Where it is: "local" items are positions in your file queue, "youtubeMusic" items YouTube Music queue entries. */
  source: "local" | "youtubeMusic";
  /** 2.4.0: its place in Up next. */
  index?: number };

const sourceOf = (item: MusicItem): ActiveMusicSource => item.source === "file" ? "local" : item.source === "podcast" ? "podcast" : "youtubeMusic";

/** What plays now (or is paused), or null when nothing has a song. `active`: whether the caller is on screen. */
export function usePlayerNow(active = true): PlayerNow | null {
  const view = usePlayerState(active);
  const now = view.current;
  if (!now) return null;
  return { source: sourceOf(now), title: now.title, artist: now.artist ?? null, album: now.album ?? null, art: now.art ?? null,
    playing: now.state !== "paused", elapsed: now.position, duration: now.duration, shuffle: view.shuffle, repeat: view.repeat, volume: view.volume,
    videoId: videoIdOf(now), podcast: view.episode, canShuffle: view.canShuffle, canRepeat: view.canRepeat, notice: now.notice ?? null,
    loading: now.state === "loading", isUpload: now.isUpload };
}

/** The Player's buttons, on whatever plays now. `seek` is in seconds; `volume` 0 to 100. */
export async function playerControl(now: Pick<PlayerNow, "source" | "shuffle" | "repeat"> | null,
  action: "toggle" | "next" | "previous" | "shuffle" | "repeat" | "seek" | "volume", value?: number) {
  if (!now) return;
  if (action === "toggle") playerActions.toggle();
  else if (action === "next") playerActions.next();
  else if (action === "previous") playerActions.previous();
  else if (action === "shuffle") playerActions.setShuffle(!now.shuffle);
  else if (action === "repeat") playerActions.setRepeat();
  else if (action === "seek" && typeof value === "number") playerActions.seek(value);
  else if (action === "volume" && typeof value === "number") playerActions.setVolume(value);
}

/** Up next: the songs after the one playing (40 at most). */
export function usePlayerUpNext(active = true): UpNextItem[] {
  const view = usePlayerState(active);
  const source = view.current ? sourceOf(view.current) : undefined;
  return useMemo(() => source === "local" || source === "youtubeMusic" ? view.queue.slice(0, 40).map((item, index) => ({
    id: source === "local" ? String(index) : `${index}:${item.key}`, uri: item.path ?? "", title: item.title, artist: item.artist ?? null, art: item.art ?? null,
    source, index })) : [], [source, view.queue]);
}

/** Plays an Up next item now. */
export async function playUpNext(item: UpNextItem) {
  if (typeof item.index === "number") playerActions.jumpTo(item.index);
}

/** The full-screen player for what plays (a podcast opens the Music tab's Podcasts). */
/** The Player's "Full player": Music's own full player (2.4.0), whatever plays; Aster's stage stays under its X. */
export function openFullPlayer(now: Pick<PlayerNow, "source"> | null) {
  if (!now) return;
  openMusicPlayer();
}

export type SongExtras = { state: "idle" | "loading" | "ready" | "error"; liked: boolean; disliked: boolean; saved: boolean | null; canSave: boolean; lyrics: string | null };
const NO_EXTRAS: SongExtras = { state: "idle", liked: false, disliked: false, saved: null, canSave: false, lyrics: null };
/** The song's thumbs, Save and lyrics (YouTube Music only), with `rate` and `toggleSave`, which show their new value at
 *  once and put it back if YouTube Music refuses. */
export function useSongExtras(videoId: string | null | undefined, active = true) {
  const [extras, setExtras] = useState<SongExtras>(NO_EXTRAS);
  useEffect(() => {
    if (!active || !videoId) { setExtras(NO_EXTRAS); return; }
    let live = true;
    setExtras({ ...NO_EXTRAS, state: "loading" });
    void core<{ liked: boolean; disliked: boolean; saved: boolean | null; canSave: boolean; lyrics: string | null } | null>("ytm_song_info", { id: videoId })
      .then((value) => { if (live) setExtras(value ? { ...value, state: "ready" } : { ...NO_EXTRAS, state: "error" }); }, () => { if (live) setExtras({ ...NO_EXTRAS, state: "error" }); });
    return () => { live = false; };
  }, [videoId, active]);
  const rate = async (rating: "like" | "dislike" | "none") => {
    if (!videoId) return;
    const before = extras;
    setExtras({ ...extras, liked: rating === "like", disliked: rating === "dislike" });
    try { await core("ytm_rate", { id: videoId, rating }); } catch { setExtras(before); toast(t("YouTube Music didn't take that. Try again in a moment."), "warn"); }
  };
  const toggleSave = async () => {
    if (!videoId || !extras.canSave) return;
    const before = extras;
    const saved = !extras.saved;
    setExtras({ ...extras, saved });
    try {
      if (!await core<boolean>("ytm_save", { id: videoId, saved })) throw new Error("refused");
    } catch { setExtras(before); toast(t("YouTube Music didn't take that. Try again in a moment."), "warn"); }
  };
  return { ...extras, rate, toggleSave };
}

/** A song's lyrics (the lyrics id from useSongExtras). `source` is YouTube Music's line saying where they're from. */
export function useLyrics(lyricsId: string | null | undefined, active = true) {
  const [value, setValue] = useState<{ state: "idle" | "loading" | "ready" | "none"; lines: string[]; source: string | null }>({ state: "idle", lines: [], source: null });
  useEffect(() => {
    if (!active || !lyricsId) { setValue({ state: lyricsId === null ? "none" : "idle", lines: [], source: null }); return; }
    let live = true;
    setValue({ state: "loading", lines: [], source: null });
    void core<{ lines: string[]; source: string | null } | null>("ytm_lyrics", { browseId: lyricsId })
      .then((answer) => { if (live) setValue(answer?.lines?.length ? { state: "ready", lines: answer.lines, source: answer.source } : { state: "none", lines: [], source: null }); },
        () => { if (live) setValue({ state: "none", lines: [], source: null }); });
    return () => { live = false; };
  }, [lyricsId, active]);
  return value;
}
