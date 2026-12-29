// Core 3.5.0 (tour note 30, board T34Highlight): the light follows each button's real edge. Every input of a traced pad
// (pads/art/*.ts, traced from his own photos) already has its exact outline; this reads those outlines and places them on
// a drawing or on one of his pictures, so crimson (where you are), white (a button you changed) and the pressed fill sit
// exactly on the button and never spill onto the one beside it. One arm of a D-pad can light by itself.
//
// Pure, with only erasable types, so node's test runner loads it as is (pads/outlines.test.mjs). Nothing here reads a
// picture: placing an outline on one uses only the measured spots the picture comes with.

/** A traced input's outline in its drawing's own units, and the box round it. */
export type Outline = { d: string; x0: number; y0: number; x1: number; y1: number };
/** Uniform scale and shift from a drawing's units to a picture's pixels. */
export type Fit = { s: number; tx: number; ty: number; rms: number; count: number };

type Art = { markup: string };

const cache = new WeakMap<Art, Record<string, Outline>>();

/** Every input's outline in a traced drawing (the first `in-shape` path of each `data-part` group). */
export function outlinesOf(art: Art): Record<string, Outline> {
  const known = cache.get(art);
  if (known) return known;
  const out: Record<string, Outline> = {};
  const groups = art.markup.split(/<g data-part="/).slice(1);
  for (const group of groups) {
    const id = group.slice(0, group.indexOf("\""));
    const d = group.match(/class="in-shape"[^>]*?\sd="([^"]+)"/)?.[1] ?? group.match(/\sd="([^"]+)"[^>]*?class="in-shape"/)?.[1];
    if (!id || !d || out[id]) continue;
    const box = pathBox(d);
    if (box) out[id] = { d, ...box };
  }
  cache.set(art, out);
  return out;
}

/** The box round a path (M L H V C S Q T A Z, absolute and relative). Curves count their control points, so the box is
 *  never smaller than the shape; an arc counts its whole circle, which is exact for the circles the drawings use. */
export function pathBox(d: string): { x0: number; y0: number; x1: number; y1: number } | null {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g);
  if (!tokens) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  let x = 0, y = 0, sx = 0, sy = 0, at = 0, command = "M";
  const num = () => Number(tokens[at++]);
  while (at < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[at])) command = tokens[at++];
    const rel = command === command.toLowerCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (command.toUpperCase()) {
      case "M": x = ox + num(); y = oy + num(); sx = x; sy = y; add(x, y); command = rel ? "l" : "L"; break;
      case "L": case "T": x = ox + num(); y = oy + num(); add(x, y); break;
      case "H": x = ox + num(); add(x, y); break;
      case "V": y = oy + num(); add(x, y); break;
      case "C": add(ox + num(), oy + num()); add(ox + num(), oy + num()); x = ox + num(); y = oy + num(); add(x, y); break;
      case "S": case "Q": add(ox + num(), oy + num()); x = ox + num(); y = oy + num(); add(x, y); break;
      case "A": {
        const rx = Math.abs(num()), ry = Math.abs(num()); at += 3;
        const px = x, py = y;
        x = ox + num(); y = oy + num();
        const mx = (px + x) / 2, my = (py + y) / 2;
        add(mx - rx, my - ry); add(mx + rx, my + ry); add(x, y);
        break;
      }
      case "Z": x = sx; y = sy; if (at < tokens.length && !/[a-zA-Z]/.test(tokens[at])) return null; break;
      default: return null;
    }
    if (command.toUpperCase() === "Z") continue;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

export const centre = (box: { x0: number; y0: number; x1: number; y1: number }): [number, number] => [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];

