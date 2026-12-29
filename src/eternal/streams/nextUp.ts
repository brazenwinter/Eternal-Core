// Core 2.0.0 (owner's notes, 20 Dec): "Stremio is not playing the next episode. If the same source isn't available it
// should go to the next best source and still auto play". Which of the next episode's sources to try, in order:
// 1. the same add-on and the same release (Stremio's `behaviorHints.bingeGroup`, which add-ons give exactly so a
//    player can stay on one release across a season),
// 2. the same add-on at the closest quality,
// 3. the rest as Ways to watch ranks them (Preferred source first, then the Best match and picture).
// At most four are tried; StreamingTab moves to the next when one errors or shows no picture in time.
import type { Stream, Video } from "../../stremio";
import { bestMatch, orderStreams, qualityDistance, speedRank, streamInfo, type StreamInfo } from "./streamInfo";
import { wayFailed } from "./failedWays";
import { serverBusyUntil } from "./busyServers";

export const NEXT_TRIES = 4;
/** How long a direct link may take to show its first picture before the next one is tried (the owner's ~15 s). A
 *  torrent gets longer, counted from when its file can be read. */
export const START_GRACE_MS = 15_000;
export const TORRENT_GRACE_MS = 30_000;
/** The card's countdown, and how near the end it comes up (2.4.0: the rules live in nextUpRules.ts). */
export { CARD_LEAD_SECONDS, COUNTDOWN_SECONDS } from "./nextUpRules";

export function bingeGroupOf(stream: Stream | undefined): string | undefined {
  const hints = (stream as (Stream & { behaviorHints?: { bingeGroup?: unknown } }) | undefined)?.behaviorHints;
  return typeof hints?.bingeGroup === "string" && hints.bingeGroup.trim() ? hints.bingeGroup : undefined;
}

/** 3.5.0 (his 3.4.0 tour, note 24): how a source stands for this show (showSources.ts): it failed on an earlier episode
 *  (an error clip, no picture), or it is the one that then played. */
export type ShowJudge = (stream: Stream) => { failed: boolean; worked: boolean; workedService: boolean };

/** The sources to try for the next episode, best first. `previous` is the source the last episode played from. `show`
 *  (3.5.0): the show's memory: the source that worked goes first, one that failed for the show goes last, even when it
 *  is the same add-on and release as the last episode's (33 of 36 starts in his log began on the same dead source). */
export function nextCandidates(streams: Stream[], previous: Stream | undefined, playable: (stream: Stream) => boolean,
  rank: (provider: string | undefined) => number, locale: string, show?: ShowJudge): Stream[] {
  // 3.4.0 (code check N1309): a torrent shared by people is never started by itself, unless the last one he chose was one.
  const sharing = !!previous && streamInfo(previous, locale).p2p;
  const usable = streams.filter((stream) => playable(stream) && (sharing || !streamInfo(stream, locale).p2p));
  if (!usable.length) return [];
  const infos = usable.map((stream) => streamInfo(stream, locale));
  const ranks = usable.map((stream) => rank(stream.provider));
  // 3.3.0 (V3): a way that played an error clip within the day is tried last.
  // 3.4.0 (drawing 25): a way whose server is busy goes last too.
  const judged = usable.map((stream) => show?.(stream));
  const failed = infos.map((info, index) => wayFailed(info.identity) || serverBusyUntil(usable[index].url) !== undefined || !!judged[index]?.failed);
  const best = bestMatch(infos, usable.map(() => true), ranks, failed);
  const ranked = orderStreams(infos, "best", best, ranks, failed);
  const picked: number[] = [];
  const add = (index: number) => { if (index >= 0 && !picked.includes(index)) picked.push(index); };
  // 3.5.0 (note 24): the source that played this show last time first (its closest quality to the last episode's), then
  // the same add-on and service.
  const before = previous ? streamInfo(previous, locale) : undefined;
  const near = (list: number[]) => before ? [...list].sort((a, b) => qualityDistance(infos[a], before) - qualityDistance(infos[b], before)
    || ranked.indexOf(a) - ranked.indexOf(b)) : list;
  near(ranked.filter((index) => judged[index]?.worked && !failed[index])).forEach(add);
  near(ranked.filter((index) => judged[index]?.workedService && !failed[index])).forEach(add);
  if (previous?.provider) {
    const group = bingeGroupOf(previous);
    const before: StreamInfo = streamInfo(previous, locale);
    const same = ranked.filter((index) => usable[index].provider === previous.provider && !failed[index]);
    if (group) same.filter((index) => bingeGroupOf(usable[index]) === group).forEach(add);
    [...same].sort((a, b) => qualityDistance(infos[a], before) - qualityDistance(infos[b], before)
      || speedRank(infos[b].speed) - speedRank(infos[a].speed) || ranked.indexOf(a) - ranked.indexOf(b)).forEach(add);
  }
  ranked.forEach(add);
  return picked.slice(0, NEXT_TRIES).map((index) => usable[index]);
}

/** An episode that isn't out yet (its date is still to come) is never played next. */
export function isReleased(video: Video | undefined, now = Date.now()) {
  if (!video) return false;
  const day = typeof video.released === "string" ? Date.parse(video.released) : NaN;
  return !Number.isFinite(day) || day <= now;
}

/** "S2 · E5" for the card, from the episode's own numbers. */
export function episodeCode(video: Video) {
  const episode = [video.episode, video.number].find((value) => typeof value === "number" && Number.isInteger(value) && value > 0);
  const season = typeof video.season === "number" && video.season > 0 ? video.season : undefined;
  return [season !== undefined ? `S${season}` : "", episode !== undefined ? `E${episode}` : ""].filter(Boolean).join(" · ");
}
