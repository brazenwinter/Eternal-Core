// What left and right do on the Player widget's compact card (Core 3.3.0, his 3.2.0 tour "Next not working in the
// Player widget", decided 25 Dec: "left/right skip songs; long items keep 10 s back/forward").
// Songs skip (Previous / Next). Long things seek 10 s: a video in picture in picture, a podcast episode (a feed's or
// YouTube Music's), and anything over 20 minutes (a mix, a live set, an episode Core didn't open as one). Pure.

/** Over this many seconds, an item counts as long and keeps 10 s back and on. */
export const LONG_SECONDS = 20 * 60;

export type DpadItem = {
  /** A video (picture in picture) plays on the card. */
  video?: boolean;
  /** A podcast episode: a feed's (Core's podcast player) or YouTube Music's. */
  episode?: boolean;
  /** Seconds; 0 or unknown counts as short. */
  duration?: number | null;
};

/** "skip": left and right are Previous and Next. "seek": 10 seconds back and on. */
export function dpadMode(item: DpadItem): "skip" | "seek" {
  if (item.video || item.episode) return "seek";
  return (item.duration ?? 0) > LONG_SECONDS ? "seek" : "skip";
}

/** The hint and the two side buttons for a mode. */
export function dpadLabels(mode: "skip" | "seek"): { hint: string; back: string; on: string } {
  return mode === "seek" ? { hint: "10 s", back: "10 seconds back", on: "10 seconds on" } : { hint: "Previous / Next", back: "Previous", on: "Next" };
}
