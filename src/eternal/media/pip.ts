// Picture in picture, as the Control Center's Music card sees it (1.4.0, T13Pip). The picture-in-picture
// window itself belongs to the Media work (build/1.4-media); the two talk through two window events, so
// neither imports the other:
//
//   "core:pip-state"   detail: PipState     sent by the PIP player whenever it changes (and when asked)
//   "core:pip-command" detail: { cmd }      sent by Core to the PIP player:
//        "report"      send "core:pip-state" now (the Music card asks when it mounts)
//        "play-pause"  A
//        "back-10"     d-pad left, 10 seconds back
//        "forward-10"  d-pad right, 10 seconds on
//        "corner"      X, the next of the four corners
//        "size"        Y, small → medium → large
//        "close"       hold B
//        "volume"      { cmd, level }: the Sound mixer's Player row (2.0.0), 0 to 100
//
// 2.0.0 (T15Pip): the state carries the picture's shape and the video's own volume, and the Player card holds an
// empty slot with the attribute data-core-pip-dock where the video sits while the Control Center is open (the
// window glides onto it, pipPlayer.ts; size it with --core-pip-aspect).
//
// 2.1.0 (T20Pip): the slot works inside the Control Center's own window over a game too (pipPlayer.ts looks for
// [data-core-pip-dock] there as well; keep the attribute on the element that takes the video's box). The state also
// carries a clean title ("The Simpsons · S1 E1", never the file name), a detail line ("Stremio · 1080p"), the corner
// and size as values (for the card's "Top right" / "Medium"), and whether the big view is up. Two more commands:
//        "big"   grow to about 85% of the screen with its controls, or shrink back (View + Menu does the same)
//        "full"  back to full screen in Core at the same second
//        "next"  the series' next episode (when hasNext); 2.5.0: a 5-second countdown first, "next" again plays it now,
//                "next-cancel" stops the countdown, "next-to" (with `id`) counts down to that Up next episode
//
// 2.2.0: the state carries `subtitles` and `audio` (what is set now), and two more commands move them on:
//        "subtitles"  the next subtitle track (Off, then each one in turn)
//        "audio"      the next audio track
import { useEffect, useState } from "react";

export type PipState = {
  active: boolean;
  title?: string;
  /** Seconds. */
  position?: number;
  duration?: number;
  playing?: boolean;
  /** 2.0.0: the picture's width over height, once known. */
  aspect?: number;
  /** 2.0.0: the video's own volume, 0 to 100. */
  volume?: number;
  /** 2.1.0: where it sits and how big, as values the card shows ("Top right", "Medium": pipCornerName, pipSizeName). */
  corner?: PipCorner;
  size?: PipSize;
  /** 2.1.0: a second line, such as "Stremio · 1080p". */
  detail?: string;
  /** 2.1.0: the big view is up. */
  big?: boolean;
  /** 3.4.0: the monitor is on (the options offer "Second screen"), and whether the video is on it now ("Move to the TV"). */
  monitor?: boolean;
  onMonitor?: boolean;
  /** 3.0.0 (Q1, "put in player widget"): Core was opened over this video while it played full screen; A on the Player card
   *  makes it full screen again and closing Core grows it back. "corner": Orbit or Activities opened over it instead. */
  overVideo?: "card" | "corner";
  /** 2.1.0: the same line as `detail`, under the name build/2.1-cc's Player card reads. */
  source?: string;
  /** 2.1.0: a series in Streaming has a next episode (the "next" command plays it now), and what it is. */
  hasNext?: boolean;
  /** 2.5.0: `id`, the episode's own (A on its row jumps to it); `nextIn`, seconds left on a countdown Next started. */
  upNext?: { id?: string; title: string; detail?: string; art?: string }[];
  nextIn?: number;
  /** 2.2.0: the subtitle showing ("English"; null: off; undefined: the video has none to switch) and the audio track. The
   *  "subtitles" and "audio" commands move each to the next one. */
  subtitles?: string | null;
  audio?: string;
  /** 3.3.0 (M3): the episode Core opened in picture in picture itself (Music › Podcasts); while it is set, the bar and the
   *  top indicator follow picture in picture (music/pipFollow.ts). Never set for Stremio's videos. */
  episode?: { id: string; title: string; show?: string | null; art?: string | null };
  /** Core 4.0.0 (tour 19, drawing 72): over a game, its name (null: a game Core doesn't name, such as an adult one), the
   *  "Which is louder" line (0 the film, 100 the game, 50 both as they are), and whether its place is the game's own
   *  ("Kept for …") or the one used last. Undefined on Home. */
  game?: string | null;
  balance?: number;
  placeKept?: boolean;
};
export type PipCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type PipSize = "small" | "medium" | "large";
export type PipCommand = "report" | "play-pause" | "back-10" | "forward-10" | "corner" | "size" | "close" | "big" | "full" | "next"
  | "subtitles" | "audio"
  /** 3.4.0: onto the monitor, or back to the TV. */ | "monitor" | "tv";

const CORNER_NAMES: Record<PipCorner, string> = { "top-left": "Top left", "top-right": "Top right", "bottom-left": "Bottom left", "bottom-right": "Bottom right" };
const SIZE_NAMES: Record<PipSize, string> = { small: "Small", medium: "Medium", large: "Large" };
/** 2.1.0: "Top right" (English; pass it through t() where it's shown). */
export const pipCornerName = (corner: PipCorner | undefined) => CORNER_NAMES[corner ?? "bottom-right"];
export const pipSizeName = (size: PipSize | undefined) => SIZE_NAMES[size ?? "medium"];

export const PIP_STATE_EVENT = "core:pip-state";
export const PIP_COMMAND_EVENT = "core:pip-command";

export function sendPipCommand(cmd: PipCommand) {
  window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd } }));
}

/** 2.0.0: the Sound mixer's Player row. */
export function sendPipVolume(level: number) {
  window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd: "volume", level } }));
}

/** Core 4.0.0 (tour 19): the card's "Which is louder", 0 the film to 100 the game (kept for the game running). */
export function sendPipBalance(level: number) {
  window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd: "balance", level } }));
}

let last: PipState = { active: false };
if (typeof window !== "undefined") {
  window.addEventListener(PIP_STATE_EVENT, (event) => {
    const detail = (event as CustomEvent<PipState>).detail;
    if (detail && typeof detail.active === "boolean") last = detail;
  });
}

/** Core 3.5.0: whether picture in picture plays now, read outside React (the trailer's sound, trailerSoundFollow.ts). */
export const pipActiveNow = () => last.active;

export function usePipState(): PipState {
  const [state, setState] = useState<PipState>(last);
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<PipState>).detail;
      if (detail && typeof detail.active === "boolean") setState(detail);
    };
    window.addEventListener(PIP_STATE_EVENT, changed);
    sendPipCommand("report");
    return () => window.removeEventListener(PIP_STATE_EVENT, changed);
  }, []);
  return state;
}
