// Core 3.0.0 (2.5.0 tour, review B1, board Tour25GameView): the game page's own movement rules, pure so node tests them.

/** True when Down should step into the trailers row because it is the page's last row: this Down scrolls the page to
 *  its end, or the page is already there. Aster's rule only steps into a row that sits 6% clear of the bottom, and 2.5.0
 *  left the row 48 px clear (65 px needed at 1080p), so focus landed on nothing. Up keeps Aster's rule. */
export function downIntoLastRow({ direction, at, target, end }: { direction: -1 | 1; zone?: string; at: number; target: number; end: number }): boolean {
  if (direction < 0) return false;
  return target >= end - 1 || at >= end - 1;
}
