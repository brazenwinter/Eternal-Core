// Core 3.2.0 (3.1.0 tour P1, board Tour31Player): the music player's chip in the top bar, beside the clock. Its rules came
// from 2.5.0's now-playing strip (board T24MusicBar) and 3.1.0's slim line (Tour30Strip), which sat over the page's foot;
// the chip sits in the top bar, so no page reserves anything for it. Pure, no imports with values, so node tests load it
// as it is (chip.test.mjs).

/** A pause longer than this hides the chip. */
export const PAUSED_KEEP_MS = 10 * 60_000;
/** The chip is lit this long after a song change or a press, then dims. */
export const LIT_MS = 4000;

/** What covers the chip: each one hides it. */
export type ChipCover = {
  /** A game's window is in front of Core. */
  game: boolean;
  /** A full-screen video: Core's own player (Stremio, Cinema), mpv, or YouTube in front. */
  video: boolean;
  /** Picture in picture's big view. */
  pipBig: boolean;
  /** Warp (a game launching), boot, sleep or the screensaver. */
  motion: boolean;
  /** The Control Center (its Player widget shows the music). */
  controlCenter: boolean;
  /** The visualiser stage (the full-screen player). */
  sheet: boolean;
  /** Activities' drop is open: its box hangs from the clock and would cover the chip. */
  drop: boolean;
  /** 3.2.0 (G1): the game page faded into its trailer; only the trailer shows. */
  trailer: boolean;
  /** A page that shows a player of its own asked for the chip to stay away (chipAway.ts: the Music page's bar). */
  away: boolean;
  /** Core's window is hidden. */
  hidden: boolean;
};

/** Tabs with their own player bar: the chip stays away (the Music page's card is the player there). */
export const MUSIC_VIEWS = new Set(["music", "youtubeMusic", "spotify"]);

/** Whether the chip shows: something loaded that plays, or paused under 10 minutes ago, outside the Music tab, with
 *  nothing covering it. `pausedAt`: when it was paused (null while it plays). */
export function chipShown(input: { loaded: boolean; playing: boolean; pausedAt: number | null; now: number; view: string; cover: ChipCover }): boolean {
  if (!input.loaded || MUSIC_VIEWS.has(input.view)) return false;
  if (!input.playing && (input.pausedAt === null || input.now - input.pausedAt >= PAUSED_KEEP_MS)) return false;
  return !Object.values(input.cover).some(Boolean);
}

/** Whether the chip is lit (else dimmed): within 4 s of a song change or a press. */
export function chipLit(now: number, changedAt: number, pressedAt: number): boolean {
  return now - Math.max(changedAt, pressedAt) < LIT_MS;
}

/** 3.2.0 (P1): how long the title shows beside a folded chip after a song change. */
export const TELL_MS = 4000;

/** 3.2.0 (P1, "on crowded bars it folds to its cover"): whether the chip shows only its cover. `need` and `have` are the
 *  page's tab row's own width and the room it has now; `full` and `folded` the chip's two widths. Full, it folds once the
 *  row overflows; folded, it opens again only when the row would still fit with the chip full (8 px to spare), so it
 *  never flips back and forth. No tab row on the page (most pages): never folded. */
export function chipFolds(input: { need: number; have: number; full: number; folded: number; isFolded: boolean }): boolean {
  if (input.need <= 0 || input.have <= 0) return false;
  if (!input.isFolded) return input.need > input.have + 1;
  return input.need > input.have - Math.max(0, input.full - input.folded) - 8;
}

/** 3.1.0 (A2), kept for the chip: the words after the title: Core's own notice, a song on its way, "Paused", else the
 *  artist (a podcast with none says Podcast). Up next is the Music page's and the Player widget's, not the chip's. */
export function chipSubject(input: { notice?: string | null; loading: boolean; paused: boolean; artist?: string | null; episode: boolean },
  words: { ready: string; paused: string; podcast: string }): string | null {
  if (input.notice) return input.notice;
  if (input.loading) return words.ready;
  if (input.paused) return words.paused;
  if (input.artist) return input.artist;
  return input.episode ? words.podcast : null;
}
