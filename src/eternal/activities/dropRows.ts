// Core 3.5.0 (his 3.4.0 tour 7, "menu too big. Still bugged"; board T34Activities, signed off 28 Dec): the drop shows six rows
// that always fit, and the rest scrolls with the focus. 3.4.0 showed eight under their headings and the box outgrew the
// screen, so the last rows were cut. Pure, so dropRows.test.mjs runs it.

/** The rows showing: a window of `visible` that follows the focus as a list scrolls (no scroll bar), `start` its first row
 *  (kept from the last time, so the list only moves when the focus leaves it), `more` how many are below it. */
export function dropRows<R>(entries: readonly R[], focused: number, lastStart: number, visible: number): { start: number; showing: R[]; more: number } {
  const room = Math.max(1, visible);
  let start = lastStart;
  if (focused >= 0 && focused < start) start = focused;
  if (focused >= start + room) start = focused - room + 1;
  start = Math.max(0, Math.min(start, entries.length - room));
  const showing = entries.slice(start, start + room);
  return { start, showing, more: Math.max(0, entries.length - start - showing.length) };
}

/** Core 4.0.0 (his 3.5.0 tour 4, "Still bugged": while it opens, day headings showed before their rows, over an empty box):
 *  the drop's list in drawing order, each heading carrying the order of the row under it, so the two arrive together (the
 *  opening's stagger reads `order`, core-activities.css). A heading is drawn above the first row of each run of one heading. */
export type DropItem<R> = { kind: "heading"; heading: string; row: R; order: number } | { kind: "row"; row: R; order: number };
export function dropItems<R>(showing: readonly R[], headingOf: (row: R) => string): DropItem<R>[] {
  const out: DropItem<R>[] = [];
  showing.forEach((row, order) => {
    const heading = headingOf(row);
    if (order === 0 || headingOf(showing[order - 1]) !== heading) out.push({ kind: "heading", heading, row, order });
    out.push({ kind: "row", row, order });
  });
  return out;
}
