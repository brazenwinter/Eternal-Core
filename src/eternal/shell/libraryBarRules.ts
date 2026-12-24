// Core 2.3.0: the Library bar's pure rules (libraryBar.tsx), loaded as they are by node tests.

/** The scroll that centres a tab in its row, kept inside the row's range (Orbit centres its tab the same way). */
export function centredScroll(tabLeft: number, tabWidth: number, rowWidth: number, scrollWidth: number): number {
  const max = Math.max(0, scrollWidth - rowWidth);
  return Math.max(0, Math.min(max, tabLeft + tabWidth / 2 - rowWidth / 2));
}


/** 3.1.0 (M3): the pure part of the grid's slide: which row each tile is on (by its top), so a row arrives together and
 *  the rows come one after another (libraryBar.tsx useGridSlide). */
export function rowsOf(tops: readonly number[]): number[] {
  const order = [...new Set(tops.map((top) => Math.round(top)))].sort((a, b) => a - b);
  return tops.map((top) => order.indexOf(Math.round(top)));
}
