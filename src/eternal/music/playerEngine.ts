// Core 2.4.0: what's behind player.ts. Three engines, one player:
// - YouTube Music songs, uploads and YouTube Music episodes: YouTube Music's own player in Core's hidden signed-in
//   page (the owner's choice, "Yes, I have Premium"; src-tauri/src/eternal/ytm_player.rs and ytm_player.js), with
//   YouTube Music's own queue as Up next. Its events reach here as `core:music` (what plays, the queue) on every
//   change and once a second while playing; nothing here polls it. When the page fails twice, ordinary songs play on
//   the backup player (youtube_music.rs, no account), which sends the same events; uploads have no backup.
// - Files on this PC: Aster's audio element (src/music.ts), whose own events fill useMusic.
// - Podcast feeds (RSS): podcastPlayer.ts's audio element, whose own events fill usePodcastPlayer.
// Whichever started last is what the player shows (`useActiveMusicSource`). A press updates the view at once
// (optimistic) and the next event confirms it.
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import type { Track } from "../../asterApi";
import { seekMusic, selectQueuedTrack, setMusicVolume, skipTrack, startTrack, toggleTrack, upcomingTrackIndices, useMusic } from "../../music";
import { nextMusicRepeat } from "../../musicPlayer";
import { toast } from "../../store";
import { t } from "../../i18n";
import { youtubeMusicOpen, youtubeMusicPlayer, youtubeMusicQueue, type YouTubeMusicItem } from "../../youtubeMusic";
import { core } from "../coreApi";
import { isPlayable, itemKey, isVideoId, videoIdOf, type MusicItem } from "./item";
import { jumpPodcast, playEpisode, setPodcastVolume, togglePodcast, usePodcastPlayer } from "./podcastPlayer";
import type { NowItem, PlayerActions, PlayerRepeatMode, PlayerView } from "./player";
import { activeChosen, chooseWidgetSource, useActiveMusicSource, type ActiveMusicSource } from "./activeSource";
import { applyQueueChange, type QueueChange } from "./queueOps";
import { createHighlighter } from "./highlight";
import { reportProblem } from "../notices/problem";
// 3.3.0 (M3, the shell slice's PIP-follow hook): an episode Core opened in picture in picture takes the bar and its buttons.
import { PIP_COMMAND_EVENT, PIP_STATE_EVENT, sendPipCommand, sendPipVolume, usePipState, type PipState } from "../media/pip";
import { pipCommandFor, pipFollowed } from "./pipFollow";
import { skipMerges, type SentSkip } from "./skipMerge";
import { api } from "../../api";
import { historyAfter, holdsScreen, listFrom, pressSkip, sentSkip as afterSend, settleSkip, SKIP_SETTLE_MS, videoOfEntry, type SkipList } from "./skipQueue"; // 3.5.0 (tour 19)
import { gotoArgs, queueToShow, songEnded, startsNext, ENDED_GRACE_MS, type GotoWhat } from "./oneList"; // 4.0.0 (tour 12, 13)
import { skipFadePlan } from "./skipFade"; // 4.0.0 (tour 14)
import { playlistName, playlistSongs, savedLine } from "./upNextPlaylist"; // 4.0.0 (tour 14)
import { eternalSettings } from "../settings";

// ---- YouTube Music: the Rust player's events ----

/** One entry of the Rust player's queue (youtube_music_order.rs `Entry`). */
export type YtmEntry = { id: string; uri: string; title: string; artist?: string | null; art?: string | null; canRemove?: boolean;
  album?: string | null; seconds?: number; upload?: boolean;
  /** 3.1.0 (U2): the album's and the first artist's browse ids (Go to album, Go to artist). */
  albumId?: string | null; artistId?: string | null;
  /** 3.1.0 (U4): added by Core as the radio that follows a list ("Radio continues"). */
  radio?: boolean };
/** The Rust player's snapshot (youtube_music.rs `snapshot`). */
export type YtmNow = { id?: string; videoId?: string | null; title: string; artist?: string | null; album?: string | null; cover?: string | null;
  duration: number; elapsed: number; volume: number; playing: boolean; loading?: boolean; shuffle: boolean; repeat: PlayerRepeatMode;
  canShuffle?: boolean; canRepeat?: boolean; notice?: string | null; upload?: boolean;
  /** 2.4.0: YouTube Music paused here because the account plays on another device (Play takes it back). */
  elsewhere?: boolean;
  /** 2.4.0: an ad is playing (with Premium there should be none). */
  ad?: boolean;
  /** 2.4.0: "page" while YouTube Music's own player plays; absent on the backup player. */
  engine?: "page";
  /** 3.1.0 (U2): the album's and artist's browse ids of the song playing. */
  albumId?: string | null; artistId?: string | null;
  /** 3.1.0 (U1): where the picture came from (page, kept, mediaSession, thumbnail, core, none). */
  artFrom?: string };
/** 4.0.0 (tour 12): `follows` is false when YouTube Music's queue doesn't follow the song playing (its Up next isn't
 *  what plays next); Core then keeps its own list on screen (oneList.ts). */
export type YtmQueue = { current: YtmEntry | null; next: YtmEntry[]; follows?: boolean };
export type YtmEvent = { now: YtmNow | null; queue?: YtmQueue | null; rev?: number };

type YtmState = { now: YtmNow | null; queue: YtmQueue | null; at: number; heard: boolean };
export const useYtmPlayer = create<YtmState>(() => ({ now: null, queue: null, at: 0, heard: false }));

/** Applies one event (also used by tests). The queue only comes when it changed. */
export function applyYtmEvent(event: YtmEvent, at = Date.now()) {
  useYtmPlayer.setState((state) => ({ now: event.now ? { ...event.now, title: event.now.title?.trim() ? event.now.title : state.now?.title ?? "" } : null,
    queue: event.queue === undefined ? state.queue : event.queue, at, heard: true }));
}

