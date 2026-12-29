// Core 2.3.0 (board T22GameView): where the game page's Options sheet sits. Pure, so node tests load it as it is.
// Left: 2 rem right of the page's text column, kept at least 36 rem wide and never left of the trailers row. Right: the
// trailers row's right edge (else the page's 6.5 rem padding). Foot: 16 px (1 rem) above the row, or Core's default.
// 3.5.0 (3.4.0 tour note 34, Ridge Racer): with one trailer the row is narrow, and the sheet copied its width, so its tiles
// overlapped. The right edge now reaches at least the page's own edge (6.5 rem in), and a sheet still narrower than 36 rem
// says so (`narrow`), so its rows take one column.
export function sheetBox(text: number, row: { left: number; right: number; top: number } | null, view: { width: number; height: number }, rem: number) {
  const page = 6.5 * rem;
  const right = row ? Math.min(Math.max(0, view.width - row.right), page) : page;
  const minWidth = 36 * rem;
  const left = Math.max(row?.left ?? 0, Math.min(text + 2 * rem, view.width - right - minWidth));
  const bottom = row ? Math.max(rem, view.height - row.top + rem) : null;
  return { left, right, bottom, narrow: view.width - right - left < minWidth - 1 };
}
