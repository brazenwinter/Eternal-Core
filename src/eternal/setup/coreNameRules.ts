// Where C, R and E stand round the orb (CoreName.tsx), in the units of Aster's scenes: the eye's box is 104 × 107.6 and the
// orb, drawn in the middle of it, is the name's O. No imports, so a test can read it.

/** The eye's box (asterScenes/director.tsx `BOX`). */
export const EYE = { width: 104, height: 107.6 };
/** The wordmark's letters are 40 high in a 174 wide box (shell/geometry.ts): at 1.6 they are 64, a little under the orb's disc (70). */
export const NAME_SCALE = 1.6;
const HEIGHT = 40 * NAME_SCALE;
/** Each letter's own left edge and width in the wordmark. The O (1) is the orb. */
const DRAWN = { 0: { left: 0, width: 32 }, 2: { left: 94, width: 36 }, 3: { left: 142, width: 32 } } as const;
/** The orb's ring and ball reach 2 to 105 across; the letters keep 10 from them, and R and E the wordmark's own gap (12). */
const C = -8 - DRAWN[0].width * NAME_SCALE;
const R = 115;
const E = R + (DRAWN[2].width + 12) * NAME_SCALE;

/** `x`: where the wordmark's left edge is put, so the letter falls in its place. `from`: where it comes in from, the orb's side. */
export const NAME_LETTERS = [
  { letter: 0, x: C - DRAWN[0].left * NAME_SCALE, from: 14 },
  { letter: 2, x: R - DRAWN[2].left * NAME_SCALE, from: -14 },
  { letter: 3, x: E - DRAWN[3].left * NAME_SCALE, from: -14 },
] as const;
export const NAME = { left: C, right: E + DRAWN[3].width * NAME_SCALE, top: EYE.height / 2 - HEIGHT / 2, height: HEIGHT };
/** The room the name takes left and right of the eye, in eye heights: core-name.css gives the step's slot these. */
export const NAME_ROOM = { left: -NAME.left / EYE.height, right: (NAME.right - EYE.width) / EYE.height };
