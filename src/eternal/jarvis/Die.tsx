// Core 2.1.0, Surprise me's die (Vonn's 2.0.0 tour, "dice are still poorly designed"; board T20Jarvis, the d6 his
// answer): one die, drawn properly, the same at rest, rolling and in the corner of the game it picks. A 2.5D cube in
// Core's charcoal glass: three faces meeting at a corner, a lit bevel along the top edges, a faint gloss on the top face,
// pips in the accent colour (lit from the top left), a thin accent rim along the bottom edges and a soft accent shadow.
// History: 1.3.0's flat icon while rolling and 1.4.0's platinum CSS cube at rest were two different dice; both gone.
import { useId, type CSSProperties } from "react";

const S3 = Math.sqrt(3) / 2;
type Point = [number, number];
/** Where each face's pips sit, in % of the face. */
const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]], 2: [[27, 27], [73, 73]], 3: [[25, 25], [50, 50], [75, 75]], 4: [[27, 27], [73, 27], [27, 73], [73, 73]],
  5: [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]], 6: [[27, 22], [73, 22], [27, 50], [73, 50], [27, 78], [73, 78]],
};

const s = 40;
const T: Point = [0, -s], UR: Point = [s * S3, -s / 2], LR: Point = [s * S3, s / 2], B: Point = [0, s], LL: Point = [-s * S3, s / 2], UL: Point = [-s * S3, -s / 2], C: Point = [0, 0];
const inset = (points: Point[], k = .9): Point[] => {
  const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length, cy = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  return points.map(([x, y]) => [cx + k * (x - cx), cy + k * (y - cy)]);
};
const poly = (points: Point[]) => points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
/** The affine map from the unit square onto a face (corner 0, along 1, along 3). */
const onto = (q: Point[]) => `matrix(${(q[1][0] - q[0][0]).toFixed(3)},${(q[1][1] - q[0][1]).toFixed(3)},${(q[3][0] - q[0][0]).toFixed(3)},${(q[3][1] - q[0][1]).toFixed(3)},${q[0][0].toFixed(3)},${q[0][1].toFixed(3)})`;
const TOP = inset([UL, T, UR, C]), LEFT = inset([UL, C, B, LL]), RIGHT = inset([C, UR, LR, B]);

/** Faces that can meet at one corner (top, left, right): never a face beside its opposite (1/6, 2/5, 3/4). */
export const DIE_REST: [number, number, number] = [5, 4, 1];
export const DIE_TUMBLE: [number, number, number][] = [[6, 2, 4], [3, 5, 6], [2, 6, 3], [4, 6, 5]];

export function Die({ faces = DIE_REST, size, className = "", style }: {
  faces?: [number, number, number]; size?: string; className?: string; style?: CSSProperties;
}) {
  const id = useId().replace(/:/g, "");
  const pips = (n: number) => PIPS[n].map(([x, y], i) => {
    const r = n === 1 ? .12 : .085;
    return <g key={i}>
      <circle cx={x / 100} cy={y / 100} r={r} fill={`url(#${id}p)`} />
      <circle cx={x / 100 - r * .32} cy={y / 100 - r * .32} r={r * .3} fill="#fff" opacity=".55" />
    </g>;
  });
  return <svg className={`core-die ${className}`} viewBox="-50 -52 100 112" aria-hidden="true" style={{ ...(size ? { width: size, height: `calc(${size} * 1.12)` } : {}), ...style }}>
    <defs>
      <linearGradient id={`${id}e`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4a4a54" /><stop offset="1" stopColor="#17171b" /></linearGradient>
      <linearGradient id={`${id}t`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3c3c45" /><stop offset="1" stopColor="#26262d" /></linearGradient>
      <linearGradient id={`${id}l`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#202026" /><stop offset="1" stopColor="#141418" /></linearGradient>
      <linearGradient id={`${id}r`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#131317" /><stop offset="1" stopColor="#09090b" /></linearGradient>
      <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".16" /><stop offset=".7" stopColor="#fff" stopOpacity="0" /></linearGradient>
      <radialGradient id={`${id}p`} cx=".38" cy=".34" r=".7">
        <stop offset="0" className="core-die-pip-light" /><stop offset=".55" className="core-die-pip-mid" /><stop offset="1" className="core-die-pip-dark" />
      </radialGradient>
      <radialGradient id={`${id}s`} cx=".5" cy=".5" r=".5"><stop offset="0" className="core-die-glow" stopOpacity=".32" /><stop offset="1" className="core-die-glow" stopOpacity="0" /></radialGradient>
    </defs>
    <ellipse className="core-die-shadow" cx="0" cy="50" rx="36" ry="6" fill={`url(#${id}s)`} />
    <g className="core-die-body">
      <polygon points={poly([T, UR, LR, B, LL, UL])} fill={`url(#${id}e)`} stroke={`url(#${id}e)`} strokeWidth="9" strokeLinejoin="round" />
      <polygon points={poly(LEFT)} fill={`url(#${id}l)`} stroke={`url(#${id}l)`} strokeWidth="4" strokeLinejoin="round" />
      <polygon points={poly(RIGHT)} fill={`url(#${id}r)`} stroke={`url(#${id}r)`} strokeWidth="4" strokeLinejoin="round" />
      <polygon points={poly(TOP)} fill={`url(#${id}t)`} stroke={`url(#${id}t)`} strokeWidth="4" strokeLinejoin="round" />
      <polygon points={poly(TOP)} fill={`url(#${id}g)`} />
      <polyline points={poly([TOP[0], TOP[3], TOP[2]])} fill="none" stroke="#fff" strokeOpacity=".28" strokeWidth="1.1" strokeLinejoin="round" />
      <polyline className="core-die-rim" points={poly([LL, B, LR])} fill="none" strokeOpacity=".55" strokeWidth="1.6" strokeLinejoin="round" />
      <g transform={onto(TOP)}>{pips(faces[0])}</g>
      <g transform={onto(LEFT)}>{pips(faces[1])}</g>
      <g transform={onto(RIGHT)}>{pips(faces[2])}</g>
    </g>
  </svg>;
}