/** Calls `run` with what the player says now and on every event after (Aster's Music widget page). Ends with the
 *  function it answers. */
export function followYtmPlayer(run: (now: YtmNow | null) => void) {
  listen();
  run(useYtmPlayer.getState().now);
  return useYtmPlayer.subscribe((state, previous) => { if (state.now !== previous.now) run(state.now); });
}

let listening = false;
function listen() {
  if (listening || !isTauri) return;
  listening = true;
  void import("@tauri-apps/api/event").then(({ listen: on }) => on<YtmEvent>("core:music", ({ payload }) => {
    fromPlayer(payload); // 3.5.0 (tour 19): a skip on its way keeps its song on screen
  }));
  // One read when the first screen asks (after a reload the player may already hold a song), then events only.
  void Promise.all([youtubeMusicPlayer().catch(() => null), youtubeMusicQueue().catch(() => null)]).then(([now, queue]) => {
    if (useYtmPlayer.getState().heard) return;
    applyYtmEvent({ now: now?.title?.trim() ? now as unknown as YtmNow : null, queue: queue as YtmState["queue"] });
  });
}

// ---- Shapes ----

const entryItem = (entry: YtmEntry): MusicItem => {
  const video = /[?&]v=([0-9A-Za-z_-]{11})/.exec(entry.uri)?.[1] ?? entry.id.split(":")[0];
  return { key: itemKey("ytm", "song", entry.id), kind: "song", source: "ytm", id: isVideoId(video) ? video : entry.id, title: entry.title,
    artist: entry.artist ?? null, album: entry.album ?? null, art: entry.art ?? null, duration: entry.seconds, isUpload: !!entry.upload, path: entry.uri,
    albumId: entry.albumId ?? null, artistId: entry.artistId ?? null, ...(entry.radio ? { radio: true } : {}) };
};
const trackItem = (track: Track): MusicItem => ({ key: itemKey("file", "song", track.path), kind: "song", source: "file", id: track.path,
  title: track.title, artist: track.artist ?? null, album: track.album ?? null, art: track.cover ?? null, duration: track.durationSeconds, path: track.path });

/** What the player shows: the source that started last, else whichever has a song. */
function pick(chosen: ActiveMusicSource | undefined, ytm: YtmState, local: boolean, podcast: { episode?: unknown; playing: boolean }): ActiveMusicSource | undefined {
  if (chosen === "podcast" && podcast.episode) return "podcast";
  if (chosen === "local" && local) return "local";
  if (chosen === "youtubeMusic" && ytm.now) return "youtubeMusic";
  if (ytm.now?.playing) return "youtubeMusic";
  if (podcast.playing) return "podcast";
  if (local) return "local";
  if (ytm.now) return "youtubeMusic";
  return podcast.episode ? "podcast" : undefined;
}

/** Re-renders twice a second while something plays and the caller is on screen, so the position moves between
 *  events. This only redraws; it asks the player nothing. */
function useTicking(on: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((value) => value + 1), 500);
    return () => clearInterval(timer);
  }, [on]);
}

/** 3.3.0 (M3): picture in picture's last state, for the actions (which run outside React). */
let pipNow: PipState = { active: false };
if (typeof window !== "undefined") {
  window.addEventListener(PIP_STATE_EVENT, (event) => {
    const detail = (event as CustomEvent<PipState>).detail;
    if (detail && typeof detail.active === "boolean") pipNow = detail;
  });
}

/** 3.3.0 (M3): what every bar shows while picture in picture plays an episode Core opened itself. */
function pipView(pip: PipState): PlayerView | null {
  const followed = pipFollowed(pip);
  if (!followed) return null;
  const current: NowItem = { key: itemKey("ytm", "episode", followed.id), kind: "episode", source: "ytm", id: followed.id, title: followed.title,
    artist: followed.show, art: followed.art, duration: followed.duration, position: followed.position,
    state: followed.playing ? "playing" : "paused", isUpload: false };
  return { current, queue: [], shuffle: false, repeat: "off", volume: Math.round(pip.volume ?? 100), episode: true, canShuffle: false, canRepeat: false };
}

