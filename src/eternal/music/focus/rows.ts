// Core 2.4.0: focus by rows for every Music screen (2.3.0 tour, "Speed dial not accessible": Aster's geometric focus,
// views/cinemaFocus.ts:37, only takes a sideways target whose centre lines up within half the smaller height, so Left from
// Quick picks never found the Speed dial tiles beside it). Here a screen is a list of rows; Up and Down go between rows,
// Left and Right along one, and each row remembers where you were in it. No geometry, so nothing can be an island.
//
// Pure data and pure functions, no React, no DOM and no value imports, so node tests load it as it is (focus.test.mjs).

/** How a row lays out its items: one line (a rail), a grid read across (`cols`, a two-column list), or columns read down
 *  (`lines`, Quick picks' three-tall rail). */
export type RowLayout = { kind: "line" } | { kind: "cols"; n: number } | { kind: "lines"; n: number };
export type FocusRow = { id: string; count: number; layout: RowLayout };
export type FocusPos = { row: number; index: number };
export type FocusDir = "up" | "down" | "left" | "right";
/** Where each row was last left, by row id. */
export type RowMemory = Record<string, number>;

export const LINE: RowLayout = { kind: "line" };
export const cols = (n: number): RowLayout => ({ kind: "cols", n: Math.max(1, Math.floor(n)) });
export const lines = (n: number): RowLayout => ({ kind: "lines", n: Math.max(1, Math.floor(n)) });

/** An item's place in its row: x along, y down. */
export function cellOf(layout: RowLayout, index: number): [number, number] {
  if (layout.kind === "line") return [index, 0];
  if (layout.kind === "cols") return [index % layout.n, Math.floor(index / layout.n)];
  return [Math.floor(index / layout.n), index % layout.n];
}

/** The item at x, y in a row of `count`, or -1. */
export function indexAt(layout: RowLayout, count: number, x: number, y: number): number {
  if (x < 0 || y < 0) return -1;
  let index: number;
  if (layout.kind === "line") { if (y !== 0) return -1; index = x; }
  else if (layout.kind === "cols") { if (x >= layout.n) return -1; index = y * layout.n + x; }
  else { if (y >= layout.n) return -1; index = x * layout.n + y; }
  return index < count ? index : -1;
}

/** The first or last row with something in it, from `from` going `by`. */
function nextRow(rows: readonly FocusRow[], from: number, by: 1 | -1): number {
  for (let row = from + by; row >= 0 && row < rows.length; row += by) if (rows[row].count > 0) return row;
  return -1;
}

/** Where focus lands entering a row: where it was left, else its first item (from above) or the start of its bottom line
 *  (from below). */
export function entryOf(row: FocusRow, fromAbove: boolean, memory: RowMemory): number {
  const kept = memory[row.id];
  if (typeof kept === "number" && kept >= 0 && kept < row.count) return kept;
  if (fromAbove || row.layout.kind === "line") return 0;
  if (row.layout.kind === "cols") return Math.floor((row.count - 1) / row.layout.n) * row.layout.n;
  return Math.min(row.layout.n, row.count) - 1;
}

/** One press. Answers the new place (and notes it in `memory`), or null at an edge. */
export function step(rows: readonly FocusRow[], pos: FocusPos, dir: FocusDir, memory: RowMemory): FocusPos | null {
  const row = rows[pos.row];
  if (!row || pos.index < 0 || pos.index >= row.count) {
    const first = nextRow(rows, -1, 1);
    return first < 0 ? null : land(rows, { row: first, index: entryOf(rows[first], true, memory) }, memory);
  }
  const { layout, count } = row;
  memory[row.id] = pos.index; // where focus is now, however it got there (a pointer, a page opening)
  const [x, y] = cellOf(layout, pos.index);
  if (dir === "left" || dir === "right") {
    const by = dir === "left" ? -1 : 1;
    let target = indexAt(layout, count, x + by, y);
    // Quick picks' last column may be short: Right from its bottom line takes that column's last song.
    if (target < 0 && layout.kind === "lines" && by > 0) for (let line = y - 1; line >= 0 && target < 0; line--) target = indexAt(layout, count, x + by, line);
    return target < 0 ? null : land(rows, { row: pos.row, index: target }, memory);
  }
  const by = dir === "up" ? -1 : 1;
  let inside = indexAt(layout, count, x, y + by);
  // A list read across with a short last line: Down from above the gap takes the last item.
  if (inside < 0 && by > 0 && layout.kind === "cols" && (y + 1) * layout.n < count) inside = count - 1;
  if (inside >= 0) return land(rows, { row: pos.row, index: inside }, memory);
  const other = nextRow(rows, pos.row, by);
  if (other < 0) return null;
  return land(rows, { row: other, index: entryOf(rows[other], by > 0, memory) }, memory);
}

