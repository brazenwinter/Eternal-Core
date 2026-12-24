// Core 2.5.0 (2.4.0 tour, "Bottom bar during playback is nice, how can we get that functionality on all screens during
// playback?" and "What are we doing with the void that the footer left?"; board T24MusicBar): the now-playing strip's
// rules. Pure, no imports with values, so node tests load it as it is (strip.test.mjs).

/** A pause longer than this hides the strip. */
export const PAUSED_KEEP_MS = 10 * 60_000;
/** The strip is lit this long after a song change or a press, then dims. */
export const LIT_MS = 4000;

/** What covers the strip: each one hides it. */
export type StripCover = {
  /** A game's window is in front of Core. */
  game: boolean;
  /** A full-screen video: Core's own player (Stremio, Cinema), mpv, or YouTube in front. */
  video: boolean;
  /** Picture in picture's big view. */
  pipBig: boolean;
  /** The on-screen keyboard. */
  keyboard: boolean;
  /** Warp (a game launching), boot, sleep or the screensaver. */
  motion: boolean;
  /** The Control Center (its Player widget shows the music). */
  controlCenter: boolean;
  /** An options sheet, the visualiser stage, or a full page with its own hints. */
  sheet: boolean;
  /** Core's window is hidden. */
  hidden: boolean;
};

/** Tabs with their own player bar: the strip stays away. */
export const MUSIC_VIEWS = new Set(["music", "youtubeMusic", "spotify"]);

/** Whether the strip shows: something loaded that plays, or paused under 10 minutes ago, outside the Music tab, with
 *  nothing covering it. `pausedAt`: when it was paused (null while it plays). */
export function stripShown(input: { loaded: boolean; playing: boolean; pausedAt: number | null; now: number; view: string; cover: StripCover }): boolean {
  if (!input.loaded || MUSIC_VIEWS.has(input.view)) return false;
  if (!input.playing && (input.pausedAt === null || input.now - input.pausedAt >= PAUSED_KEEP_MS)) return false;
  return !Object.values(input.cover).some(Boolean);
}

/** Whether the strip is lit (else dimmed): within 4 s of a song change or a press. */
export function stripLit(now: number, changedAt: number, pressedAt: number): boolean {
  return now - Math.max(changedAt, pressedAt) < LIT_MS;
}

/** 3.1.0 (A2, board Tour30Strip): the room the line takes from the page frame (its foot fades under the line). */
export const STRIP_ROOM = "1rem";
/** 3.1.0: how high the line reaches (24 px up + 66 px tall at 1080p, plus a hair): what sits at the bottom left rises to it. */
export const STRIP_TOP = "5.75rem";

/** 3.1.0 (A2): the words after the title on the one line: Core's own notice, a song on its way, "Paused", else the artist
 *  (a podcast with none says Podcast). Up next is the Music page's and the Player widget's, not the line's. */
export function stripSubject(input: { notice?: string | null; loading: boolean; paused: boolean; artist?: string | null; episode: boolean },
  words: { ready: string; paused: string; podcast: string }): string | null {
  if (input.notice) return input.notice;
  if (input.loading) return words.ready;
  if (input.paused) return words.paused;
  if (input.artist) return input.artist;
  return input.episode ? words.podcast : null;
}
