// Core 3.2.0 (3.1.0 tour P1, board Tour31Player): the music player's chip in the top bar, beside the clock. Its rules came
// from 2.5.0's now-playing strip (board T24MusicBar) and 3.1.0's slim line (Tour30Strip), which sat over the page's foot;
// the chip sits in the top bar, so no page reserves anything for it. Pure, no imports with values, so node tests load it
// as it is (chip.test.mjs).

/** A pause longer than this hides the chip. */
export const PAUSED_KEEP_MS = 10 * 60_000;
/** The chip is lit this long after a song change or a press. 3.3.0 (P2): it no longer dims after (it reads as one line with
 *  the clock, always at full strength); "lit" only shortens its entrance. */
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

/** Core 3.3.0 (his 3.2.0 tour P2, board Tour32TopMusic, signed off 25 Dec: "Lock in both"): one steady size on every page,
 *  36 px from the clock (the .status row's own gap is 1.4rem, so the rest is its margin). It never folds: a long tab row
 *  slides under its soft edge, as Orbit's does.
 *  Core 3.4.0 (his 3.3.0 tour 9: "Music playing bar in top isn't needed to be that big anymore especially with the second
 *  screen added"; board M34Bar, signed off 27 Dec): half as wide, 190 px at 1080p (11.875rem): a 36 px cover, 12 px, then
 *  142 px for the song's name over a 3 px line. The artist moves to the Player card and the monitor. */
export const CHIP_WIDTH_REM = 11.875;
/** 3.4.0 (M34Bar "Monitor on"): while the monitor under the TV shows the song, only the cover and its line: 36 px. */
export const CHIP_COVER_ONLY_REM = 2.25;

/** 3.4.0 (M34Bar): whether only the cover shows. The dock is up and its page shows the song (Home's Now playing, the Music
 *  page, and the game page's music card beside a game); Stremio's page and the idle clock don't. */
export function chipCoverOnly(dock: { shown: boolean; page: string | null | undefined }): boolean {
  return dock.shown && (dock.page === "music" || dock.page === "home" || dock.page === "game");
}
export const CHIP_GAP_REM = 2.25;

/** 3.3.0 (P2): a long title scrolls through once when the song starts, then rests at its start and fades at the edge.
 *  `overflow`: how far the words run past their room (px). The scroll waits a moment, moves at an even speed, waits at
 *  the end, then glides back. None when the words fit. */
export function chipScroll(overflow: number): { distance: number; ms: number } | null {
  if (!(overflow > 4)) return null;
  const distance = Math.round(overflow + 24);
  const travel = Math.round((distance / CHIP_SCROLL_PX_PER_S) * 1000);
  return { distance, ms: CHIP_SCROLL_REST_MS * 2 + travel * 2 };
}
/** The scroll's speed and the pauses at each end. */
export const CHIP_SCROLL_PX_PER_S = 60;
export const CHIP_SCROLL_REST_MS = 1200;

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
