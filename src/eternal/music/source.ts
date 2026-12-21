// Which source the Music tab shows (Core 1.3.0): music on this PC or YouTube Music. YouTube Music is always a
// source, signed in or not (signed out, it shows a sign-in prompt); Spotify stays hidden (SPOTIFY_HIDDEN).
import { create } from "zustand";
import { toast, useStore } from "../../store";
import type { PodcastShow } from "./state";
import { useEffect, useMemo, useState } from "react";
import { openLocalMusicStage, openYouTubeMusicStage, seekMusic, selectQueuedTrack, setMusicVolume, skipTrack, toggleTrack, upcomingTrackIndices, useMusic } from "../../music";
import { nextMusicRepeat, type MusicQueueSnapshot } from "../../musicPlayer";
import { onUserMusicStarted } from "../../userMusicPlayback";
import { youtubeMusicPlayer, youtubeMusicQueue, type YouTubeMusicPlayer } from "../../youtubeMusic";
import { t } from "../../i18n";
import { core } from "../coreApi";
import { jumpPodcast, setPodcastVolume, togglePodcast, usePodcastPlayer } from "./podcastPlayer";

export type CoreMusicSource = "local" | "youtubeMusic";
const KEY = "core.musicSource";

function stored(): CoreMusicSource {
  try { return localStorage.getItem(KEY) === "youtubeMusic" ? "youtubeMusic" : "local"; } catch { return "local"; }
}

/** `signIn`: bumped to ask the Music tab to open YouTube Music's sign-in at once (from the Music widget).
 *  `show`: a podcast page to open (from Speed dial). */
export const useCoreMusic = create<{ source: CoreMusicSource; signIn: number; show?: { at: number; show: PodcastShow };
  /** 2.1.0: a Music tab to open (the full player of a podcast opens Podcasts). */
  tab?: "home" | "search" | "library" | "podcasts" }>(() => ({ source: stored(), signIn: 0 }));

/** Opens a podcast's page in the Music tab (a YouTube Music show's feed is "ytm:" + its id). */
export function openPodcastShow(show: PodcastShow) {
  useCoreMusic.setState({ show: { at: Date.now(), show } });
  useStore.setState({ view: "music", detailsId: null });
}

export function chooseMusicSource(source: CoreMusicSource) {
  useCoreMusic.setState({ source });
  try { localStorage.setItem(KEY, source); } catch { /* the session keeps it */ }
}

/** Opens the Music tab on YouTube Music, optionally straight into its sign-in. */
export function openYouTubeMusicSource(signIn = false) {
  chooseMusicSource("youtubeMusic");
  if (signIn) useCoreMusic.setState((state) => ({ signIn: state.signIn + 1 }));
  useStore.setState({ view: "music", detailsId: null });
}

// ---- What's playing, for the Control Center's Music widget (Core 2.0.0, review "Music") ----
// The widget used to keep its own idea of the source (aster.controlCenter.musicSource) and drive whichever player
// that was, even when another one was playing, so its buttons did nothing. Now it follows whatever started last:
// YouTube Music, your files, or a podcast. Choosing a source on the widget still shows that one until something
// else starts. build/2.0-cc owns the card's layout and pages; this is only the source.


export type ActiveMusicSource = "local" | "youtubeMusic" | "podcast";

const useActive = create<{ source?: ActiveMusicSource; checked: boolean }>(() => ({ checked: false }));
const follow = (source: ActiveMusicSource) => { if (useActive.getState().source !== source) useActive.setState({ source }); };

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  onUserMusicStarted((source) => { if (source === "local" || source === "youtubeMusic") follow(source); });
  useMusic.subscribe((state, previous) => { if (state.playing && !previous.playing && state.index >= 0) follow("local"); });
  usePodcastPlayer.subscribe((state, previous) => { if (state.playing && !previous.playing) follow("podcast"); });
}

/** Which source the Music widget shows: the one that started last (playing or paused), or the one chosen on the
 *  widget since. Undefined until anything has played this session, so the widget falls back to its own choice. */
