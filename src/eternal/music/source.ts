// Which source the Music tab shows (Core 1.3.0): music on this PC or YouTube Music. YouTube Music is always a
// source, signed in or not (signed out, it shows a sign-in prompt); Spotify stays hidden (SPOTIFY_HIDDEN).
import { create } from "zustand";
import { useStore } from "../../store";
import type { PodcastShow } from "./state";
import { useEffect } from "react";
import { useMusic } from "../../music";
import { onUserMusicStarted } from "../../userMusicPlayback";
import { youtubeMusicPlayer } from "../../youtubeMusic";
import { jumpPodcast, setPodcastVolume, togglePodcast, usePodcastPlayer } from "./podcastPlayer";

export type CoreMusicSource = "local" | "youtubeMusic";
const KEY = "core.musicSource";

function stored(): CoreMusicSource {
  try { return localStorage.getItem(KEY) === "youtubeMusic" ? "youtubeMusic" : "local"; } catch { return "local"; }
}

/** `signIn`: bumped to ask the Music tab to open YouTube Music's sign-in at once (from the Music widget).
 *  `show`: a podcast page to open (from Speed dial). */
export const useCoreMusic = create<{ source: CoreMusicSource; signIn: number; show?: { at: number; show: PodcastShow } }>(() => ({ source: stored(), signIn: 0 }));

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
