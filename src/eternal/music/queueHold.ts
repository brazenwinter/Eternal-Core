// Theme music stays quiet between songs (Core 1.4.0, review "Music": background music between songs).
// Between two songs of a queue the player says "not playing" for a moment (YouTube Music looks the next song up),
// and a game's theme or the interface soundtrack used to jump into that gap. While a queue is going, the user's
// music now counts as playing through the gap; it lets go only once the music has been stopped or paused for more
// than a few seconds, or when the queue has nothing left. One hook in userMusicPlayback.ts (UPSTREAM.md).
import { create } from "zustand";
import { useMusic } from "../../music";
import { userMusicPlaying, type UserMusicState } from "../../userMusicCore";
import { youtubeMusicQueue } from "../../youtubeMusic";

const HOLD_MS = 6000;
type Source = "local" | "youtubeMusic";

function localQueueGoing() {
  const { queue, index, repeat } = useMusic.getState();
  return index >= 0 && (index < queue.length - 1 || repeat !== "off");
}

// A podcast playing in the Music tab counts as the user's music too (podcastPlayer.ts), so themes stay quiet.
let podcast = false;
let reapply: (() => void) | undefined;
export function setPodcastAudible(on: boolean) {
  if (podcast === on) return;
  podcast = on;
  reapply?.();
}

// 2.0.0 (media, T15Pip): a video in picture in picture counts too, so a game's theme stays paused while it plays.
// 2.2.0 (the 2.1.0 tour: "background music plays with the video"): Core's interface soundtrack listens too
// (useVideoInPip, one hook in components/InterfaceMusic.tsx).
let video = false;
const useVideoHold = create<{ on: boolean }>(() => ({ on: false }));
export function setVideoAudible(on: boolean) {
  if (video === on) return;
  video = on;
  useVideoHold.setState({ on });
  reapply?.();
}
/** 2.2.0: a video is in picture in picture (the interface soundtrack stays quiet meanwhile). */
export const useVideoInPip = () => useVideoHold((state) => state.on);

/** Wraps the tracker's listener: `apply` gets each state, with the last source kept on through a queue's gaps. */
export function holdThroughQueueGaps(applyState: (state: UserMusicState) => void, current: () => UserMusicState) {
  let last: UserMusicState = current();
  const apply = (state: UserMusicState) => { last = state; applyState(podcast || video ? { ...state, local: true } : state); };
  reapply = () => apply(last);
  let held: Source | null = null;
  let timer: number | undefined;
  let check = 0;
  const release = () => {
    window.clearTimeout(timer);
    timer = undefined;
    held = null;
    check++;
    apply(current());
  };
  return (next: UserMusicState, previous: UserMusicState) => {
    if (userMusicPlaying(next)) {
      if (held) { window.clearTimeout(timer); timer = undefined; held = null; check++; }
      apply(next);
      return;
    }
    if (held) { apply({ ...next, [held]: true }); return; }
    const was: Source | null = previous.youtubeMusic ? "youtubeMusic" : previous.local ? "local" : null;
    if (!was || (was === "local" && !localQueueGoing())) { apply(next); return; }
    held = was;
    apply({ ...next, [was]: true, known: true });
    timer = window.setTimeout(release, HOLD_MS);
    if (was === "youtubeMusic") {
      // Nothing after this song: let go at once.
      const asked = ++check;
      void youtubeMusicQueue().then((queue) => {
        if (asked === check && held === "youtubeMusic" && !queue?.next.length) release();
      }, () => { if (asked === check && held === "youtubeMusic") release(); });
    }
  };
}
