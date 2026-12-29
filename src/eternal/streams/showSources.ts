// Core 3.5.0 (his 3.4.0 tour, note 24): for each show, the source that failed and the one that then played, so the next
// episode starts with the one that worked (showSourceRules.ts holds the rules). Kept in this page's own storage like
// failedWays.ts: the show's id and each source's names only as one-way hashes, never a link, never logged.
import type { Stream } from "../../stremio";
import { bingeGroupOf } from "./nextUp";
import { streamInfo } from "./streamInfo";
import { qualityWord } from "./WaysHero";
import { identityHash } from "./wayRules";
import { freshMemory, noteFailed, noteWorked, orderByShow, sourceKeys, trimShows, verdict, type ShowMemory, type SourceKeys } from "./showSourceRules";

const KEY = "core-show-sources";

let cache: Record<string, ShowMemory> | null = null;
function shows(): Record<string, ShowMemory> {
  if (cache) return cache;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, ShowMemory>;
    cache = saved && typeof saved === "object" ? trimShows(saved, Date.now()) : {};
  } catch { cache = {}; }
  return cache;
}
function save(next: Record<string, ShowMemory>) {
  cache = trimShows(next, Date.now());
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* storage unavailable: it lasts this run */ }
}

/** A source's keys, hashed: names only (add-on, release, service, release group, quality). */
export function keysOf(stream: Stream, locale: string): SourceKeys {
  const info = streamInfo(stream, locale);
  const keys = sourceKeys({ provider: stream.provider, bingeGroup: bingeGroupOf(stream), service: info.service, releaseGroup: info.releaseGroup, quality: qualityWord(info) });
  return { fine: identityHash(keys.fine), coarse: identityHash(keys.coarse) };
}
const showKey = (showId: string) => identityHash(`show:${showId}`);

/** An error clip, or no picture in time, from `stream` on an episode of `showId`. */
export function markShowSourceFailed(showId: string | undefined, stream: Stream | undefined, locale: string) {
  if (!showId || !stream) return;
  const key = showKey(showId);
  save({ ...shows(), [key]: noteFailed(shows()[key], keysOf(stream, locale), Date.now()) });
}

/** `stream` played an episode of `showId` for real (two minutes in, long enough). */
export function markShowSourceWorked(showId: string | undefined, stream: Stream | undefined, locale: string) {
  if (!showId || !stream) return;
  const key = showKey(showId);
  const memory = freshMemory(shows()[key], Date.now());
  const keys = keysOf(stream, locale);
  if (memory.worked?.fine === keys.fine && !(keys.fine in memory.failed)) return; // nothing new: no write
  save({ ...shows(), [key]: noteWorked(memory, keys, Date.now()) });
}

/** How the show's sources stand, for ordering and for the Best match. A show with no memory judges nothing. */
export function showJudge(showId: string | undefined, locale: string): ((stream: Stream) => { failed: boolean; worked: boolean; workedService: boolean }) | undefined {
  if (!showId) return undefined;
  const memory = shows()[showKey(showId)];
  if (!memory) return undefined;
  const now = Date.now();
  return (stream) => verdict(memory, keysOf(stream, locale), now);
}

/** The streams in the order to try for this show (the one that worked first, the failed ones last); unchanged without memory. */
export function orderForShow(streams: Stream[], showId: string | undefined, locale: string): Stream[] {
  const judge = showJudge(showId, locale);
  return judge ? orderByShow(streams, judge) : streams;
}