export function usePlayerState(active = true): PlayerView {
  useEffect(() => { listen(); }, []);
  const followedPip = pipView(usePipState());
  const chosen = useActiveMusicSource();
  const ytm = useYtmPlayer();
  const music = useMusic();
  const podcast = usePodcastPlayer();
  const local = music.queue[music.index];
  const source = pick(chosen, ytm, !!local, podcast);
  const playing = source === "youtubeMusic" ? !!ytm.now?.playing && !ytm.now.loading : source === "local" ? music.playing : source === "podcast" ? podcast.playing : false;
  useTicking(active && playing && source === "youtubeMusic");
  const queue = useMemo(() => {
    if (source === "youtubeMusic") return (ytm.queue?.next ?? []).map(entryItem);
    if (source === "local") return upcomingTrackIndices(music.queue.length, music.index, music.shuffle, music.repeat).map((index) => trackItem(music.queue[index]));
    return [];
  }, [source, ytm.queue, music.queue, music.index, music.shuffle, music.repeat]);

  let current: NowItem | null = null;
  if (source === "youtubeMusic" && ytm.now) {
    const now = ytm.now;
    const entry = ytm.queue?.current;
    const base = entry ? entryItem(entry) : { key: itemKey("ytm", "song", now.videoId ?? now.title), kind: "song" as const, source: "ytm" as const,
      id: now.videoId ?? now.id ?? now.title, title: now.title };
    const moved = now.playing && !now.loading ? (Date.now() - ytm.at) / 1000 : 0;
    const duration = now.duration || entry?.seconds || 0;
    current = { ...base, title: now.title || base.title, artist: now.artist ?? base.artist ?? null, album: now.album ?? base.album ?? null,
      albumId: now.albumId ?? base.albumId ?? null, artistId: now.artistId ?? base.artistId ?? null,
      art: now.cover ?? base.art ?? null, position: Math.max(0, Math.min(duration || Infinity, now.elapsed + moved)), duration,
      state: now.loading ? "loading" : now.playing ? "playing" : "paused", isUpload: !!(now.upload ?? entry?.upload), notice: now.notice ?? null,
      elsewhere: !!now.elsewhere };
  } else if (source === "local" && local) {
    current = { ...trackItem(local), position: music.elapsed, duration: music.duration, state: music.playing ? "playing" : "paused", isUpload: false };
  } else if (source === "podcast" && podcast.episode) {
    const episode = podcast.episode;
    current = { key: itemKey("podcast", "episode", episode.id), kind: "episode", source: "podcast", id: episode.id, title: episode.title,
      artist: episode.show, art: episode.art ?? null, path: episode.audio, position: podcast.position, duration: podcast.duration,
      state: podcast.playing ? "playing" : "paused", isUpload: false };
  }
  if (followedPip) return followedPip; // 3.3.0 (M3)
  // 3.5.0 (tour 20): a YouTube Music episode is an episode on every screen: 10 back and 30 on in place of Previous and Next.
  const ytmEpisode = source === "youtubeMusic" && !!ytm.now?.videoId && ytm.now.videoId === episodeVideo;
  if (ytmEpisode && current) current = { ...current, kind: "episode" };
  return {
    current, queue,
    shuffle: source === "youtubeMusic" ? !!ytm.now?.shuffle : source === "local" ? music.shuffle : false,
    repeat: source === "youtubeMusic" ? ytm.now?.repeat ?? "off" : source === "local" ? music.repeat : "off",
    volume: source === "youtubeMusic" ? Math.round((ytm.now?.volume ?? 1) * 100) : source === "local" ? Math.round(music.volume) : Math.round(podcast.volume * 100),
    episode: source === "podcast" || ytmEpisode,
    canShuffle: source !== "podcast" && !ytmEpisode, canRepeat: source !== "podcast" && !ytmEpisode,
  };
}

// ---- Actions ----

function activeSource(): ActiveMusicSource | undefined {
  const music = useMusic.getState();
  return pick(activeChosen(), useYtmPlayer.getState(), !!music.queue[music.index], usePodcastPlayer.getState());
}

/** 3.4.0 (code check N0480/N1228): after a press that failed, what the player really has is read again and shown; if
 *  that read fails too, what was on screen before the press comes back (unless an event has changed it since). */
async function resync(before?: Pick<YtmState, "now" | "queue">) {
  const shown = useYtmPlayer.getState();
  const [now, queue] = await Promise.all([youtubeMusicPlayer().catch(() => undefined), youtubeMusicQueue().catch(() => undefined)]);
  const after = useYtmPlayer.getState();
  const untouched = after.now === shown.now && after.queue === shown.queue;
  if (now === undefined && queue === undefined) {
    if (before && untouched) applyYtmEvent({ now: before.now, queue: before.queue });
    return;
  }
  if (!untouched) return; // an event already said what plays
  applyYtmEvent({ now: now === undefined ? after.now : now?.title?.trim() ? now as unknown as YtmNow : null,
    queue: queue === undefined ? after.queue : queue as YtmState["queue"] });
}

/** The Rust player's change call; the answer is also applied at once (an event follows). */
async function ytmChange(change: Parameters<typeof youtubeMusicPlayer>[0]) {
  const before = { now: useYtmPlayer.getState().now, queue: useYtmPlayer.getState().queue };
  try {
    const now = await youtubeMusicPlayer(change);
    if (now) fromPlayer({ now: now as unknown as YtmNow });
  } catch (error) {
    sentSkip = null; // 4.0.0 (code check N1234): a failed skip never holds the next press back
    void resync(before);
    reportProblem({ area: "music", what: t("YouTube Music didn't take that"), why: t("Its player page didn't answer in time"),
      action: { label: t("Try again"), run: () => ytmChange(change) }, error });
  }
}

/** Instant Next/Previous on screen: show the song the press is going to at once (the player's event confirms it).
 *  YouTube Music's own queue is already in the order it plays (its shuffle reorders it); the backup player picks at
 *  random on Next with shuffle on, so there it waits for the event. */
function showAhead(direction: 1 | -1) {
  const state = useYtmPlayer.getState();
  if (!state.now || direction < 0 || state.now.repeat === "one") return;
  const next = state.queue?.next?.[0];
  if (!next || (state.now.shuffle && state.now.engine !== "page")) return;
  applyYtmEvent({ now: { ...state.now, title: next.title, artist: next.artist ?? null, cover: next.art ?? null, elapsed: 0, duration: next.seconds ?? 0,
    loading: true, playing: true, videoId: videoIdOf(entryItem(next)), upload: next.upload },
    queue: state.queue ? { current: next, next: state.queue.next.slice(1) } : null });
}

async function ytmQueue(change: QueueChange) {
  // On screen at once, then the Rust queue (its event confirms or puts it back).
  const state = useYtmPlayer.getState();
  const before = { now: state.now, queue: state.queue };
  if (state.queue) applyYtmEvent({ now: state.now, queue: applyQueueChange(state.queue, change) });
  try {
    const queue = await youtubeMusicQueue(change as never);
    if (queue) applyYtmEvent({ now: useYtmPlayer.getState().now, queue: queue as YtmState["queue"] });
  } catch (error) {
    console.warn("[core:music] queue", error);
    toast(t("Couldn't change Up next just now"), "warn");
    void resync(before);
  }
}

