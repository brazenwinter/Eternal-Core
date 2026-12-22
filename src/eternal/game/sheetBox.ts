// Core 2.3.0 (board T22GameView): where the game page's Options sheet sits. Pure, so node tests load it as it is.
// Left: 2 rem right of the page's text column, kept at least 36 rem wide and never left of the trailers row. Right: the
// trailers row's right edge (else the page's 6.5 rem padding). Foot: 16 px (1 rem) above the row, or Core's default.
export function sheetBox(text: number, row: { left: number; right: number; top: number } | null, view: { width: number; height: number }, rem: number) {
  const right = row ? Math.max(0, view.width - row.right) : 6.5 * rem;
  const minWidth = 36 * rem;
  const left = Math.max(row?.left ?? 0, Math.min(text + 2 * rem, view.width - right - minWidth));
  const bottom = row ? Math.max(rem, view.height - row.top + rem) : null;
  return { left, right, bottom };
}
