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