const asYtm = (item: MusicItem): YouTubeMusicItem => ({ id: item.id, title: item.title, subtitle: item.artist ?? null, art: item.art ?? null,
  kind: "track", path: item.path && item.path.startsWith("/watch") ? item.path : `/watch?v=${videoIdOf(item) ?? item.id}` });

/** 3.4.0 (code check N1226): every play press counts; a slow album or playlist read stops if a newer press came. */
let playRequest = 0;
/** 3.5.0 (tour 20): the YouTube Music episode Core started, by its video id (null: a song). */
let episodeVideo: string | null = null;

export const playerActions: PlayerActions = {
  async playQueue(items, index = 0) {
    const mine = ++playRequest;
    const chosen = items[Math.max(0, Math.min(index, items.length - 1))];
    if (!chosen) return false;
    // An album, artist, playlist or station plays from its first song (its page's tracks).
    if (!isPlayable(chosen)) {
      const tracks = await expand(chosen).catch(() => [] as MusicItem[]);
      if (mine !== playRequest) return false;
      if (!tracks.length) { toast(t("Nothing to play there yet"), "info"); return false; }
      return playerActions.playQueue(tracks, 0);
    }
    if (chosen.source === "file") {
      // Files play on their own player for now (they keep Aster's equalizer and surround); only files join this queue.
      const files = items.filter((item) => item.source === "file");
      const tracks = files.map(fileTrack).filter((track): track is Track => !!track);
      const at = tracks.findIndex((track) => track.path === chosen.id);
      if (!tracks.length || at < 0) { toast(t("Those files aren't in the library any more"), "warn"); return false; }
      chooseWidgetSource("local");
      startTrack(tracks, at);
      return true;
    }
    if (chosen.source === "podcast") {
      chooseWidgetSource("podcast");
      playEpisode({ id: chosen.id, title: chosen.title, show: chosen.artist ?? "", art: chosen.art ?? null, audio: chosen.path ?? "" });
      return true;
    }
    // YouTube Music: songs, uploads and episodes, the list's other songs after it.
    const songs = items.filter((item) => item.source === "ytm" && (item.kind === "song" || item.kind === "episode") && videoIdOf(item));
    const queue = songs.map(asYtm);
    const target = asYtm(chosen);
    chooseWidgetSource("youtubeMusic");
    // On screen at once.
    const prev = useYtmPlayer.getState().now;
    const at = songs.indexOf(chosen);
    sentSkip = null; // 4.0.0 (code check N1234): a new list ends any skip still counted as on its way
    // 3.5.0 (tour 19): the list's songs before this one are what Previous goes back through.
    startList(at > 0 ? songs.slice(0, at).map(toEntry) : [], toEntry(chosen));
    episodeVideo = chosen.kind === "episode" ? videoIdOf(chosen) ?? null : null; // 3.5.0 (tour 20)
    applyYtmEvent({ now: { title: chosen.title, artist: chosen.artist ?? null, cover: chosen.art ?? null, elapsed: 0, duration: chosen.duration ?? 0, volume: prev?.volume ?? 1,
      playing: true, loading: true, shuffle: prev?.shuffle ?? false, repeat: prev?.repeat ?? "off", videoId: videoIdOf(chosen), upload: chosen.isUpload },
      queue: { current: toEntry(chosen), next: (at >= 0 ? songs.slice(at + 1) : []).map(toEntry) } });
    // 2.5.0 (2.4.0 tour: "unhandled: youtube-music-content"): a song that didn't start gives one calm line. When Core's
    // own notice already says so on the player, that is the line; otherwise a toast.
    try {
      await youtubeMusicOpen(target.path, queue.length ? queue : [target], chosen.kind === "episode" ? false : undefined, chosen.start);
      return mine === playRequest;
    } catch (error) {
      console.warn("[core:music] open", error);
      if (mine !== playRequest) return false;
      // 3.4.0 (N1231): YouTube Music busy on another device says so calmly, as a press in the library does.
      if (String(error ?? "").includes("youtube-music-elsewhere")) toast(t("YouTube Music is playing on another device. Press the song again to play it here."), "info");
      else if (!useYtmPlayer.getState().now?.notice) toast(t(openFailedLines[openFailures++ % openFailedLines.length]), "warn");
      return false;
    }
  },
  play() { control("play"); },
  pause() { control("pause"); },
  toggle() { control("toggle"); },
  next() { control("next"); },
  previous() { control("previous"); },
  seek(seconds) {
    if (pipFollowed(pipNow)) { window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd: "seek-to", level: seconds } })); return; } // 3.3.0 (M3)
    const source = activeSource();
    if (source === "podcast") jumpPodcast(seconds - usePodcastPlayer.getState().position);
    else if (source === "local") seekMusic(seconds);
    else if (source === "youtubeMusic") {
      const state = useYtmPlayer.getState();
      if (state.now) applyYtmEvent({ now: { ...state.now, elapsed: seconds } });
      void ytmChange({ position: seconds });
    }
  },
  setVolume(volume) {
    if (pipFollowed(pipNow)) { sendPipVolume(volume); return; } // 3.3.0 (M3)
    const source = activeSource();
    if (source === "podcast") setPodcastVolume(volume / 100);
    else if (source === "local") setMusicVolume(volume);
    else if (source === "youtubeMusic") void ytmChange({ volume: volume / 100 });
  },
  playNext(item) { queueItem(item, "next"); },
  addToQueue(item) { queueItem(item, "add"); },
  removeFromQueue(index) {
    const source = activeSource();
    if (source === "local") { toast(t("Up next for files can't be changed yet"), "info"); return; }
    const entry = useYtmPlayer.getState().queue?.next?.[index];
    if (entry) void ytmQueue({ action: "remove", id: entry.id, uri: entry.uri });
  },
  moveInQueue(from, to) {
    if (activeSource() === "local") { toast(t("Up next for files can't be changed yet"), "info"); return; }
    const entry = useYtmPlayer.getState().queue?.next?.[from];
    if (entry && from !== to) void ytmQueue({ action: "move", id: entry.id, uri: entry.uri, to });
  },
  jumpTo(index) {
    const source = activeSource();
    if (source === "local") {
      const music = useMusic.getState();
      const position = upcomingTrackIndices(music.queue.length, music.index, music.shuffle, music.repeat)[index];
      if (position !== undefined) selectQueuedTrack(position);
      return;
    }
    dropSkip(); // 3.5.0 (tour 19): a song picked in Up next ends a skip in progress
    const state = useYtmPlayer.getState();
    const entry = state.queue?.next?.[index];
    if (!entry) return;
    if (state.now) applyYtmEvent({ now: { ...state.now, title: entry.title, artist: entry.artist ?? null, cover: entry.art ?? null, elapsed: 0, duration: entry.seconds ?? 0, loading: true, playing: true,
      videoId: videoOfEntry(entry), upload: !!entry.upload, notice: null },
      queue: { current: entry, next: state.queue!.next.slice(index + 1) } });
    // 4.0.0 (tour 12): on YouTube Music's own player the song picked is asked for by its id, like Next.
    if (state.now && listSkips(state)) {
      const list = listFrom(history, entryOfNow(state.now, state.queue?.current), state.queue?.next ?? []);
      sendList({ ...list, shown: list.shown + 1 + index }, "up next", 1);
      return;
    }
    void ytmQueue({ action: "jump", id: entry.id, uri: entry.uri });
  },
  setShuffle(on) {
    const source = activeSource();
    if (source === "local") useMusic.setState((music) => ({ shuffle: on ?? !music.shuffle }));
    else if (source === "youtubeMusic") void ytmChange({ shuffle: on ?? !useYtmPlayer.getState().now?.shuffle });
  },
  setRepeat(mode) {
    const source = activeSource();
    if (source === "local") useMusic.setState((music) => ({ repeat: mode ?? nextMusicRepeat(music.repeat) }));
    else if (source === "youtubeMusic") void ytmChange({ repeat: mode ?? nextMusicRepeat(useYtmPlayer.getState().now?.repeat ?? "off") });
  },
};

