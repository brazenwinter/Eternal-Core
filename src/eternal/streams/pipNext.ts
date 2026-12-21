// Core 2.1.0 (owner, 21 Dec: "auto play should work with pip content"): the next episode while the show plays in
// picture in picture. A leaf with no imports, so the next-episode logic (useNextEpisode.ts) and the picture-in-picture
// player (media/pipPlayer.ts) meet here without importing each other.
//
// useNextEpisode.ts publishes what comes next while a series plays in Streaming. When the episode in picture in
// picture nears its end, pipPlayer.ts shows a small Next card inside the video, counts down, then asks this same logic
// to play the next episode (same add-on and release first, then the next best source). Streaming's own player starts
// it, muted, behind the game; the moment it shows a picture, picture in picture takes it over and the player pauses.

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
