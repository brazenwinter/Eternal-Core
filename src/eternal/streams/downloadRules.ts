// Core 2.3.0 (2.2.0 tour: "Stremio: pressing start should open up more options especially download options", board
// T22Stremio): the small rules behind Options' downloads (TitleOptions.tsx). A leaf with no imports, so node's test
// runner reads it as it is (downloadRules.test.mjs). Direct links only: a torrent is never offered here.

/** What a way to watch needs to be judged here: whether it's a direct file link, its picture height, its size, and its
 *  add-on's place in Preferred source (lower first). */
export type WayFacts = { direct: boolean; height?: number; sizeBytes?: number; rank?: number; instant?: boolean;
  /** 3.4.0 (code check N1311): it played an error clip within the day ("Didn't work last time"): it goes last. */
  failed?: boolean };

/** The direct links, best first: the preferred add-on, then the picture, then the smaller file. */
export function directOrder(ways: readonly WayFacts[]): number[] {
  return ways.map((_, index) => index).filter((index) => ways[index].direct).sort((a, b) =>
    Number(!!ways[a].failed) - Number(!!ways[b].failed) || (ways[a].rank ?? 0) - (ways[b].rank ?? 0) || (ways[b].height ?? 0) - (ways[a].height ?? 0)
    || (ways[a].sizeBytes ?? Infinity) - (ways[b].sizeBytes ?? Infinity) || a - b);
}

/** The way to download as the best match: the page's own Best match when it's a direct link, otherwise the best direct
 *  link; -1 when there's none. */
export function downloadPick(ways: readonly WayFacts[], best: number): number {
  if (best >= 0 && ways[best]?.direct) return best;
  return directOrder(ways)[0] ?? -1;
}

/** How many ways are left out because they're torrents (or open elsewhere). */
export const notDirect = (ways: readonly WayFacts[]) => ways.filter((way) => !way.direct).length;

/** The episodes a season download takes: from the one on the page to the season's end ("rest"), or all of it. */
export function seasonEpisodes<T extends { id: string }>(season: readonly T[], current: string | undefined, scope: "rest" | "all"): T[] {
  if (scope === "all") return [...season];
  const at = season.findIndex((video) => video.id === current);
  return at < 0 ? [...season] : season.slice(at);
}

/** The subtitle language choices: Off, then each language once, in the order given. */
export function subtitleChoices(tags: readonly string[]): string[] {
  return ["off", ...new Set(tags.filter(Boolean))];
}

/** The next choice of a value row, round to the first again. */
export function nextChoice<T>(choices: readonly T[], current: T): T {
  if (!choices.length) return current;
  const at = choices.indexOf(current);
  return choices[(at + 1) % choices.length];
}