/** One calm line when a song didn't start, never the same twice running. */
const openFailedLines = ["That one wouldn't start just now. Try it again in a moment.", "YouTube Music didn't take that one. Another go in a moment should do it."];
let openFailures = 0;

function toEntry(item: MusicItem): YtmEntry {
  const id = videoIdOf(item) ?? item.id;
  return { id, uri: `/watch?v=${id}`, title: item.title, artist: item.artist ?? null, art: item.art ?? null, canRemove: true, seconds: item.duration, upload: item.isUpload,
    albumId: item.albumId ?? null, artistId: item.artistId ?? null };
}

/** 2.5.0: when a press last reached the player (the now-playing strip lights up for a few seconds after one). */
export const usePlayerPulse = create<{ at: number }>(() => ({ at: 0 }));

/** Whether any of the three players holds something (a song, a file, an episode). */
// 3.4.0 (code check N1227): the episode the bar follows in picture in picture counts, for the play/pause shortcut and
// "End of song", the same way the bar's own buttons drive it.
export function playerHasSomething(): boolean { return !!pipFollowed(pipNow) || activeSource() !== undefined; }
/** Core 3.4.0 (tour 21): whether Core's music plays right now (YouTube Music, a file or a podcast), for sounds that must
 *  never play over it (the game page's trailer). */
export function activeMusicPlaying(): boolean {
  const ytm = useYtmPlayer.getState();
  return !!(ytm.now?.playing && !ytm.now.loading) || useMusic.getState().playing || usePodcastPlayer.getState().playing;
}

/** 3.3.0 (N5): the last Next or Previous sent to YouTube Music's page, and the song it left. */
let sentSkip: SentSkip | null = null;

function control(action: "play" | "pause" | "toggle" | "next" | "previous") {
  const source = activeSource();
  usePlayerPulse.setState({ at: Date.now() });
  // 3.3.0 (M3): while the bar follows an episode in picture in picture, its buttons drive picture in picture.
  const followed = pipFollowed(pipNow);
  if (followed) {
    const press = pipCommandFor(action, followed);
    if (press?.cmd === "play-pause") sendPipCommand("play-pause");
    else if (press) window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd: "seek-to", level: press.level } }));
    return;
  }
  if (source === "podcast") {
    if (action === "next") jumpPodcast(30);
    else if (action === "previous") jumpPodcast(-10);
    else if (action === "toggle" || (action === "play") !== usePodcastPlayer.getState().playing) togglePodcast();
    return;
  }
  if (source === "local") {
    if (action === "next" || action === "previous") skipTrack(action === "next" ? 1 : -1);
    else if (action === "toggle" || (action === "play") !== useMusic.getState().playing) toggleTrack();
    return;
  }
  if (source !== "youtubeMusic") return;
  const state = useYtmPlayer.getState();
  // 3.5.0 (tour 20): on a YouTube Music episode, Next and Previous are 30 seconds on and 10 back.
  if ((action === "next" || action === "previous") && state.now?.videoId && state.now.videoId === episodeVideo) {
    playerActions.seek(Math.max(0, (state.now.elapsed ?? 0) + (action === "next" ? 30 : -10)));
    return;
  }
  // 3.5.0 (tour 19): on YouTube Music's own player, Next and Previous move through Core's own list at once.
  if ((action === "next" || action === "previous") && listSkips(state) && pressInList(action === "next" ? 1 : -1, state)) return;
  // 3.3.0 (N5): a Next or Previous while the last one is on its way merges into it (skipMerge.ts). Previous more than
  // 3 s in only starts the song again, so it is never on its way.
  if (action === "next" || (action === "previous" && (state.now?.elapsed ?? 0) <= 3)) {
    const at = Date.now();
    if (skipMerges(sentSkip, at, state.now)) return;
    sentSkip = { at, from: state.now?.videoId ?? null };
  }
  if (action === "next") showAhead(1);
  else if (action === "previous") { /* Previous may restart the song: the event says which */ }
  else if (state.now) {
    const playing = action === "toggle" ? !(state.now.playing && !state.now.elsewhere) : action === "play";
    applyYtmEvent({ now: { ...state.now, playing, ...(playing ? { elsewhere: false, notice: null } : {}) } });
    // 4.0.0 (tour 13): every stop says who asked for it; a pause on purpose starts nothing when the song ends.
    if (!playing) { notePausedOnPurpose(); if (isTauri) void api.log("info", "[core:music] stop: paused by a press (the player's button, a shortcut or Jarvis)"); }
  }
  void ytmChange({ action });
}

