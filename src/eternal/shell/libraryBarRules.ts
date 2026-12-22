// Core 2.3.0: the Library bar's pure rules (libraryBar.tsx), loaded as they are by node tests.

/** The scroll that centres a tab in its row, kept inside the row's range (Orbit centres its tab the same way). */
export function centredScroll(tabLeft: number, tabWidth: number, rowWidth: number, scrollWidth: number): number {
  const max = Math.max(0, scrollWidth - rowWidth);
  return Math.max(0, Math.min(max, tabLeft + tabWidth / 2 - rowWidth / 2));
}

