// Core 3.5.0 (3.4.0 tour note 15, "empty bottom" on the Store): Featured sizes its deal and shelf tiles from the room it has,
// counting a fixed 5.4rem per shelf for everything that isn't a tile. The headings, the rail's padding and the gaps came to
// more than that on his TV, so the second shelf lost 15 to 20 units under the foot. Now the page measures what each shelf
// really takes besides its tiles, headings included, and sizes the tiles with that. Pure, so node tests load it.

/** What one shelf takes besides its tiles, in px: from the deal's top to the last drawn shelf's foot, less the deal and the
 *  tiles, shared by the shelves. Null when nothing measurable is drawn yet (the CSS keeps its 5.4rem until then). */
export function shelfOverhead(drawn: { dealTop: number; dealHeight: number; lastBottom: number; tileHeight: number; shelves: number }): number | null {
  const { dealTop, dealHeight, lastBottom, tileHeight, shelves } = drawn;
  if (!(shelves > 0) || !(tileHeight > 0) || !(dealHeight > 0) || !(lastBottom > dealTop)) return null;
  const extra = (lastBottom - dealTop - dealHeight - tileHeight * shelves) / shelves;
  return extra > 0 && extra < 400 ? Math.round(extra) : null;
}
