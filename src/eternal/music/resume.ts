// Where a podcast episode carries on (Core 2.3.0). Pure, so node tests load it as it is.

/** Seconds to start an episode at: Core's own saved place when it has one, else YouTube Music's resume point, else the
 *  start. Nothing in the first 10 s or the last 15 s (a finished episode starts again). */
export function resumeFrom(saved: { position: number; duration: number } | undefined, given?: number, seconds?: number): number {
  const fits = (at: number, length: number) => Number.isFinite(at) && at >= 10 && !(length > 0 && at > length - 15);
  if (saved && fits(saved.position, saved.duration || seconds || 0)) return Math.floor(saved.position);
  if (given != null && fits(given, seconds ?? 0)) return Math.floor(given);
  return 0;
}