// ---- 3.5.0 (his 3.4.0 tour 19): Core's own list for Next and Previous (skipQueue.ts) ----

/** The songs before the one playing (Previous goes back through them), the song the player last said it plays, the
 *  presses in progress, and the song asked for that hasn't arrived yet. */
let history: YtmEntry[] = [];
let confirmed: YtmEntry | null = null;
let skipping: SkipList | null = null;
let asked: { video: string | null; at: number } | null = null;
let settleTimer = 0;
let presses = 0;
/** A song was asked for and hasn't arrived: the player's own Next would merge into that press, so a jump goes instead. */
let inFlight = false;

const skipLog = (line: string) => { if (isTauri) void api.log("info", `[core:music] skip: ${line}`); };

/** Next and Previous go through Core's list on YouTube Music's own player, with Up next known and repeat-one off (the
 *  backup player picks at random with shuffle, and repeat-one starts the same song again: those keep the old way). */
function listSkips(state: YtmState): boolean {
  // 4.0.0 (tour 12): also when YouTube Music's queue doesn't hold the song playing (no current entry): that was the case
  // that went to a radio or a leftover list. Core's list knows the song playing and what comes after it.
  return !!state.now && state.now.engine === "page" && state.now.repeat !== "one";
}

/** The song playing as an entry (from Up next's current one when it is the same song). */
function entryOfNow(now: YtmNow, current: YtmEntry | null | undefined): YtmEntry {
  const video = now.videoId ?? null;
  if (current && videoOfEntry(current) === video) return current;
  return { id: now.id ?? `${video ?? now.title}#0`, uri: `/watch?v=${video ?? ""}`, title: now.title, artist: now.artist ?? null, art: now.cover ?? null,
    upload: !!now.upload, seconds: now.duration || undefined, album: now.album ?? null, albumId: now.albumId ?? null, artistId: now.artistId ?? null };
}

function startList(before: YtmEntry[], chosen: YtmEntry) {
  dropSkip();
  history = before.slice(-100);
  confirmed = chosen;
}

function dropSkip() {
  window.clearTimeout(settleTimer);
  skipping = null;
  asked = null;
  presses = 0;
  inFlight = false;
}

/** What the player says, as it arrives (its events, and the answers to Core's own calls). While a skip is on its way the
 *  song on screen stays the one asked for, and only the volume, shuffle and repeat are taken; once the song asked for
 *  plays (or after SKIP_KEEP_SHOWN_MS) the player's word is shown again. */
function fromPlayer(event: YtmEvent) {
  const now = event.now;
  const video = now?.videoId ?? null;
  if (now && holdsScreen(asked, Date.now(), { video, loading: !!now.loading })) {
    const shown = useYtmPlayer.getState().now;
    if (shown) applyYtmEvent({ now: { ...shown, volume: now.volume, shuffle: now.shuffle, repeat: now.repeat } });
    return;
  }
  if (asked) {
    const arrived = !!video && video === asked.video;
    skipLog(arrived ? `the song asked for plays, ${Date.now() - asked.at} ms after the last press` : "the song asked for didn't come; showing what plays");
    if (!arrived) history = historyAfter(history, confirmed, video);
    asked = null;
    skipping = null;
    inFlight = false;
  } else if (now && video && confirmed && videoOfEntry(confirmed) !== video) {
    history = historyAfter(history, confirmed, video); // the player moved on by itself, or another screen moved it
  }
  // 4.0.0 (tour 12): where YouTube Music's queue doesn't follow the song playing, Core's own list stays on screen.
  const queue = queueToShow(useYtmPlayer.getState().queue, event.queue, video) as YtmQueue | null | undefined;
  const shown = queue === event.queue ? event : { ...event, queue };
  if (now && video) confirmed = entryOfNow(now, queue?.current ?? useYtmPlayer.getState().queue?.current);
  applyYtmEvent(shown);
  watchEnded(now);
}

// ---- 4.0.0 (his 3.5.0 tour 13): a song that ended with nothing after it ----
// His log: quiet at 2:54, 3:12 and 5:55 PM, each time after a song outside YouTube Music's own list, so nothing told the
// next one to start. The page starts it 1.5 s after the end (ytm_player.js `onEnded`); this is Core's own look, a few
// seconds later, for a page whose timers were held back.
let endedVideo: string | null = null;
let endedAt = 0;
let endedTimer = 0;
let advancedFor: string | null = null;
/** When Core last paused the music on purpose (a press, a film, a game, the sleep timer). */
let pausedAt = 0;
/** The sleep timer's "End of song" waits for this song's end: nothing starts after it. */
let stopAtEnd = false;
export function setStopAtEndOfSong(on: boolean) { stopAtEnd = on; }
/** Core paused it on purpose (anything that stops the music says so, musicHold.ts); the song's end then starts nothing. */
export function notePausedOnPurpose() { pausedAt = Date.now(); }

