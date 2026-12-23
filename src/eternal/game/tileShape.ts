// Core 2.4.0 (2.3.0 tour): a tile takes the shape of the art it shows. Pure.

/** The tile's shape: the predicted one (portrait for clean art, the console's box otherwise), or the picture's own once it
 *  has loaded and differs by more than 6% (where the picture would otherwise sit in blurred bars). */
export function shapeOf(predicted: number, seen: number | undefined): number {
  return seen && Math.max(seen / predicted, predicted / seen) > 1.06 ? seen : predicted;
}
