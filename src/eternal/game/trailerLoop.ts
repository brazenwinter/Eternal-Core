// Core 3.5.0 (his 3.4.0 tour 8, "trailer doesn't play sound"): the background trailer now carries its sound track beside
// the picture (src/trailer.ts streamTrailer). The two tracks loop on their own, chunk by chunk; to keep them together,
// every pass of the loop is placed at the same offset and cut to the same window in both, from the manifest's own length.
// Pure, no imports (trailerLoop.test.mjs).

/** One loop: it starts `from` seconds into the trailer (rating cards skipped) and lasts `length` seconds. */
export type LoopPlan = { from: number; length: number };

export function loopPlan(total: number, from: number): LoopPlan {
  const start = Math.max(0, Math.min(from, total > 1 ? total - 1 : 0));
  return { from: start, length: Math.max(0.5, total - start) };
}

/** Pass `pass` (0, 1, 2 …) plays from `pass × length` on the element's clock: its chunks are shifted by `offset` and
 *  anything outside [start, end) is cut, so the sound's extra lead-in and a track that runs a little long never overlap
 *  the next pass. */
export function passWindow(loop: LoopPlan, pass: number): { offset: number; start: number; end: number } {
  const start = pass * loop.length;
  return { offset: start - loop.from, start, end: start + loop.length };
}

/** The sound chunk to begin each pass with: the one before the chunk holding `from`, so the sound already covers the
 *  picture's first frame (a sound track that starts late would hold the picture back). */
export function soundStartChunk(from: number, seconds: number): number {
  if (!(seconds > 0)) return 0;
  return Math.max(0, Math.floor(from / seconds) - 1);
}