function land(rows: readonly FocusRow[], pos: FocusPos, memory: RowMemory): FocusPos {
  memory[rows[pos.row].id] = pos.index;
  return pos;
}

/** The first or last item of the screen (L2/R2 on a page of rows). */
export function endOf(rows: readonly FocusRow[], side: -1 | 1, memory: RowMemory): FocusPos | null {
  const row = side < 0 ? nextRow(rows, -1, 1) : nextRow(rows, rows.length, -1);
  if (row < 0) return null;
  return land(rows, { row, index: side < 0 ? 0 : rows[row].count - 1 }, memory);
}

/** Where the scroll box should sit so the focused row's top is a third of the way down (clamped to the content).
 *  `rowTop` is the row's offset inside the content. */
export function focusLine(rowTop: number, viewport: number, content: number, fraction = 1 / 3): number {
  const wanted = rowTop - viewport * fraction;
  return Math.max(0, Math.min(Math.max(0, content - viewport), Math.round(wanted)));
}

/** Where a rail should scroll so its focused tile keeps one tile of lead on either side. */
export function railScroll(left: number, width: number, railWidth: number, scrollLeft: number, scrollWidth: number): number {
  const lead = width;
  let next = scrollLeft;
  if (left + width + lead > scrollLeft + railWidth) next = left + width + lead - railWidth;
  if (left - lead < next) next = left - lead;
  return Math.max(0, Math.min(Math.max(0, scrollWidth - railWidth), Math.round(next)));
}

/** A "grid" row lays its items out with CSS (a rail, a list, a grid of tiles): its lines are the items that sit side by
 *  side. Even lines (the last may be short) are one row `n` wide; uneven ones (a button beside a heading) become one row
 *  per line, so Left and Right always mean what's beside you. 2.5.0 (2.4.0 tour: Down stopped on every podcast's Watch):
 *  an item whose height overlaps the line's first item belongs to that line, so a shorter button centred beside a row
 *  counts as part of it; plain tops (numbers) still group within 4 px. */
export function linesOf(boxes: readonly (number | { top: number; bottom: number })[]): number[] {
  const lengths: number[] = [];
  let line: { top: number; bottom: number } | null = null;
  for (const raw of boxes) {
    const box = typeof raw === "number" ? { top: raw, bottom: raw } : raw;
    const overlaps = !!line && box.bottom - box.top > 0 && line.bottom - line.top > 0
      && box.top < line.bottom - 2 && box.bottom > line.top + 2;
    if (line && (Math.abs(box.top - line.top) < 4 || overlaps)) lengths[lengths.length - 1]++;
    else { lengths.push(1); line = box; }
  }
  return lengths;
}

/** The part of a row that scrolls sideways (Core 2.5.0, 2.4.0 tour: "Scrolling mood playlist doesn't move the tiles"):
 *  the nearest box from the focused tile up to its row whose content is wider than it. A Shelf puts the row on the
 *  rail itself; a Section puts it on the outer box, with the rail (`.cm-cats`, `.cinema-rail`) inside, which 2.4.0
 *  never scrolled. Null when nothing in the row overflows. Structural, so node tests pass plain objects. */
export type RailBox = { parentElement: RailBox | null; scrollWidth: number; clientWidth: number };
export function railOf<T extends RailBox>(node: T, row: T | null): T | null {
  if (!row) return null;
  for (let box = node.parentElement as T | null; box; box = box.parentElement as T | null) {
    if (box.scrollWidth > box.clientWidth + 2) return box;
    if (box === row) return null;
  }
  return null;
}

// ---- Screens as rows (the same lists the screens draw; the focus test walks them) -----------------------------------------