/** The best uniform scale and shift taking drawing points onto picture points (least squares, no turning). */
export function fitPoints(pairs: readonly (readonly [readonly [number, number], readonly [number, number]])[]): Fit | null {
  const count = pairs.length;
  if (count < 2) return null;
  let ax = 0, ay = 0, bx = 0, by = 0;
  for (const [[px, py], [qx, qy]] of pairs) { ax += px; ay += py; bx += qx; by += qy; }
  ax /= count; ay /= count; bx /= count; by /= count;
  let top = 0, bottom = 0;
  for (const [[px, py], [qx, qy]] of pairs) { top += (px - ax) * (qx - bx) + (py - ay) * (qy - by); bottom += (px - ax) ** 2 + (py - ay) ** 2; }
  if (bottom <= 0) return null;
  const s = top / bottom;
  if (!(s > 0)) return null;
  const tx = bx - s * ax, ty = by - s * ay;
  let sum = 0;
  for (const [[px, py], [qx, qy]] of pairs) sum += (s * px + tx - qx) ** 2 + (s * py + ty - qy) ** 2;
  return { s, tx, ty, rms: Math.sqrt(sum / count), count };
}

/** How a drawing's outlines sit on a picture: fitted on every input both have (the picture's measured spots against the
 *  outlines' centres). A fit worse than this share of the picture's longer side means the drawing wasn't traced from this
 *  picture, so each outline is then moved onto its own spot instead (same size, its centre on the spot). */
export const FIT_LIMIT = 0.03;

export type Placement = { fit: Fit; snap: boolean };

export function placeOn(outlines: Record<string, Outline>, spots: Record<string, readonly [number, number]>, long: number): Placement | null {
  const pairs: [[number, number], readonly [number, number]][] = [];
  for (const [id, outline] of Object.entries(outlines)) {
    const spot = spots[id];
    if (spot) pairs.push([centre(outline), spot]);
  }
  const fit = fitPoints(pairs);
  if (!fit) return null;
  return { fit, snap: fit.rms > FIT_LIMIT * long };
}

/** The SVG transform that puts one outline on the picture. */
export function transformFor(placement: Placement, outline: Outline, spot: readonly [number, number] | undefined): string {
  const { s, tx, ty } = placement.fit;
  if (placement.snap && spot) {
    const [cx, cy] = centre(outline);
    return `matrix(${r(s)} 0 0 ${r(s)} ${r(spot[0] - s * cx)} ${r(spot[1] - s * cy)})`;
  }
  return `matrix(${r(s)} 0 0 ${r(s)} ${r(tx)} ${r(ty)})`;
}

const r = (value: number) => Number(value.toFixed(3));

export type Arm = "up" | "down" | "left" | "right";
export const ARMS: readonly Arm[] = ["up", "down", "left", "right"];

/** One arm of a cross-shaped D-pad, as its own outline: the arm's real width is read off the cross (the points on its outer
 *  edge), and it runs from that edge to a point at the middle, as the board draws it. Null when the shape isn't a cross. */
export function armOf(dpad: Outline, arm: Arm): Outline | null {
  const points = pathPoints(dpad.d);
  const w = dpad.x1 - dpad.x0, h = dpad.y1 - dpad.y0;
  if (points.length < 8 || w <= 0 || h <= 0) return null;
  const [cx, cy] = centre(dpad);
  const near = (value: number, edge: number, size: number) => Math.abs(value - edge) <= size * 0.08;
  const span = (values: number[]) => values.length ? [Math.min(...values), Math.max(...values)] as const : null;
  const vertical = arm === "up" || arm === "down";
  const edge = arm === "up" ? dpad.y0 : arm === "down" ? dpad.y1 : arm === "left" ? dpad.x0 : dpad.x1;
  const along = span(points.filter(([px, py]) => vertical ? near(py, edge, h) : near(px, edge, w)).map(([px, py]) => vertical ? px : py));
  if (!along) return null;
  const [a0, a1] = along;
  const width = a1 - a0;
  // A cross's arm is clearly narrower than the whole pad; a round or square pad isn't a cross.
  if (width <= 0 || width > (vertical ? w : h) * 0.6) return null;
  const half = width / 2;
  const n = (value: number) => Number(value.toFixed(2));
  let d: string, box: { x0: number; y0: number; x1: number; y1: number };
  switch (arm) {
    case "up": d = `M${n(a0)} ${n(edge)}L${n(a1)} ${n(edge)}L${n(a1)} ${n(cy - half)}L${n(cx)} ${n(cy)}L${n(a0)} ${n(cy - half)}Z`;
      box = { x0: a0, y0: edge, x1: a1, y1: cy }; break;
    case "down": d = `M${n(a0)} ${n(edge)}L${n(a1)} ${n(edge)}L${n(a1)} ${n(cy + half)}L${n(cx)} ${n(cy)}L${n(a0)} ${n(cy + half)}Z`;
      box = { x0: a0, y0: cy, x1: a1, y1: edge }; break;
    case "left": d = `M${n(edge)} ${n(a0)}L${n(edge)} ${n(a1)}L${n(cx - half)} ${n(a1)}L${n(cx)} ${n(cy)}L${n(cx - half)} ${n(a0)}Z`;
      box = { x0: edge, y0: a0, x1: cx, y1: a1 }; break;
    default: d = `M${n(edge)} ${n(a0)}L${n(edge)} ${n(a1)}L${n(cx + half)} ${n(a1)}L${n(cx)} ${n(cy)}L${n(cx + half)} ${n(a0)}Z`;
      box = { x0: cx, y0: a0, x1: edge, y1: a1 };
  }
  return { d, ...box };
}

