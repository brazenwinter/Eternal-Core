// Core 3.2.0 (Ways to watch's countdown): a press of anything at all, whatever it does. A pad's buttons (every one the pad
// reports, triggers, Start, View, the stick clicks and the back paddles too) and its two sticks leaving the middle, as
// one number per pad; a bit that wasn't set last frame is a new press. A stick resting off centre is no new press.
// A leaf with no imports, so node's test runner reads it as it is (rawPress.test.mjs); input.ts feeds it every frame.

/** How far a stick has to lean before it counts as moved. */
export const STICK_MOVED = 0.5;
const STICK_BITS = 24;

/** One number for what a pad has down this frame: buttons in bits 0 to 23, the left stick out in 24, the right in 25. */
export function padSignature(buttons: readonly ({ pressed?: boolean } | undefined)[], axes: readonly number[]): number {
  let bits = 0;
  const count = Math.min(buttons.length, STICK_BITS);
  for (let index = 0; index < count; index++) if (buttons[index]?.pressed) bits |= 1 << index;
  const out = (x = 0, y = 0) => Number.isFinite(x) && Number.isFinite(y) && Math.hypot(x, y) > STICK_MOVED;
  if (out(axes[0], axes[1])) bits |= 1 << STICK_BITS;
  if (out(axes[2], axes[3])) bits |= 1 << (STICK_BITS + 1);
  return bits;
}

/** Whether anything is down now that wasn't before (letting go is not a press). */
export function newPress(before: number, now: number): boolean {
  return (now & ~before) !== 0;
}
