// Core 2.4.0 (2.3.0 tour, "Pages you left blank": PiP): where picture in picture sits, as pure rules (pipPlace.test.mjs).
// - The corner is kept apart for Home (Core in front) and in game, in the settings file (eternal.pipCorners), no longer in
//   the page's own storage, which a Steam sign-out could wipe.
// - It never covers the hint bar or an open panel (an Options sheet, a panel marked data-core-pip-avoid): over Core's page
//   it moves to the nearest free place: the same corner raised above the hint bar, the other side, then the other row.
// Leaf file: no imports.

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type Size = "small" | "medium" | "large";
export type Context = "home" | "game";
export type Box = { left: number; top: number; width: number; height: number };
export type Saved = { home?: Corner; game?: Corner } | null | undefined;

const CORNERS: Corner[] = ["bottom-right", "bottom-left", "top-left", "top-right"];
export const isCorner = (value: unknown): value is Corner => CORNERS.includes(value as Corner);

/** The corner for this context: its own, else the other context's (one he set before the split), else bottom right. */
export function cornerFor(context: Context, saved: Saved, legacy?: unknown): Corner {
  const own = saved?.[context];
  if (isCorner(own)) return own;
  const other = saved?.[context === "home" ? "game" : "home"];
  if (isCorner(other)) return other;
  return isCorner(legacy) ? legacy : "bottom-right";
}

/** The same sizes as Rust's corner_rect (pip.rs): a share of the screen's width, the picture's shape, a 1.25 % margin. */
const SHARE: Record<Size, number> = { small: .24, medium: .33, large: .45 };
export function cornerBox(corner: Corner, size: Size, aspect: number | undefined, view: { width: number; height: number }, lift = 0): Box {
  const shape = aspect && Number.isFinite(aspect) && aspect >= .3 && aspect <= 4 ? aspect : 16 / 9;
  let width = view.width * SHARE[size];
  let height = width / shape;
  const tallest = view.width * SHARE[size] * 9 / 16 * 1.25;
  if (height > tallest) { height = tallest; width = height * shape; }
  const margin = Math.round(view.width * .0125);
  const left = corner.endsWith("left") ? margin : view.width - margin - width;
  const top = corner.startsWith("top") ? margin : view.height - margin - height - lift;
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
}

const overlaps = (a: Box, b: Box) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
const flipSide = (corner: Corner): Corner => (corner.endsWith("left") ? corner.replace("left", "right") : corner.replace("right", "left")) as Corner;
const flipRow = (corner: Corner): Corner => (corner.startsWith("top") ? corner.replace("top", "bottom") : corner.replace("bottom", "top")) as Corner;

/** Where it should sit over Core's page with these in the way: null while its own corner is free (Rust places it then),
 *  else the first free place, in order: its corner lifted over the hint bar, the other side, the other row, the far
 *  corner. When nothing is free it stays in its corner (a panel the size of the screen leaves nowhere better). */
export function avoidBox(corner: Corner, size: Size, aspect: number | undefined, view: { width: number; height: number },
  obstacles: readonly Box[], hintBar?: Box | null): Box | null {
  const all = hintBar ? [...obstacles, hintBar] : [...obstacles];
  const own = cornerBox(corner, size, aspect, view);
  if (!all.some((box) => overlaps(own, box))) return null;
  const lift = hintBar && corner.startsWith("bottom") ? Math.max(0, view.height - hintBar.top) : 0;
  const tries: Box[] = [];
  if (lift) tries.push(cornerBox(corner, size, aspect, view, lift));
  for (const next of [flipSide(corner), flipRow(corner), flipRow(flipSide(corner))]) {
    const nextLift = hintBar && next.startsWith("bottom") ? Math.max(0, view.height - hintBar.top) : 0;
    tries.push(cornerBox(next, size, aspect, view, nextLift));
  }
  return tries.find((box) => !all.some((other) => overlaps(box, other))) ?? null;
}
