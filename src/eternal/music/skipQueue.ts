// Core 3.5.0 (his 3.4.0 tour 19, "skipping songs is buggy"; his video: each skip showed "Getting it ready…", a song sat at
// 0:00, one song loaded twice, a new title sat over the old cover). Cause: a press while the last one was on its way was
// dropped for up to 6 s (skipMerge.ts), Previous could block Next, and the page's answers put the old song back on screen.
//
// Now Core keeps the list itself: the songs before the one playing, the one playing and Up next, each with its title,
// cover and whether it is an upload. Every press moves the song shown at once, and only where he stops is played, once,
// after a short pause (SKIP_SETTLE_MS). Until that song really plays, what the player says doesn't move the screen back.
// Pure, no imports (skipQueue.test.mjs).

/** One song of Core's list (the shape of youtube_music_order.rs `Entry`, as playerEngine.ts's YtmEntry). */
export type SkipEntry = { id: string; uri: string; title: string; artist?: string | null; art?: string | null; upload?: boolean; seconds?: number;
  album?: string | null; albumId?: string | null; artistId?: string | null; radio?: boolean; canRemove?: boolean };

/** Core's list: `list[shown]` is the song on screen, `list[playing]` the one the player is playing or was last asked
 *  for. Songs before `shown` are the ones Previous goes back to. */
export type SkipList = { list: SkipEntry[]; shown: number; playing: number };

/** How long after the last press the song shown is played. Quick presses in a row play only the last one. */
export const SKIP_SETTLE_MS = 350;
/** How long the screen keeps the song asked for while the player hasn't got it yet; after that, the player's word wins. */
export const SKIP_KEEP_SHOWN_MS = 12_000;
/** The songs kept before the one playing. */
export const SKIP_HISTORY = 100;

/** The song id in an entry (from its /watch?v= address, else its own id before any "#"). */
export function videoOfEntry(entry: SkipEntry | null | undefined): string | null {
  if (!entry) return null;
  const match = /[?&]v=([0-9A-Za-z_-]{11})/.exec(entry.uri ?? "");
  const id = match?.[1] ?? entry.id.split("#")[0];
  return /^[0-9A-Za-z_-]{11}$/.test(id) ? id : null;
}

/** Core's list from what the player says now (the song playing and Up next) and the songs before it. */
export function listFrom(history: readonly SkipEntry[], current: SkipEntry, next: readonly SkipEntry[]): SkipList {
  const before = history.slice(-SKIP_HISTORY);
  return { list: [...before, current, ...next], shown: before.length, playing: before.length };
}

/** One press. Next moves one song on, Previous one back; at either end nothing moves (null: the player's own Next or
 *  Previous takes it, for the radio after the last song or Core's list before the first). */
export function pressSkip(state: SkipList, direction: 1 | -1): SkipList | null {
  const to = state.shown + direction;
  if (to < 0 || to >= state.list.length) return null;
  return { ...state, shown: to };
}

/** What to ask the player for once the presses stop: nothing (he came back to the song playing), its own Next (the very
 *  next song, with nothing on its way), the song by its place in Up next ("jump", forward), or the list again from that
 *  song ("open", going back, so the songs before it stay Previous's). */
export type SkipSend = { kind: "none" } | { kind: "next" } | { kind: "jump"; entry: SkipEntry } | { kind: "open"; index: number };
export function settleSkip(state: SkipList, onItsWay: boolean): SkipSend {
  if (state.shown === state.playing) return { kind: "none" };
  const entry = state.list[state.shown];
  if (!entry) return { kind: "none" };
  if (state.shown === state.playing + 1 && !onItsWay) return { kind: "next" };
  if (state.shown > state.playing) return { kind: "jump", entry };
  return { kind: "open", index: state.shown };
}

/** After the send: the song shown is the one asked for. */
export const sentSkip = (state: SkipList): SkipList => ({ ...state, playing: state.shown });

/** Whether what the player says now leaves the screen alone: a song was asked for under SKIP_KEEP_SHOWN_MS ago and the player
 *  isn't playing it yet (another song, or that one still loading). */
export function holdsScreen(asked: { video: string | null; at: number } | null, now: number, player: { video: string | null; loading: boolean }): boolean {
  if (!asked?.video || now - asked.at >= SKIP_KEEP_SHOWN_MS) return false;
  return player.video !== asked.video || player.loading;
}

/** The songs before the one playing after the player moved on by itself (a song ended, or another screen moved it): the
 *  song that was playing joins them, unless the new song is the one just before it (the player went back). */
export function historyAfter(history: readonly SkipEntry[], was: SkipEntry | null, nowVideo: string | null): SkipEntry[] {
  if (!was || !nowVideo || videoOfEntry(was) === nowVideo) return [...history];
  const last = history[history.length - 1];
  if (last && videoOfEntry(last) === nowVideo) return history.slice(0, -1);
  return [...history, was].slice(-SKIP_HISTORY);
}

/** The monitor keeps the song this long after it stops playing (the moment between two songs, a skip loading). */
export const MONITOR_SONG_GRACE_MS = 5000;

/** Pure (his video: "the monitor drops back to the clock between songs"): whether the second screen's dock keeps showing
 *  the song: while it plays or loads, and for a few seconds after it last played. */
export function songStaysOnMonitor(state: "playing" | "paused" | "loading" | undefined, lastPlayingAt: number, now: number): boolean {
  if (state === "playing" || state === "loading") return true;
  return !!state && now - lastPlayingAt < MONITOR_SONG_GRACE_MS;
}
