// Core 4.0.0 (his 3.5.0 tour 12, "skipping songs is buggy, like it refreshes the whole player"; tour 13, "randomly stops
// playing when in background"). The proven cause: two lists that disagree. Core showed one song as next while YouTube
// Music's own queue held another (or didn't hold the song playing at all), so Next started a new radio (20 times in his
// log) or a leftover list (11 times): another song than the one on screen, and the player swapped itself again 1.4 to
// 2.5 s later. Inside YouTube Music's own queue a skip took a quarter of a second and nothing went wrong.
//
// Now Core's list is the only one. Next, Previous, a song picked in Up next and a song that ended all play the song Core
// shows, by its id (the `ytm_goto` command; the page picks it in YouTube Music's queue where that queue follows the song
// playing, and asks for it by its id everywhere else). No radio starts while Core has a next song. Where YouTube Music's
// queue doesn't follow the song playing, its Up next isn't shown: Core keeps its own.
// Pure, no imports (oneList.test.mjs).

/** One song of Core's list (playerEngine.ts YtmEntry, skipQueue.ts SkipEntry). */
export type ListEntry = { id: string; uri: string; title: string; artist?: string | null; art?: string | null; upload?: boolean; seconds?: number;
  album?: string | null; albumId?: string | null; artistId?: string | null; radio?: boolean; canRemove?: boolean };
export type ListQueue = { current: ListEntry | null; next: ListEntry[]; follows?: boolean };

/** The song id in an entry (from its /watch?v= address, else its own id before any "#"). */
export function videoOf(entry: ListEntry | null | undefined): string | null {
  if (!entry) return null;
  const match = /[?&]v=([0-9A-Za-z_-]{11})/.exec(entry.uri ?? "");
  const id = match?.[1] ?? String(entry.id ?? "").split("#")[0];
  return /^[0-9A-Za-z_-]{11}$/.test(id) ? id : null;
}

/** Up next to show after the player spoke: YouTube Music's own queue when it follows the song playing (it is Core's
 *  list, since every start sets it from Core's); else Core's own list, moved on by one when the player went on to the
 *  song Core had next; else (the player went somewhere Core didn't know) what the player says. `undefined`: the event
 *  carried no queue (nothing changes). */
export function queueToShow(core: ListQueue | null | undefined, event: ListQueue | null | undefined, nowVideo: string | null): ListQueue | null | undefined {
  if (event === undefined) return undefined;
  if (!event || event.follows !== false) return event;
  if (core && nowVideo && videoOf(core.current) === nowVideo) return { current: core.current, next: core.next, follows: false };
  const ahead = core?.next.findIndex((entry) => videoOf(entry) === nowVideo) ?? -1;
  if (core && nowVideo && ahead >= 0) return { current: core.next[ahead], next: core.next.slice(ahead + 1), follows: false };
  return event;
}

/** What a "play this id" press sends (the `ytm_goto` command): the song, Core's list as the page's songs, and the song's
 *  place in it. Null when the place holds no song with an id. */
export type GotoWhat = "next" | "previous" | "up next" | "song ended";
export type GotoArgs = { target: string; index: number; what: GotoWhat;
  list: { id: string; kind: "track"; path: string; title: string; subtitle: string | null; art: string | null; upload: boolean; seconds?: number }[] };
export function gotoArgs(list: readonly ListEntry[], index: number, what: GotoWhat): GotoArgs | null {
  const target = videoOf(list[index]);
  if (!target) return null;
  const songs: GotoArgs["list"] = [];
  let at = -1;
  list.forEach((entry, place) => {
    const id = videoOf(entry);
    if (!id) return;
    if (place === index) at = songs.length;
    songs.push({ id, kind: "track", path: `/watch?v=${id}`, title: entry.title ?? "", subtitle: entry.artist ?? null, art: entry.art ?? null,
      upload: !!entry.upload, ...(entry.seconds ? { seconds: entry.seconds } : {}) });
  });
  return { target, index: Math.max(0, at), what, list: songs };
}

/** How long after a song ended (and nothing new plays) Core starts the next one itself. The page does it after 1.5 s;
 *  Core's own look comes later, for a page whose own timers were held back. */
export const ENDED_GRACE_MS = 4000;

/** Core 4.0.0 (tour 13): whether the song playing has ended and stopped there: not playing, not loading, at its end. */
export function songEnded(now: { playing?: boolean; loading?: boolean; elapsed?: number; duration?: number; repeat?: string } | null | undefined): boolean {
  if (!now || now.playing || now.loading || now.repeat === "one") return false;
  const duration = Number(now.duration) || 0;
  return duration > 0 && (Number(now.elapsed) || 0) >= duration - 1.5;
}

/** Whether Core starts the next song itself: the song ended (`endedAt`) at least ENDED_GRACE_MS ago and nothing new
 *  plays, Core has a next song, nobody paused it on purpose (a pause press, the sleep timer's "End of song", a film or a
 *  game holding the music), and Core didn't already start one for this song. */
export function startsNext(input: { ended: boolean; endedAt: number; at: number; hasNext: boolean; pausedOnPurpose: boolean; alreadyFor: string | null; video: string | null }): boolean {
  if (!input.ended || !input.hasNext || input.pausedOnPurpose || !input.video) return false;
  if (input.alreadyFor === input.video) return false;
  return input.at - input.endedAt >= ENDED_GRACE_MS;
}
