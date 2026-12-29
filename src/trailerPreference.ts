import type { Details, Video } from "./types";
import { youtubeVideoId } from "./gameMedia";
import { silentKey, silentTrailers } from "./eternal/game/trailerSound"; // Core 3.4.0 (tour 21)

export function trailerIdentity(source: string) {
  const youtube = youtubeVideoId(source);
  if (youtube) return `https://www.youtube.com/watch?v=${youtube}`;
  if (!URL.canParse(source)) return source;
  const url = new URL(source);
  return url.origin + url.pathname;
}

export function preferredTrailer(details: Details | null | undefined, preferred?: string) {
  const selected = preferred && details?.videos?.find(({ url }) => trailerIdentity(url) === preferred);
  return selected ? selected.url : details?.trailer ?? null;
}

/**
 * The trailer for behind the page. A YouTube video cannot play there: when the chosen one (or the
 * source's first) is from YouTube, the first video Aster can play itself takes its place.
 */
export function backgroundTrailer(details: Details | null | undefined, preferred?: string) {
  const chosen = preferredTrailer(details, preferred);
  // Core 3.4.0 (tour 21): a store trailer found to have no sound gives way to one with sound, unless he picked it.
  const silent = silentTrailers();
  const heard = (url: string) => !silent.has(silentKey(url));
  if (chosen && !youtubeVideoId(chosen) && (preferred || heard(chosen))) return chosen;
  return details?.videos?.find(({ url }) => !youtubeVideoId(url) && heard(url))?.url
    ?? (chosen && !youtubeVideoId(chosen) ? chosen : null)
    ?? details?.videos?.find(({ url }) => !youtubeVideoId(url))?.url ?? null;
}

/** Official direct trailer CDNs. Community clips and YouTube have their own editorial content. */
export function isStoreTrailer(url: string | null | undefined): url is string {
  return !!url && /^https:\/\/(?:[a-z0-9-]+\.)*(?:steamstatic\.com|steamcontent\.com|xboxservices\.com|microsoft\.com)\//i.test(url);
}

export function gameTrailers(details: Details | null | undefined, preferred?: string): Video[] {
  const entries = details?.videos ?? [];
  const youTube = new Set<string>();
  const seen = new Set<string>();
  for (const url of [preferredTrailer(details, preferred), details?.trailer]) {
    const id = url && youtubeVideoId(url);
    if (id) youTube.add(id);
  }
  return entries.flatMap((video) => {
    const { url } = video;
    const identity = trailerIdentity(url);
    if (seen.has(identity)) return [];
    const id = youtubeVideoId(url);
    if (id && !youTube.has(id)) {
      if (youTube.size === 6) return [];
      youTube.add(id);
    }
    seen.add(identity);
    return [id ? { ...video, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } : video];
  });
}
