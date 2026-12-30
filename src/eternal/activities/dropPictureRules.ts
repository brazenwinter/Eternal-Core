// Core 4.0.0 (his 3.5.0 tour 4): when the Activities drop's five pictures are taken and what they are called
// (dropPictures.ts takes them). Pure (no value imports), so drop40.test.mjs runs it.

export type DropMove = "open" | "close";
/** When each picture is taken, after the move starts (ms). Three for the open, two for the close: five. */
export const PICTURE_TIMES: Record<DropMove, readonly number[]> = { open: [0, 120, 330], close: [100, 300] };
/** One set (an open and the close after it) a minute at most. */
export const PICTURE_GAP_MS = 60_000;

/** Pure: the file name of a picture ("1 open +0 ms"), numbered across the set. */
export function pictureName(move: DropMove, index: number): string {
  const number = move === "open" ? index + 1 : PICTURE_TIMES.open.length + index + 1;
  return `${number} ${move} +${PICTURE_TIMES[move][index]} ms`;
}

/** Pure: whether an open starts a new set (`last` when the last set started, 0 for never). */
export function newSet(last: number, now: number): boolean {
  return !last || now - last >= PICTURE_GAP_MS;
}

