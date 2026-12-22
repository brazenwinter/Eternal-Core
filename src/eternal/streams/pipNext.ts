// Core 2.1.0 (owner, 21 Dec: "auto play should work with pip content"): the next episode while the show plays in
// picture in picture. A leaf with no imports, so the next-episode logic (useNextEpisode.ts) and the picture-in-picture
// player (media/pipPlayer.ts) meet here without importing each other.
//
// useNextEpisode.ts publishes what comes next while a series plays in Streaming. When the episode in picture in
// picture nears its end, pipPlayer.ts shows a small Next card inside the video, counts down, then asks this same logic
// to play the next episode (same add-on and release first, then the next best source). Streaming's own player starts
// it, muted, behind the game; the moment it shows a picture, picture in picture takes it over and the player pauses.
//
// 2.2.0 (the 2.1.0 tour: the window closed when an episode ended): Streaming's player closes once you leave its tab,
// and the link above went with it. So picture in picture now takes its own copy of the series when it opens (`series`):
// the add-ons, the show and its episode list, the source the last episode played from and how Streaming ranks sources.
// It finds and plays each next episode itself (media/pipSeries.ts), with no need for Streaming's player.
import type { Manifest, Meta, Stream, Video } from "../../stremio";

/** 2.2.0: picture in picture's own copy of a series, taken when it opens. */
export type PipSeries = {
  addons: { url: string; manifest: Manifest }[];
  meta: Meta;
  /** The episode that went into picture in picture, and the one after it. */
  playing?: Video;
  next?: Video;
  /** The source the episode in picture in picture plays from (the next one starts from the same add-on and release). */
  lastPick?: Stream;
  /** Can play inside Core (Streaming's own test). */
  playable: (stream: Stream) => boolean;
  /** Preferred source first (Settings › Stremio). */
  rank: (provider: string | undefined) => number;
  locale: string;
  /** Where an episode got to, for Continue watching (Streaming keeps the list). */
  record?: (video: Video, position: number, duration: number) => void;
};

export type PipUpNext = {
  /** The show's name, the next episode's own title and "S2 · E5". */
  show: string;
  title: string;
  code: string;
  /** Settings › Stremio › Play next episode automatically. */
  auto: boolean;
  /** The next episode's sources are looked up ahead. */
  prepare: () => void;
  /** Starts the next episode in Streaming's player (the source chain of useNextEpisode.ts). */
  play: () => void;
  /** 2.2.0: picture in picture's own copy of the series (see above). */
  series?: () => PipSeries | undefined;
};

type Waiter = { started: (url: string) => void; failed: () => void };

let current: PipUpNext | undefined;
let waiter: Waiter | null = null;

/** useNextEpisode.ts: what plays next, or nothing. */
export function publishPipUpNext(next: PipUpNext | undefined) { current = next; }
export const pipUpNext = () => current;

/** pipPlayer.ts: wait for the next episode to start (or for the chain to give up); null stops waiting. */
export function waitForNextInPip(next: Waiter | null) { waiter = next; }
export const pipWaitsForNext = () => !!waiter;

/** useNextEpisode.ts: the next episode shows its first picture from `url`. */
export function nextEpisodeStarted(url: string) {
  const w = waiter;
  if (!w) return;
  waiter = null;
  w.started(url);
}

/** useNextEpisode.ts: none of the next episode's sources started. */
export function nextEpisodeGaveUp() {
  const w = waiter;
  if (!w) return;
  waiter = null;
  w.failed();
}
