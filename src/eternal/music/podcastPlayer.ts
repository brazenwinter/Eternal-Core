// Podcast playback for the Music tab (Core 1.4.0): one audio element, resume where you stopped, a played mark
// at the end, the chosen speed. Starting an episode stops the songs; starting songs pauses the episode.
import { create } from "zustand";
import { core } from "../coreApi";
import { api } from "../../api";
import { stopTrack } from "../../music";
import { onUserMusicStarted } from "../../userMusicPlayback";
import { youtubeMusicPlayer } from "../../youtubeMusic";
import { t } from "../../i18n";
import { setPodcastAudible } from "./queueHold";
import { markPlayed, saveProgress, useMusicMemory, type PodcastShow } from "./state";

export type PodcastEpisode = {
  id: string; title: string; published?: string | null; duration?: number | null; audio: string; art?: string | null; summary?: string | null;
};
export type PodcastFeed = { title: string; author?: string | null; art?: string | null; description?: string | null; episodes: PodcastEpisode[] };
export type NowEpisode = { id: string; title: string; show: string; art?: string | null; audio: string };

export const searchPodcasts = (term: string) => core<PodcastShow[]>("podcast_search", { term });

const feeds = new Map<string, { at: number; feed: Promise<PodcastFeed> }>();
/** A show's feed, asked once every ten minutes at most. */
export function podcastFeed(url: string): Promise<PodcastFeed> {
  const kept = feeds.get(url);
  if (kept && Date.now() - kept.at < 10 * 60_000) return kept.feed;
  const feed = core<PodcastFeed>("podcast_feed", { url });
  feeds.set(url, { at: Date.now(), feed });
  feed.catch(() => feeds.delete(url));
  return feed;
}

export const usePodcastPlayer = create<{ episode?: NowEpisode; playing: boolean; position: number; duration: number; volume: number }>(() => ({
  playing: false, position: 0, duration: 0, volume: 1,
}));

/** The episode's own volume (0 to 1), from the Music widget's slider. */
export function setPodcastVolume(value: number) {
  const volume = Math.max(0, Math.min(1, value));
  if (audio) audio.volume = volume;
  usePodcastPlayer.setState({ volume });
}

let audio: HTMLAudioElement | undefined;
let lastSaved = 0;

function element() {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = "metadata";
  // In the page, so the interface soundtrack's own check sees it playing too.
  audio.dataset.corePodcast = "";
  audio.hidden = true;
  document.body.append(audio);
  const save = (force = false) => {
    const { episode } = usePodcastPlayer.getState();
    if (!episode || !audio) return;
    if (!force && Date.now() - lastSaved < 5000) return;
    lastSaved = Date.now();
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    if (audio.currentTime > 5) saveProgress(episode.id, { position: audio.currentTime, duration, at: Date.now(), show: episode.show, title: episode.title, audio: episode.audio, art: episode.art });
  };
  audio.addEventListener("play", () => { usePodcastPlayer.setState({ playing: true }); setPodcastAudible(true); });
  audio.addEventListener("pause", () => { usePodcastPlayer.setState({ playing: false }); setPodcastAudible(false); save(true); });
  audio.addEventListener("timeupdate", () => { usePodcastPlayer.setState({ position: audio!.currentTime }); save(); });
  audio.addEventListener("durationchange", () => usePodcastPlayer.setState({ duration: Number.isFinite(audio!.duration) ? audio!.duration : 0 }));
  audio.addEventListener("ended", () => {
    const { episode } = usePodcastPlayer.getState();
    if (episode) markPlayed(episode.id, true);
    usePodcastPlayer.setState({ playing: false });
    setPodcastAudible(false);
  });
  // 3.4.0 (code check N0475): a failed episode says so, and the next press loads it again.
  audio.addEventListener("error", () => {
    usePodcastPlayer.setState({ playing: false });
    setPodcastAudible(false);
    void import("../../store").then(({ toast }) => toast(t("That episode didn't load. Press play to try again."), "warn")).catch(() => undefined);
  });
  useMusicMemory.subscribe((state, previous) => { if (audio && state.speed !== previous.speed) audio.playbackRate = state.speed; });
  // The user started songs: the episode steps aside, keeping its place.
  onUserMusicStarted(() => { if (audio && !audio.paused) audio.pause(); });
  return audio;
}

export function playEpisode(episode: NowEpisode) {
  const player = element();
  stopTrack();
  void youtubeMusicPlayer({ action: "pause" }).catch(() => undefined);
  void api.log("info", "[core:music] stop: a podcast episode started (a song playing pauses)"); // Core 4.0.0 (tour 13): who asked
  const memory = useMusicMemory.getState();
  const saved = memory.progress[episode.id];
  // 4.0.0 (code check N0489): progress saved after the played mark (a replay stopped halfway) resumes; the mark goes.
  const playedAt = memory.played[episode.id];
  const newer = !!saved && !!playedAt && Number(saved.at ?? 0) > playedAt;
  if (newer) markPlayed(episode.id, false);
  const resume = saved && (!playedAt || newer) && (!saved.duration || saved.position < saved.duration - 20) ? saved.position : 0;
  if (usePodcastPlayer.getState().episode?.id !== episode.id || player.getAttribute("src") !== episode.audio || player.error) {
    player.src = episode.audio;
    player.currentTime = resume;
    if (resume) player.addEventListener("loadedmetadata", () => { player.currentTime = resume; }, { once: true });
  }
  player.playbackRate = memory.speed;
  player.defaultPlaybackRate = memory.speed;
  usePodcastPlayer.setState({ episode, position: resume, duration: saved?.duration ?? 0 });
  void player.play().catch(() => usePodcastPlayer.setState({ playing: false }));
}

export function togglePodcast() {
  if (!audio?.getAttribute("src")) return;
  if (audio.paused) {
    // N0475: after a load error, the same address again, from where it was.
    if (audio.error) {
      const at = usePodcastPlayer.getState().position;
      audio.src = audio.getAttribute("src") ?? "";
      if (at > 0) audio.addEventListener("loadedmetadata", () => { if (audio) audio.currentTime = at; }, { once: true });
    }
    stopTrack();
    void youtubeMusicPlayer({ action: "pause" }).catch(() => undefined);
    void audio.play().catch(() => undefined);
  } else audio.pause();
}

export function jumpPodcast(seconds: number) {
  if (!audio?.getAttribute("src")) return;
  const end = Number.isFinite(audio.duration) ? audio.duration : Infinity;
  audio.currentTime = Math.max(0, Math.min(end - 1, audio.currentTime + seconds));
}

/** "23 min left", "1 h 4 min left". */
export function timeLeft(position: number, duration: number) {
  const left = Math.max(0, Math.round((duration - position) / 60));
  if (!duration) return "";
  return left >= 60 ? `${Math.floor(left / 60)} h ${left % 60} min left` : `${Math.max(1, left)} min left`;
}

/** "58 min", "1 h 12 min". */
export function length(seconds?: number | null) {
  if (!seconds) return "";
  const minutes = Math.round(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}
