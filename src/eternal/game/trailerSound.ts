// Core 3.4.0 (his 3.3.0 tour 21, "choose a trailer with sound; never compete with other audio"). Pure parts first, so node
// tests load them as they are (trailerSound.test.mjs); the small store of silent trailers after.
//
// A store trailer with no sound track is found by the trailer view: after two seconds of playing, Chromium has decoded no
// audio at all. Its address (without the query) is kept on this PC, and the trailer behind a game page skips it from then
// on in favour of one with sound, unless he picked that trailer himself.

/** A trailer's address without its query or fragment, as Aster's own trailerIdentity keeps it for store videos. */
export function silentKey(url: string): string {
  const cut = url.search(/[?#]/);
  return cut >= 0 ? url.slice(0, cut) : url;
}

/** Pure: whether a playing video shows no sound track: played at least two seconds and decoded no audio. `decoded` is
 *  Chromium's webkitAudioDecodedByteCount (undefined where the browser doesn't tell, which never counts as silent). */
export function looksSilent(input: { played: number; decoded: number | undefined; tracks: number | undefined }): boolean {
  if (input.tracks === 0) return true;
  if (input.decoded === undefined) return false;
  return input.played >= 2 && input.decoded === 0;
}

/** Pure: what else plays that the trailer must never sound over. Any one of these keeps it silent. */
export type OtherSound = { music: boolean; pip: boolean; watching: boolean; otherMedia: boolean };
export function trailerMayPlaySound(other: OtherSound): boolean {
  return !other.music && !other.pip && !other.watching && !other.otherMedia;
}

const KEY = "core.trailer.silent.v1";
const KEEP = 300;

export function silentTrailers(): Set<string> {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : []);
  } catch { return new Set(); }
}

export function markSilent(url: string): boolean {
  const key = silentKey(url);
  const list = [...silentTrailers()];
  if (list.includes(key)) return false;
  list.push(key);
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(list.slice(-KEEP))); } catch { /* full: forgotten next time */ }
  return true;
}

// ---- Core 3.5.0 (his 3.4.0 tour 8: "trailer doesn't play sound") ----
// Two causes besides the missing sound track (src/trailer.ts): the game's own theme music, playing on the page as the trailer
// view came up, counted as "other sound", and one look at the start decided for good. Now Core's own music (the game's
// theme, the interface soundtrack) never counts: the trailer's claim fades them out anyway. And the trailer keeps looking:
// when the other sound stops, its own sound comes in; when other sound starts, it goes quiet again.

/** Pure: whether a media element on the page is sound the trailer must not play over. Core's own music (a game's theme,
 *  the interface soundtrack) steps aside for the trailer by itself, so it never counts; nor does anything muted, silent or
 *  paused, nor the trailer itself. */
export function countsAsOtherSound(media: { self: boolean; paused: boolean; muted: boolean; volume: number; theme: boolean; soundtrack: boolean }): boolean {
  return !media.self && !media.paused && !media.muted && media.volume > 0 && !media.theme && !media.soundtrack;
}

/** Pure: the next step for the trailer's sound, looked at twice a second. "claim": ask for the sound now; "silence": other
 *  sound started, go quiet (and look again later); "wait": not now; "keep": nothing to change. */
export type TrailerSoundStep = "claim" | "silence" | "wait" | "keep";
export function trailerSoundStep(state: { sounding: boolean; claiming: boolean; others: boolean; now: number; retryAt: number }): TrailerSoundStep {
  if (state.others) return state.sounding || state.claiming ? "silence" : "wait";
  if (state.sounding || state.claiming) return "keep";
  return state.now < state.retryAt ? "wait" : "claim";
}

/** After a claim that was refused (music plays somewhere Core can't see on the page) or taken back, how long before asking
 *  again. */
export const TRAILER_SOUND_RETRY_MS = 3000;