function watchEnded(now: YtmNow | null) {
  const video = now?.videoId ?? null;
  if (!songEnded(now) || !video) { if (endedVideo && video !== endedVideo) { endedVideo = null; window.clearTimeout(endedTimer); } return; }
  if (endedVideo === video) return;
  endedVideo = video;
  endedAt = Date.now();
  window.clearTimeout(endedTimer);
  endedTimer = window.setTimeout(checkEnded, ENDED_GRACE_MS + 100);
}

function checkEnded() {
  const state = useYtmPlayer.getState();
  const now = state.now;
  const video = now?.videoId ?? null;
  if (!now || video !== endedVideo || !songEnded(now)) return;
  const next = state.queue?.next ?? [];
  const pausedOnPurpose = stopAtEnd || Date.now() - pausedAt < 15_000;
  if (!startsNext({ ended: true, endedAt, at: Date.now(), hasNext: next.length > 0, pausedOnPurpose, alreadyFor: advancedFor, video })) {
    if (!next.length) skipLog(`${video} ended with nothing after it in Core's list`);
    else if (pausedOnPurpose) skipLog(`${video} ended; nothing starts after it (${stopAtEnd ? "the sleep timer's End of song" : "Core paused the music on purpose"})`);
    return;
  }
  advancedFor = video;
  const list = listFrom(history, entryOfNow(now, state.queue?.current), next);
  skipLog(`${video} ended and nothing started after it; Core plays the next song itself (${videoOfEntry(list.list[list.shown + 1]) ?? "?"})`);
  sendList({ ...list, shown: list.shown + 1 }, "song ended", 0);
}

/** One Next or Previous through Core's list. False: the old way takes it (the end of the list, where YouTube Music's
 *  radio or the songs before Core's list come from the page itself). */
function pressInList(direction: 1 | -1, state: YtmState): boolean {
  const now = state.now!;
  // Previous more than 3 s into the song playing starts it again (as YouTube Music does), when nothing is on its way.
  if (direction < 0 && !skipping && !asked && (now.elapsed ?? 0) > 3) return false;
  const list = skipping ?? listFrom(history, entryOfNow(now, state.queue?.current), state.queue?.next ?? []);
  const moved = pressSkip(list, direction);
  if (!moved) {
    if (!skipping && !asked) return false;
    return true; // the end of the list while a skip is on its way: nothing more to move to yet
  }
  // 4.0.0 (tour 14): the first press lowers the song while the presses settle; the name below changes at once.
  if (!skipping) fadeOut(direction > 0 ? "next" : "previous");
  skipping = moved;
  presses += 1;
  const entry = moved.list[moved.shown];
  asked = { video: videoOfEntry(entry), at: Date.now() };
  applyYtmEvent({ now: { ...now, id: entry.id, title: entry.title, artist: entry.artist ?? null, album: entry.album ?? null, cover: entry.art ?? null,
    albumId: entry.albumId ?? null, artistId: entry.artistId ?? null, elapsed: 0, duration: entry.seconds ?? 0, loading: true, playing: true,
    videoId: videoOfEntry(entry), upload: !!entry.upload, notice: null },
    queue: { current: entry, next: moved.list.slice(moved.shown + 1) } });
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(settle, SKIP_SETTLE_MS);
  return true;
}

/** The presses stopped: the song shown plays, once. */
function settle() {
  const list = skipping;
  if (!list) return;
  const send = settleSkip(list, inFlight);
  const count = presses;
  presses = 0;
  if (send.kind === "none") {
    // Back on the song playing: nothing to ask for; the next answer from the player is shown as it is.
    const playing = list.list[list.playing];
    if (!inFlight) { asked = null; skipping = null; }
    else asked = { video: videoOfEntry(playing), at: asked?.at ?? Date.now() };
    fadeBack();
    skipLog(`${count} press${count === 1 ? "" : "es"}, back on the song playing; nothing sent`);
    return;
  }
  sendList(list, list.shown > list.playing ? "next" : "previous", count);
}

/** 4.0.0 (tour 12): Core's list with `list.shown` as the song to play: it is asked for by its id (`ytm_goto`), whether or
 *  not YouTube Music's own queue holds it, so what plays is always the song on screen. */
function sendList(list: SkipList, what: GotoWhat, count: number) {
  const entry = list.list[list.shown];
  if (!entry) return;
  history = list.list.slice(0, list.shown).slice(-100);
  confirmed = entry;
  skipping = afterSend(list);
  inFlight = true;
  asked = { video: videoOfEntry(entry), at: Date.now() };
  const presses = count > 0 ? `${count} press${count === 1 ? "" : "es"}; ` : "";
  skipLog(`${presses}${what}: asking for the song shown, ${videoOfEntry(entry) ?? "?"}${entry.upload ? " (an upload)" : ""}, by its id`);
  const failed = (error: unknown) => {
    fadeBack();
    dropSkip();
    void resync();
    reportProblem({ area: "music", what: t("YouTube Music didn't take that"), why: t("Its player page didn't answer in time"), error });
  };
  const args = gotoArgs(list.list, list.shown, what);
  if (!args) { failed(new Error("no song id")); return; }
  const fadeIn = skipFadeIn(what);
  void core<unknown>("ytm_goto", { ...args, fadeIn }).catch((error) => {
    // The backup player (no account) is in use: the list starts there instead, from the song shown.
    if (!String(error ?? "").includes("youtube-music-backup")) { failed(error); return; }
    const items = list.list.map((item) => ({ id: videoOfEntry(item) ?? item.id, title: item.title, subtitle: item.artist ?? null, art: item.art ?? null,
      kind: "track" as const, path: item.uri, upload: !!item.upload, seconds: item.seconds }));
    void youtubeMusicOpen(entry.uri, items as YouTubeMusicItem[], undefined, 0).catch(failed);
  });
}

