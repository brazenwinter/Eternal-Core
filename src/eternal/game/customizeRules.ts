// Core 2.2.0: the per-game Customization page's small rules (CustomizePage.tsx). A leaf with no imports, so node's test
// runner reads it as it is (src/customizeRules.test.mjs).

/** A value button's next choice: the first one above the current value, round to the first again. */
export function cycleValue(choices: readonly number[], current: number): number {
  if (!choices.length) return current;
  return choices.find((choice) => choice > current) ?? choices[0];
}

export type Column = { ids: number[]; perLine: number };

/** Core 2.3.0 (2.2.0 tour, causes-shell §4): the page's three columns as the D-pad sees them, built here so the page and
 *  its test can't drift. Artwork is one tile to a line; the Game theme's tiles two to a line while there's a track (one
 *  "Track" tile without); the Launch curtain's four tiles always two to a line, as drawn (`.core-cz-grid`). */
export function customizeLayout(columns: readonly (readonly number[])[], theme: boolean): Column[] {
  return columns.map((ids, column) => ({ ids: [...ids], perLine: column === 0 ? 1 : column === 1 && !theme ? 1 : 2 }));
}
type Move = "up" | "down" | "left" | "right";

/** The D-pad on three columns side by side, each a grid of `perLine` tiles to a line. Left and right step within a
 *  line, then over into the next column at about the same height; up and down stay in the column. Returns `at`
 *  when there's nowhere to go. */
export function gridMove(columns: Column[], at: number, move: Move): number {
  const column = columns.findIndex((entry) => entry.ids.includes(at));
  if (column < 0) return at;
  const { ids, perLine } = columns[column];
  const place = ids.indexOf(at);
  const line = Math.floor(place / perLine);
  const slot = place % perLine;
  if (move === "up") return line > 0 ? ids[place - perLine] : at;
  if (move === "down") {
    const below = place + perLine;
    if (below < ids.length) return ids[below];
    const lastLine = Math.floor((ids.length - 1) / perLine);
    return line < lastLine ? ids[ids.length - 1] : at;
  }
  const step = move === "left" ? -1 : 1;
  if ((step < 0 && slot > 0) || (step > 0 && slot < perLine - 1 && place + 1 < ids.length)) return ids[place + step];
  // Over to the next column with tiles, at the same share of its height.
  for (let next = column + step; next >= 0 && next < columns.length; next += step) {
    const target = columns[next];
    if (!target.ids.length) continue;
    const lines = Math.ceil(ids.length / perLine);
    const targetLines = Math.ceil(target.ids.length / target.perLine);
    const targetLine = Math.min(targetLines - 1, Math.round(line * (targetLines - 1) / Math.max(1, lines - 1)));
    const targetSlot = step > 0 ? 0 : target.perLine - 1;
    return target.ids[Math.min(target.ids.length - 1, targetLine * target.perLine + targetSlot)];
  }
  return at;
}