export type HomeCounts = { dial: number; picks: number; again: number; shelves: { id: string; count: number; songs?: boolean }[] };
/** Music › Home, his yes to Q1: rows only, no chips. Speed dial, Quick picks (three-tall columns), Listen again, then
 *  YouTube Music's other shelves (a shelf of songs is a two-column list). */
export function homeRows(counts: HomeCounts): FocusRow[] {
  return [
    { id: "dial", count: counts.dial, layout: LINE },
    { id: "picks", count: counts.picks, layout: lines(3) },
    { id: "again", count: counts.again, layout: LINE },
    ...counts.shelves.map((shelf): FocusRow => ({ id: shelf.id, count: shelf.count, layout: shelf.songs ? lines(3) : LINE })),
  ];
}

/** An album, artist or playlist page: its buttons (Play, Shuffle, …), its songs as one list, and (an artist) shelves of
 *  albums, singles and the like. */
export function pageRows(counts: { actions: number; songs: number; shelves: { id: string; count: number }[] }): FocusRow[] {
  return [
    { id: "actions", count: counts.actions, layout: LINE },
    { id: "songs", count: counts.songs, layout: cols(1) },
    ...counts.shelves.map((shelf): FocusRow => ({ id: shelf.id, count: shelf.count, layout: LINE })),
  ];
}

/** The full player (3.0.0, L10): the transport in one line, the second line (Up next, Like, Options) under it, then the
 *  side menu's Up next as a list while it's open (0 when it's closed or shows Lyrics). Its tabs are L1/R1, not stops. */
export function playerRows(counts: { transport: number; extras: number; queue: number }): FocusRow[] {
  return [
    { id: "transport", count: counts.transport, layout: LINE },
    { id: "extras", count: counts.extras, layout: LINE },
    { id: "queue", count: counts.queue, layout: cols(1) },
  ];
}

// ---- The Library: the sections column beside one long list (drawn a screenful at a time, so not read from the page) ----

export type LibraryPos = { zone: "sections"; index: number } | { zone: "head"; index: number } | { zone: "list"; index: number };
export type LibraryShape = {
  /** How many sections the column has. */
  sections: number;
  /** The chosen section's list. */
  count: number;
  /** Items per line: 1 for songs, 6 for tiles. */
  perLine: number;
  /** Shuffle and Play all above the list (song sections). */
  head: boolean;
  /** Where the list was left (or the first line on screen), for coming back into it. */
  entry: number;
};

/** One press in the Library. Up and Down in the column change the section; Right goes into the list (or, the first time
 *  on a song section, to Shuffle); Left from the list's first column goes back to the column. Null at an edge. */
export function libraryStep(pos: LibraryPos, dir: FocusDir, shape: LibraryShape): LibraryPos | null {
  const { count, perLine } = shape;
  const into = (): LibraryPos | null => count ? { zone: "list", index: Math.max(0, Math.min(count - 1, shape.entry)) } : null;
  if (pos.zone === "sections") {
    if (dir === "up" || dir === "down") {
      const index = pos.index + (dir === "up" ? -1 : 1);
      return index < 0 || index >= shape.sections ? null : { zone: "sections", index };
    }
    if (dir === "left") return null;
    return shape.head && shape.entry <= 0 ? { zone: "head", index: 0 } : into();
  }
  if (pos.zone === "head") {
    if (dir === "left") return pos.index > 0 ? { zone: "head", index: pos.index - 1 } : { zone: "sections", index: -1 };
    if (dir === "right") return pos.index < 1 ? { zone: "head", index: pos.index + 1 } : null;
    if (dir === "up") return null;
    return into();
  }
  const { index } = pos;
  const column = index % perLine;
  if (dir === "left") return column > 0 ? { zone: "list", index: index - 1 } : { zone: "sections", index: -1 };
  if (dir === "right") return column < perLine - 1 && index + 1 < count ? { zone: "list", index: index + 1 } : null;
  if (dir === "up") return index - perLine >= 0 ? { zone: "list", index: index - perLine } : shape.head ? { zone: "head", index: 0 } : null;
  if (index + perLine < count) return { zone: "list", index: index + perLine };
  // A short last line: Down from the line above it takes the last item.
  return Math.floor(index / perLine) < Math.floor((count - 1) / perLine) ? { zone: "list", index: count - 1 } : null;
}
