// Core 3.4.0 (drawing 25, board M34Links): rules for links that stop and servers that are busy. Pure, no imports
// (busyRules.test.mjs).

/** How long a busy server is left alone: as long as it asks, between 1 and 30 minutes (5 when it doesn't say). */
export function busyMinutes(asked: number | undefined): number {
  const minutes = typeof asked === "number" && Number.isFinite(asked) ? asked : 5;
  return Math.min(30, Math.max(1, Math.round(minutes)));
}

/** A link's server: its host, lower case (kept only as a hash, never written down or logged). */
export function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const match = /^https?:\/\/([^/?#@]+@)?([^/?#:]+)/i.exec(url);
  return match ? match[2].toLowerCase() : undefined;
}

/** "Too many requests" in a player's message (ffmpeg's HTTP error line). */
export function saysTooMany(text: string | undefined): boolean {
  return !!text && /\b429\b|too many requests/i.test(text);
}

export type CarryWay = { index: number; height?: number; ready: boolean; tried: boolean; busy: boolean; playable: boolean };

/** After a link stops mid-film: the next ready link of the same quality, in the page's order; a smaller copy only if no
 *  other of the same quality is ready. Never one already tried for this film (it never loops), never a busy server's. */
export function carryOnPick(ways: readonly CarryWay[], order: readonly number[], height: number | undefined): number {
  const usable = order.map((index) => ways.find((way) => way.index === index)).filter((way): way is CarryWay =>
    !!way && way.playable && way.ready && !way.tried && !way.busy);
  const same = usable.find((way) => (way.height ?? 0) === (height ?? 0));
  if (same) return same.index;
  const smaller = usable.filter((way) => (way.height ?? 0) < (height ?? Infinity));
  return smaller[0]?.index ?? -1;
}
