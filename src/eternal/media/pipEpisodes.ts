// Core 2.2.0 (the 2.1.0 tour: "PiP closes when a Stremio episode ends"): which episode comes after the one in picture
// in picture, from the series' own episode list, ordered as Streaming orders it (seasons in order, specials last, then
// episode numbers). Pure (no imports), so node's test runner reads it (src/pipEpisodes.test.mjs).

export type EpisodeLike = { id: string; season?: number; episode?: number; number?: number; released?: string };

const seasonOf = (video: EpisodeLike): number | null =>
  typeof video.season === "number" && Number.isSafeInteger(video.season) && video.season >= 0 ? video.season : null;
const numberOf = (video: EpisodeLike) =>
  [video.episode, video.number].find((value) => typeof value === "number" && Number.isInteger(value) && value > 0);
const order = (season: number | null) => season === null ? Infinity : season === 0 ? Number.MAX_SAFE_INTEGER : season;

/** The series' episodes once each, in Streaming's order. */
export function episodeOrder<T extends EpisodeLike>(videos: readonly T[] | undefined): T[] {
  const unique = new Map<string, T>();
  for (const video of videos ?? []) if (typeof video?.id === "string" && video.id.trim() && !unique.has(video.id)) unique.set(video.id, video);
  return [...unique.values()].sort((a, b) => order(seasonOf(a)) - order(seasonOf(b)) || (numberOf(a) ?? Infinity) - (numberOf(b) ?? Infinity));
}

/** The episode after `id`: the next one in its season, else the next season's first (never from a special into the
 *  series or the other way round, as Streaming does), and never one that isn't out yet. */
export function episodeAfter<T extends EpisodeLike>(videos: readonly T[] | undefined, id: string, now = Date.now()): T | undefined {
  const list = episodeOrder(videos);
  const at = list.findIndex((video) => video.id === id);
  if (at < 0) return undefined;
  const next = list[at + 1];
  if (!next) return undefined;
  const here = seasonOf(list[at]), there = seasonOf(next);
  if (here !== there && !(Number(here) > 0 && Number(there) > 0)) return undefined;
  const day = typeof next.released === "string" ? Date.parse(next.released) : NaN;
  return Number.isFinite(day) && day > now ? undefined : next;
}

/** 2.5.0 (his 2.4.0 tour, the Player's Up next): `next` and the episodes after it, at most `count`, by the same rules. */
export function episodesFrom<T extends EpisodeLike>(videos: readonly T[] | undefined, next: T | undefined, count: number, now = Date.now()): T[] {
  const list: T[] = [];
  for (let at = next; at && list.length < count; at = episodeAfter(videos, at.id, now)) {
    if (list.some((video) => video.id === at!.id)) break;
    list.push(at);
  }
  return list;
}

/** 2.5.0: whether `id` comes after `playing` in the same run of episodes (an Up next row he may jump to). */
export function reachable<T extends EpisodeLike>(videos: readonly T[] | undefined, playing: string, id: string, now = Date.now()): T | undefined {
  for (let at = episodeAfter(videos, playing, now), steps = 0; at && steps < 500; at = episodeAfter(videos, at.id, now), steps++) {
    if (at.id === id) return at;
  }
  return undefined;
}