export function useActiveMusicSource(): ActiveMusicSource | undefined {
  const source = useActive((state) => state.source);
  useEffect(() => {
    listen();
    if (useActive.getState().checked) return;
    useActive.setState({ checked: true });
    // After a reload, YouTube Music may still be holding a song in Core's player.
    if (usePodcastPlayer.getState().episode) { follow("podcast"); return; }
    if (useMusic.getState().index >= 0) { follow("local"); return; }
    void youtubeMusicPlayer().then((player) => { if (player?.title && !useActive.getState().source) follow("youtubeMusic"); }, () => undefined);
  }, []);
  return source;
}

/** The widget's own pick (a source button): shown until something else starts. */
export function chooseWidgetSource(source: ActiveMusicSource) { useActive.setState({ source }); }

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

// ---- The Player's data, for the Music tab's player bar and the Control Center's Player card and extended view ----
// Core 2.1.0 (T20Music, "Player · Start"). build/2.1-cc draws the card and its extended view; these hooks are the
// whole contract: what plays (`usePlayerNow`), its controls (`playerControl`), Up next (`usePlayerUpNext`,
// `playUpNext`), the song's thumbs, Save and lyrics (`useSongExtras`, `useLyrics`), and the full player
// (`openFullPlayer`). They follow the source that started last (useActiveMusicSource), else whatever has a song.
// YouTube Music is read once for every component that asks (one poll, about every 1.5 s, only while one is shown).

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
};
export type UpNextItem = { id: string; uri: string; title: string; artist?: string | null; art?: string | null;
  /** Where it is: "local" items are positions in your file queue, "youtubeMusic" items YouTube Music queue entries. */
  source: "local" | "youtubeMusic" };

type YtmRead = { player: YouTubeMusicPlayer | null; queue: MusicQueueSnapshot | null; at: number };
const useYtmRead = create<YtmRead>(() => ({ player: null, queue: null, at: 0 }));
let readers = 0;
let readTimer: ReturnType<typeof setInterval> | undefined;
let reading = false;
async function readYtm() {
  if (reading || document.hidden) return;
  reading = true;
  try {
    const [player, queue] = await Promise.all([youtubeMusicPlayer().catch(() => null), youtubeMusicQueue().catch(() => null)]);
    useYtmRead.setState({ player: player?.title?.trim() ? player : null, queue, at: Date.now() });
  } finally { reading = false; }
}
function useYtmPoll(active: boolean) {
  useEffect(() => {
    if (!active) return;
    readers++;
    if (readers === 1) { void readYtm(); readTimer = setInterval(() => void readYtm(), 1500); }
    return () => { readers--; if (!readers && readTimer) { clearInterval(readTimer); readTimer = undefined; } };
  }, [active]);
  return useYtmRead();
}
const videoOf = (uri?: string | null) => /[?&]v=([0-9A-Za-z_-]{11})/.exec(uri ?? "")?.[1] ?? null;

/** What plays now (or is paused), or null when nothing has a song. `active`: whether the caller is on screen. */
export function usePlayerNow(active = true): PlayerNow | null {
  const chosen = useActiveMusicSource();
  const ytm = useYtmPoll(active);
  const local = useMusic((state) => state.queue[state.index]);
  const { playing, elapsed, duration, shuffle, repeat, volume } = useMusic();
  const podcast = usePodcastPlayer();
  const source: ActiveMusicSource | undefined = chosen === "podcast" && podcast.episode ? "podcast"
    : chosen === "local" && local ? "local"
    : chosen === "youtubeMusic" && ytm.player ? "youtubeMusic"
    : ytm.player?.playing ? "youtubeMusic" : podcast.playing ? "podcast" : local ? "local" : ytm.player ? "youtubeMusic" : podcast.episode ? "podcast" : undefined;
  if (source === "local" && local) return { source, title: local.title, artist: local.artist, album: local.album, art: local.cover ?? null, playing, elapsed, duration,
    shuffle, repeat, volume: Math.round(volume), videoId: null, podcast: false, canShuffle: true, canRepeat: true };
  if (source === "podcast" && podcast.episode) return { source, title: podcast.episode.title, artist: podcast.episode.show, art: podcast.episode.art ?? null,
    playing: podcast.playing, elapsed: podcast.position, duration: podcast.duration, shuffle: false, repeat: "off", volume: Math.round(podcast.volume * 100),
    videoId: null, podcast: true, canShuffle: false, canRepeat: false };
  if (source === "youtubeMusic" && ytm.player) {
    const player = ytm.player;
    return { source, title: player.title, artist: player.artist, album: player.album ?? null, art: player.cover ?? null, playing: player.playing,
      elapsed: player.elapsed, duration: player.duration, shuffle: player.shuffle, repeat: player.repeat, volume: Math.round(player.volume),
      videoId: videoOf(ytm.queue?.current?.uri), podcast: false, canShuffle: player.canShuffle, canRepeat: player.canRepeat, notice: player.notice ?? null };
  }
  return null;
}