/** The end points of each segment of a path, absolute (control points left out). */
export function pathPoints(d: string): [number, number][] {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  const out: [number, number][] = [];
  let x = 0, y = 0, sx = 0, sy = 0, at = 0, command = "M";
  const num = () => Number(tokens[at++]);
  while (at < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[at])) command = tokens[at++];
    const rel = command === command.toLowerCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (command.toUpperCase()) {
      case "M": x = ox + num(); y = oy + num(); sx = x; sy = y; command = rel ? "l" : "L"; break;
      case "L": case "T": x = ox + num(); y = oy + num(); break;
      case "H": x = ox + num(); break;
      case "V": y = oy + num(); break;
      case "C": at += 4; x = ox + num(); y = oy + num(); break;
      case "S": case "Q": at += 2; x = ox + num(); y = oy + num(); break;
      case "A": at += 5; x = ox + num(); y = oy + num(); break;
      case "Z": x = sx; y = sy; if (at < tokens.length && !/[a-zA-Z]/.test(tokens[at])) return out; continue;
      default: return out;
    }
    out.push([x, y]);
  }
  return out;
}

/** How each control shows: where you are, a button you changed, pressed now, or (Check a controller) ticked off and the one
 *  to press next. Where you are wins over changed: they never mean the same thing. */
export type LightState = "focus" | "changed" | "pressed" | "ok" | "now";

export type Light = { control: string; part: string; arm: Arm | null; state: LightState };

/** The lights to draw, in paint order (changed under focus, pressed on top). `partsOf` gives the drawing's parts a control
 *  lights; a D-pad direction whose part is the whole D-pad lights only its own arm. */
export function lightsFor(partsOf: (control: string) => readonly string[], states: {
  focused?: string | null; changed?: Iterable<string>; pressed?: Iterable<string>; ok?: Iterable<string>; now?: string | null;
}): Light[] {
  const out: Light[] = [];
  const seen = new Set<string>();
  const push = (control: string, state: LightState) => {
    for (const part of partsOf(control)) {
      const arm = (ARMS as readonly string[]).includes(control) && /dpad/.test(part) ? control as Arm : null;
      const key = `${part}:${arm ?? ""}:${state}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ control, part, arm, state });
    }
  };
  const focused = states.focused ?? null;
  const focusParts = new Set(focused ? partsOf(focused).map((part) => `${part}:${(ARMS as readonly string[]).includes(focused) ? focused : ""}`) : []);
  for (const control of states.ok ?? []) push(control, "ok");
  for (const control of states.changed ?? []) {
    if (control === focused) continue;
    const arm = (ARMS as readonly string[]).includes(control) ? control : "";
    if (partsOf(control).every((part) => focusParts.has(`${part}:${arm}`) || focusParts.has(`${part}:`))) continue;
    push(control, "changed");
  }
  if (focused) push(focused, "focus");
  if (states.now) push(states.now, "now");
  for (const control of states.pressed ?? []) push(control, "pressed");
  return out;
}

/** The outline one light draws: the part's own, or one arm of the D-pad (the whole D-pad when it isn't a cross). */
export function outlineFor(outlines: Record<string, Outline>, light: Light): Outline | null {
  const outline = outlines[light.part];
  if (!outline) return null;
  return light.arm ? armOf(outline, light.arm) ?? outline : outline;
}
