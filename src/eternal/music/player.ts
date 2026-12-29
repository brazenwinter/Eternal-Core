// Core 2.4.0: the one player and the one queue (review 2.3.0, "One player and one queue for the tab, the bar, the
// Player widget and Warp"). Every screen reads `usePlayer()` and calls the actions below; nothing else drives
// sound. State comes from the player's own events (Rust's `core:music`, the files player and the podcast player),
// never from a poll, so a press shows at once.
//
// Stable contract for the Music screens (build/2.4-musicui): the names and shapes here don't change.
import { useStore } from "../../store";
import { isPlayable, type MusicItem } from "./item";
import { openMusicPlayer } from "./nav";
import { playerActions, playerHasSomething, usePlayerState } from "./playerEngine";

export type { MusicItem } from "./item";
export type PlayerPlayState = "playing" | "paused" | "loading";
export type PlayerRepeatMode = "off" | "all" | "one";

/** What plays now (or is paused, or is on its way after a press). */
export type NowItem = MusicItem & {
  /** Seconds into the song (moves on its own between events while playing). */
  position: number;
  /** Seconds; 0 while unknown. */
  duration: number;
  state: PlayerPlayState;
  isUpload: boolean;
  /** A short line for a few seconds (a skipped song, "playing on another device"). */
  notice?: string | null;
  /** 2.4.0: YouTube Music paused here because the account plays on another device; Play (shown as Resume here) takes
   *  it back. */
  elsewhere?: boolean;
};

export type PlayerView = {
  current: NowItem | null;
  /** Up next, in the order it will play (with shuffle on, the order Core will really play). */
  queue: MusicItem[];
  shuffle: boolean;
  repeat: PlayerRepeatMode;
  /** 0 to 100. */
  volume: number;
  /** A podcast episode from a feed: Previous and Next are 10 s back and 30 s on; no shuffle or repeat. */
  episode: boolean;
  canShuffle: boolean;
  canRepeat: boolean;
};

export type PlayerActions = {
  /** Plays `items` from `index` (the rest of the list follows as Up next). 3.4.0: false when it didn't start (failed, or a
   *  newer press took over). */
  playQueue(items: MusicItem[], index?: number): Promise<boolean | void>;
  play(): void;
  pause(): void;
  toggle(): void;
  next(): void;
  previous(): void;
  /** Seconds. */
  seek(seconds: number): void;
  /** 0 to 100. */
  setVolume(volume: number): void;
  /** Puts `item` right after the song playing. */
  playNext(item: MusicItem): void;
  /** Puts `item` at the end of Up next. */
  addToQueue(item: MusicItem): void;
  /** `index` in `queue` (Up next). */
  removeFromQueue(index: number): void;
  moveInQueue(from: number, to: number): void;
  /** Plays Up next's `index` now. */
  jumpTo(index: number): void;
  /** Shuffle on or off; without a value: switches. */
  setShuffle(on?: boolean): void;
  /** Without a value: off, all, one, off. */
  setRepeat(mode?: PlayerRepeatMode): void;
};

/** 3.3.0 (Aster 1.2's "Open Now playing when a track starts", off by default): a press in the Music tab opens the full
 *  player. The Control Center, Warp and Speed dial play through `playerActions` and stay where they are. */
const screenActions: PlayerActions = {
  ...playerActions,
  async playQueue(items, index = 0) {
    const { settings, view } = useStore.getState();
    const open = settings?.aster?.musicAutoStage === true && view === "music";
    const chosen = items[index];
    const now = open && !!chosen && isPlayable(chosen); // an album or playlist reads its songs first
    const started = playerActions.playQueue(items, index);
    if (now) openMusicPlayer();
    return await started;
    if (open && !now && playerHasSomething()) openMusicPlayer();
  },
};

/** The player. `active`: false while the caller is off screen (nothing changes; kept for callers that pass it). */
export function usePlayer(active = true): PlayerView & PlayerActions {
  const view = usePlayerState(active);
  return { ...view, ...screenActions };
}

/** The same actions without a hook (widgets, shortcuts, Warp). */
export const player: PlayerActions = screenActions;

/** Core 2.5.0: play or pause whatever plays (YouTube Music, a file or a podcast), for the play/pause shortcut on every
 *  screen (View + RB by default; the controls bind it). False when nothing is loaded, so the shortcut can say so. */
export function musicPlayPause(): boolean {
  if (!playerHasSomething()) return false;
  playerActions.toggle();
  return true;
}