/** The Player's buttons, on whatever plays now. `seek` is in seconds; `volume` 0 to 100. */
export async function playerControl(now: Pick<PlayerNow, "source" | "shuffle" | "repeat"> | null,
  action: "toggle" | "next" | "previous" | "shuffle" | "repeat" | "seek" | "volume", value?: number) {
  if (!now) return;
  if (now.source === "podcast") {
    if (action === "toggle") togglePodcast();
    else if (action === "next") jumpPodcast(30);
    else if (action === "previous") jumpPodcast(-10);
    else if (action === "seek" && typeof value === "number") jumpPodcast(value - usePodcastPlayer.getState().position);
    else if (action === "volume" && typeof value === "number") setPodcastVolume(value / 100);
    return;
  }
  if (now.source === "local") {
    if (action === "toggle") toggleTrack();
    else if (action === "next" || action === "previous") skipTrack(action === "next" ? 1 : -1);
    else if (action === "shuffle") useMusic.setState({ shuffle: !now.shuffle });
    else if (action === "repeat") useMusic.setState({ repeat: nextMusicRepeat(now.repeat) });
    else if (action === "seek" && typeof value === "number") seekMusic(value);
    else if (action === "volume" && typeof value === "number") setMusicVolume(value);
    return;
  }
  const change = action === "toggle" || action === "next" || action === "previous" ? { action }
    : action === "shuffle" ? { shuffle: !now.shuffle } : action === "repeat" ? { repeat: nextMusicRepeat(now.repeat) }
    : action === "seek" && typeof value === "number" ? { position: value } : action === "volume" && typeof value === "number" ? { volume: value } : null;
  if (!change) return;
  const player = await youtubeMusicPlayer(change).catch(() => null);
  if (player) useYtmRead.setState({ player: player.title?.trim() ? player : null });
  void readYtm();
}

/** Up next: the songs after the one playing (40 at most). */
export function usePlayerUpNext(active = true): UpNextItem[] {
  const now = usePlayerNow(active);
  const ytm = useYtmRead((state) => state.queue);
  const { queue, index, shuffle } = useMusic();
  return useMemo(() => {
    if (now?.source === "youtubeMusic") return (ytm?.next ?? []).slice(0, 40).map((entry) => ({ id: entry.id, uri: entry.uri, title: entry.title,
      artist: entry.artist ?? null, art: entry.art ?? null, source: "youtubeMusic" as const }));
    if (now?.source === "local") return upcomingTrackIndices(queue.length, index, shuffle).slice(0, 40).map((position) => ({ id: String(position),
      uri: queue[position].path, title: queue[position].title, artist: queue[position].artist ?? null, art: queue[position].cover ?? null, source: "local" as const }));
    return [];
  }, [now?.source, ytm, queue, index, shuffle]);
}

/** Plays an Up next item now. */
export async function playUpNext(item: UpNextItem) {
  if (item.source === "local") { selectQueuedTrack(Number(item.id)); return; }
  await youtubeMusicQueue({ action: "jump", id: item.id, uri: item.uri }).catch(() => undefined);
  void readYtm();
}

/** The full-screen player for what plays (a podcast opens the Music tab's Podcasts). */
export function openFullPlayer(now: Pick<PlayerNow, "source"> | null) {
  if (!now) return;
  if (now.source === "local") openLocalMusicStage();
  else if (now.source === "youtubeMusic") openYouTubeMusicStage();
  else { useCoreMusic.setState({ tab: "podcasts" }); useStore.setState({ view: "music", detailsId: null }); }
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