/** 4.0.0 (tour 14): the skip fade (skipFade.ts). The page lowers the song on the first press, brings the song asked for
 *  up once it plays (`fadeIn`, sent with the skip), and puts the level back in full by itself on a pause, a stop or 4 s
 *  without the song. Only YouTube Music's page player fades; the backup player and files skip as before. */
let fadedDown = false;
const fadesOn = () => eternalSettings().musicFades !== false;
function fadeOut(what: GotoWhat) {
  const plan = skipFadePlan(fadesOn(), what);
  if (!plan || !isTauri) return;
  fadedDown = true;
  void core<boolean>("ytm_skip_fade", { to: 0, ms: plan.outMs }).catch(() => { fadedDown = false; });
}
function fadeBack() {
  if (!fadedDown) return;
  fadedDown = false;
  void core<boolean>("ytm_skip_fade", { to: 1, ms: 0 }).catch(() => undefined);
}
function skipFadeIn(what: GotoWhat): number | undefined {
  const plan = skipFadePlan(fadesOn(), what);
  const was = fadedDown;
  fadedDown = false;
  return plan && was ? plan.inMs : undefined;
}

/** 4.0.0 (tour 14, "Keep a good queue"): saves Up next, as it shows now, as a new private playlist in his YouTube Music
 *  named for the day. Only from the full player's X sheet (Up next, X, then A), on his press. */
export async function saveUpNext(at = new Date()): Promise<boolean> {
  const next = useYtmPlayer.getState().queue?.next ?? [];
  const songs = playlistSongs(next);
  if (!songs.videoIds.length) { toast(t("Up next is empty"), "info"); return false; }
  const name = playlistName(at);
  if (isTauri) void api.log("info", `[core:music] Up next: saving ${songs.videoIds.length} songs as a playlist (${songs.uploads.length} uploads among them), on his press`);
  try {
    const answer = await core<{ saved?: boolean; count?: number; leftOut?: number; why?: string } | null>("ytm_save_playlist", { title: name, ...songs });
    const line = savedLine(answer, name);
    toast(t(line.text), line.ok ? "good" : "warn");
    return line.ok;
  } catch (error) {
    reportProblem({ area: "music", what: t("YouTube Music didn't save the playlist"), why: t("Its page didn't answer in time"), error });
    return false;
  }
}

function queueItem(item: MusicItem, where: "next" | "add") {
  const source = activeSource();
  if (item.source !== "ytm" || !videoIdOf(item)) {
    toast(t(item.source === "file" ? "Files can't join this Up next yet" : "Only songs can join Up next"), "info");
    return;
  }
  // 4.0.0 (code check N0485): a file or a podcast playing isn't interrupted. A YouTube Music queue that is there (even
  // paused behind a file or podcast) takes the song; only with nothing loaded at all does the song start at once.
  if (!useYtmPlayer.getState().now) {
    if (source === "local" || source === "podcast") { toast(t("Songs join YouTube Music's Up next, and a file or podcast is playing now"), "info"); return; }
    void playerActions.playQueue([item], 0);
    return;
  }
  const entry = toEntry(item);
  void ytmQueue({ action: where, id: entry.id, uri: entry.uri, entry });
  toast(t(where === "next" ? "Plays next" : "Added to Up next"), "info");
}

// ---- Files and collections (bound by libraryStore.ts, which knows the library) ----
let fileTrack: (item: MusicItem) => Track | undefined = () => undefined;
let expand: (item: MusicItem) => Promise<MusicItem[]> = async () => [];
export function bindLibrary(find: (item: MusicItem) => Track | undefined, tracksOf: (item: MusicItem) => Promise<MusicItem[]>) {
  fileTrack = find;
  expand = tracksOf;
}

// ---- Ready on highlight ----
// 2.4.0: with YouTube Music's own player, readying is only making sure Core's page is up (Rust, ytm_ready); nothing is
// looked up. On the backup player, the song is looked up as before (one at a time; a new highlight cancels the last).
const highlight = createHighlighter((id) => { void core<boolean>("ytm_ready", { id }).catch(() => undefined); });
/** Highlighting a song readies it a moment after. */
export function prefetchItem(item: MusicItem | null | undefined) {
  if (!isTauri) return;
  highlight(videoIdOf(item));
}

/** 3.1.0 (U2, the sleep timer's "End of song"): which song plays now, whichever player has it (null: nothing). */
/** 3.4.0 (code check N1225): the song playing has run to its end and stopped there (the queue had nothing after it). */
export function nowPlayingAtEnd(): boolean {
  const source = activeSource();
  const ended = (position: number, duration: number, playing: boolean) => !playing && duration > 0 && position >= duration - 1.5;
  if (source === "youtubeMusic") { const now = useYtmPlayer.getState().now; return !!now && ended(now.elapsed ?? 0, now.duration ?? 0, !!now.playing); }
  if (source === "podcast") { const pod = usePodcastPlayer.getState(); return ended(pod.position, pod.duration, pod.playing); }
  return false;
}

export function nowPlayingKey(): string | null {
  const followed = pipFollowed(pipNow);
  if (followed) return followed.id; // N1227
  const source = activeSource();
  if (source === "youtubeMusic") return useYtmPlayer.getState().now?.videoId ?? null;
  if (source === "local") { const music = useMusic.getState(); return music.queue[music.index]?.path ?? null; }
  if (source === "podcast") return usePodcastPlayer.getState().episode?.id ?? null;
  return null;
}
