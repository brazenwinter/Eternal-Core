// Helpers for drawing a pad to its real size (Core 2.1.0): outlines measured in millimetres, smoothed with a
// Catmull-Rom curve through every point, and placed in the drawings' 640 × 360 box. Ported from the T20Control
// board's pads.py, whose proportions were checked against the real pads.

export type Point = readonly [number, number];

const n = (value: number) => Number(value.toFixed(2));

/** A smooth path through every point (Catmull-Rom as cubic Béziers; `t` 0.5 as on the board). */
export function smooth(points: readonly Point[], closed = true, t = 0.5): string {
  const count = points.length;
  if (count < 2) return "";
  let d = `M${n(points[0][0])} ${n(points[0][1])}`;
  const last = closed ? count : count - 1;
  for (let i = 0; i < last; i++) {
    const p0 = closed || i > 0 ? points[(i - 1 + count) % count] : points[i];
    const p1 = points[i];
    const p2 = points[(i + 1) % count];
    const p3 = closed || i + 2 < count ? points[(i + 2) % count] : p2;
    const c1: Point = [p1[0] + (p2[0] - p0[0]) * t / 3, p1[1] + (p2[1] - p0[1]) * t / 3];
    const c2: Point = [p2[0] - (p3[0] - p1[0]) * t / 3, p2[1] - (p3[1] - p1[1]) * t / 3];
    d += ` C${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(p2[0])} ${n(p2[1])}`;
  }
  return closed ? `${d} Z` : d;
}

/** The right half of an outline, from the top centre clockwise to the bottom centre (x ≥ 0), made whole. */
export function mirror(half: readonly Point[]): Point[] {
  const left = half.slice(1, -1).reverse().map(([x, y]) => [-x, y] as Point);
  return [...half, ...left];
}

/** Places a pad `width` × `height` mm in the 640 × 360 box at `scale` px per mm, centred; `x` is measured from the
 *  pad's centre line, `y` from its top. */
export function frame(width: number, height: number, scale: number, nudge = 0) {
  const left = (640 - width * scale) / 2 + (width / 2) * scale;
  const top = (360 - height * scale) / 2 + nudge;
  const x = (mm: number) => n(left + mm * scale);
  const y = (mm: number) => n(top + mm * scale);
  const s = (mm: number) => n(mm * scale);
  const at = (points: readonly Point[]): Point[] => points.map(([px, py]) => [x(px), y(py)] as Point);
  return { x, y, s, at };
}

/** A straight-edged shape through the points, in the box already. */
export function polygon(points: readonly Point[]): string {
  return points.map(([x, y], i) => `${i ? "L" : "M"}${n(x)} ${n(y)}`).join(" ") + " Z";
}
