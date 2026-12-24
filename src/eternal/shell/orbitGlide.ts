// Core 2.2.0 (2.1.0 tour: "Library tab scroll and Orbit tab scroll animations are different"): Orbit moves like the
// Library's tabs. One smoked-glass pill glides from the tab you leave to the tab you land on, and the row scrolls,
// both over 300 ms on Core's ease-out, cubic-bezier(.16, 1, .3, 1), the curve the Library's names fold on
// (shell.css). Names fold with the same curve (orbit.css). Reduced motion: the pill and the row jump.

// 3.1.0 (3.0.0 tour M3, board Tour30Motion): the glide is the motion set's travel speed, 320 ms (look/motion.ts DUR.move).
export const GLIDE_MS = 320;

/** cubic-bezier(x1, y1, x2, y2) as a function of time 0..1 (Newton steps, then bisection). */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a1: number, a2: number, t: number) => ((1 - 3 * a2 + 3 * a1) * t + (3 * a2 - 6 * a1)) * t * t + 3 * a1 * t;
  const slope = (a1: number, a2: number, t: number) => 3 * (1 - 3 * a2 + 3 * a1) * t * t + 2 * (3 * a2 - 6 * a1) * t + 3 * a1;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const d = slope(x1, x2, t);
      if (Math.abs(d) < 1e-6) break;
      t -= (at(x1, x2, t) - x) / d;
    }
    if (t < 0 || t > 1 || Math.abs(at(x1, x2, t) - x) > 1e-4) {
      let lo = 0, hi = 1;
      t = x;
      for (let i = 0; i < 30; i++) { if (at(x1, x2, t) < x) lo = t; else hi = t; t = (lo + hi) / 2; }
    }
    return at(y1, y2, t);
  };
}
export const coreEase = bezier(.16, 1, .3, 1);

/** Where a glide stands at `elapsed` ms, from `from` toward a target that may itself move while it runs. */
export function glideAt(from: number, to: number, elapsed: number, duration = GLIDE_MS) {
  return from + (to - from) * coreEase(Math.min(1, Math.max(0, elapsed / duration)));
}

type Run = { from: number; to: number; start: number; frame: number };
const scrolls = new WeakMap<HTMLElement, Run>();

/** Scrolls a row to `left` over 300 ms; a new target while it runs carries on from where the row is. */
export function glideScroll(row: HTMLElement, left: number, reduced: boolean) {
  const running = scrolls.get(row);
  if (reduced) {
    if (running) cancelAnimationFrame(running.frame);
    scrolls.delete(row);
    row.scrollLeft = left;
    return;
  }
  if (running) {
    if (Math.abs(running.to - left) < 1) return;
    cancelAnimationFrame(running.frame);
  } else if (Math.abs(row.scrollLeft - left) < 1) return;
  const run: Run = { from: row.scrollLeft, to: left, start: performance.now(), frame: 0 };
  const step = (now: number) => {
    const elapsed = now - run.start;
    row.scrollLeft = glideAt(run.from, run.to, elapsed);
    if (elapsed < GLIDE_MS) run.frame = requestAnimationFrame(step);
    else scrolls.delete(row);
  };
  run.frame = requestAnimationFrame(step);
  scrolls.set(row, run);
}

// ---- 3.0.0 (M3): the pill and the tabs move on the compositor ------------------------------------------------------
// Before 3.0.0 the pill was moved by a per-frame loop that read offsetLeft and wrote width/height on a blurred surface
// (a forced layout and a re-blur every frame), and the names folded by animating grid columns (layout every frame).
// Now a name opens or folds at once in layout, and everything you see move is transform only:
// - each tab slides from where it was drawn to its new place (FLIP, on the individual `translate` property, so it
//   composes with the transform motion/react uses for Orbit's entrance);
// - the pill is placed once at the target's size and glides there with translate + scaleX from where it stood;
// - the name you leave keeps drawing while it fades (data-core-leaving), so it never cuts.
// A new press while a move runs starts the next move from where things are drawn now.
//
// 3.1.0 (3.0.0 tour M1, M2, M3; board Tour30Motion):
// - M1: "placed" is an attribute that is there or isn't (data-placed). 3.0.0 set it to "" and read it back with `!`, and
//   `!""` is true, so every move counted as the first one and nothing ever glided (his log: 98 Orbit opens, no move). The
//   first placement is decided here now, not by each caller.
// - M2: a tab with no size (Orbit's dialog not open yet) is never a place for the pill: nothing is written and the pill
//   stays unplaced, so the first real placement comes once the row has its size (the callers' ResizeObserver), and the
//   pill shows only once it has been placed (CSS: [data-ready][data-placed]). No 0x0 first frame, no line in the corner.
// - M3: the pill glides 320 ms on the spring curve and stretches up to 1.15x toward the tab it's heading for; the
//   crimson line is its own element, follows the pill's centre 40 ms later on the pop curve and lands with a small
//   overshoot. Both are transform only and pick up from where they're drawn when a press interrupts them.

const EASE_OUT = "cubic-bezier(.16, 1, .3, 1)";
const EASE_SPRING = "cubic-bezier(.3, 1.25, .5, 1)"; // --core-ease-spring
const EASE_POP = "cubic-bezier(.34, 1.5, .64, 1)"; // --core-ease-pop
/** The pill's most stretch while it travels a full tab or more (board Tour30Motion: up to 1.15x, near 40%). */
export const PILL_STRETCH = 1.15;
/** The line trails the pill by this much, and takes this long to land. */
export const LINE_LAG_MS = 40;
export const LINE_MS = 360;

/** M4: a [motion] line for the move (look/motionTrace.ts). Loaded on use, so node's tests of this file stay free of the app. */
function trace(kind: "orbit" | "tab", what: "open" | "move", el: Element) {
  void import("../look/motionTrace").then(({ traceMove }) => traceMove(kind, { what, el })).catch(() => {});
}
/** M2: one line per first placement, so his log shows where the pill went when the bar opened. */
function notePlaced(kind: "orbit" | "tab", tab: HTMLElement, left: number, width: number) {
  const name = (tab.dataset.sectionId ?? tab.id ?? "").slice(0, 40);
  void import("../../api").then(({ api }) => api.log("info",
    `[core:${kind === "orbit" ? "orbit" : "tabs"}] pill placed x=${Math.round(left)} w=${Math.round(width)}${name ? ` tab=${name}` : ""}`)).catch(() => {});
}
const lastX = new WeakMap<HTMLElement, number>();
const slides = new WeakMap<HTMLElement, Animation>();
const pillMoves = new WeakMap<HTMLElement, Animation>();
const lineMoves = new WeakMap<HTMLElement, Animation>();
const lastTab = new WeakMap<HTMLElement, HTMLElement>();
const leaving = new WeakMap<HTMLElement, number>();

/** The x a running slide adds right now (from the `translate` the browser draws), 0 when none. */
function drawnShift(el: HTMLElement): number {
  if (!slides.get(el)) return 0;
  const value = getComputedStyle(el).translate;
  const x = parseFloat(value);
  return Number.isFinite(x) ? x : 0;
}

/** The pure part of a FLIP: how far a tab must start from its new place so it looks where it was drawn. */
export function flipShift(oldLayoutX: number | undefined, drawn: number, newLayoutX: number): number {
  if (oldLayoutX === undefined) return 0;
  const shift = oldLayoutX + drawn - newLayoutX;
  return Math.abs(shift) < .5 ? 0 : shift;
}

/** The pill and its line are drawn by the bar itself, not tabs: they never slide with the row. */
const isGlideLayer = (el: HTMLElement) => el.hasAttribute("data-core-glide-line") || el.hasAttribute("data-core-glide-pill");

/** Slides every tab in `row` (but `skip`) from where it was drawn to where layout now puts it. */
export function flipRow(row: HTMLElement, skip: Element | null, reduced: boolean, record = false) {
  for (const child of Array.from(row.children) as HTMLElement[]) {
    if (child === skip || isGlideLayer(child)) continue;
    const now = child.offsetLeft;
    const shift = reduced || record ? 0 : flipShift(lastX.get(child), drawnShift(child), now);
    lastX.set(child, now);
    if (!shift) { if (reduced || record) { slides.get(child)?.cancel(); slides.delete(child); } continue; }
    slides.get(child)?.cancel();
    const animation = child.animate([{ translate: `${shift}px 0` }, { translate: "0 0" }], { duration: GLIDE_MS, easing: EASE_OUT });
    slides.set(child, animation);
    animation.onfinish = () => { if (slides.get(child) === animation) slides.delete(child); };
  }
}

type Span = { left: number; width: number };
type Box = Span & { top: number; height: number };

/** Where the pill is drawn now: its left (px, in the row) and its drawn width. */
function drawnPill(pill: HTMLElement): Span | null {
  const left = Number(pill.dataset.left ?? NaN);
  const width = Number(pill.dataset.width ?? NaN);
  if (!Number.isFinite(left) || !Number.isFinite(width)) return null;
  if (!pillMoves.get(pill)) return { left, width };
  const m = new DOMMatrixReadOnly(getComputedStyle(pill).transform);
  return { left: m.e, width: width * m.a };
}
/** Where the line's centre is drawn now (px, in the row). */
function drawnLine(line: HTMLElement): number | null {
  const x = Number(line.dataset.x ?? NaN);
  if (!Number.isFinite(x)) return null;
  if (!lineMoves.get(line)) return x;
  const drawn = parseFloat(getComputedStyle(line).translate);
  return Number.isFinite(drawn) ? drawn : x;
}

/** The pure part of the glide: the pill's frames from where it's drawn to the tab's box. It leaves at its old size,
 *  stretches toward the new tab (most at 40% of the way, up to PILL_STRETCH for a move of a tab's width or more) and lands
 *  at the new size; the spring curve carries it a touch past and back. */
export function pillFrames(from: Span, to: Span): Keyframe[] {
  const travel = to.left + to.width / 2 - (from.left + from.width / 2);
  const stretch = 1 + (PILL_STRETCH - 1) * Math.min(1, Math.abs(travel) / Math.max(1, to.width));
  const midWidth = (from.width + (to.width - from.width) * .4) * stretch;
  const midLeft = from.left + from.width / 2 + travel * .45 - midWidth / 2;
  const frame = (left: number, width: number, offset: number): Keyframe =>
    ({ transform: `translate3d(${left}px, 0, 0) scaleX(${width / to.width})`, offset });
  return [frame(from.left, from.width, 0), frame(midLeft, midWidth, .4), frame(to.left, to.width, 1)];
}

/** The bar's line, drawn as its own element right after the pill (so the pill's stretch never smears it). */
function lineOf(pill: HTMLElement): HTMLElement | null {
  const next = pill.nextElementSibling as HTMLElement | null;
  return next && next.hasAttribute("data-core-glide-line") ? next : null;
}

function boxOf(tab: HTMLElement): Box {
  return { left: tab.offsetLeft, top: tab.offsetTop, width: tab.offsetWidth, height: tab.offsetHeight };
}

/** M2: true when the tab has a size and the pill isn't on it (not placed yet, or the row's layout moved under it). The
 *  callers' ResizeObserver asks this, so a resize that changes nothing (each observer's first report) leaves a running
 *  glide alone, and the one that gives Orbit its size places the pill. */
export function pillOff(pill: HTMLElement, tab: HTMLElement): boolean {
  const box = boxOf(tab);
  if (!(box.width > 0 && box.height > 0)) return false;
  if (pill.dataset.placed === undefined) return true;
  const was = (key: "left" | "width" | "top" | "height") => Number(pill.dataset[key] ?? NaN);
  return !(Math.abs(was("left") - box.left) < .5 && Math.abs(was("width") - box.width) < .5
    && Math.abs(was("top") - box.top) < .5 && Math.abs(was("height") - box.height) < .5);
}

/** The pill: placed at the tab's size, gliding from wherever it was drawn when the focus moved. The layout is written
 *  once per move and the frames in between are the compositor's. The row's other tabs slide (flipRow), and the line
 *  follows. `placed` is false when the tab has no size yet (nothing was written); `first` is the bar's first placement. */
export function glidePill(pill: HTMLElement, tab: HTMLElement, reduced: boolean, kind: "orbit" | "tab" = "orbit"): { placed: boolean; first: boolean } {
  const first = pill.dataset.placed === undefined;
  const box = boxOf(tab);
  if (!(box.width > 0 && box.height > 0)) return { placed: false, first };
  const row = pill.parentElement;
  const line = lineOf(pill);
  const instant = reduced || first;
  const from = instant ? null : drawnPill(pill);
  const lineFrom = instant || !line ? null : drawnLine(line);
  if (row) flipRow(row, pill, reduced, first);
  // The name you leave keeps drawing while it fades out, over the tabs sliding in (no cut).
  const previous = lastTab.get(pill);
  if (previous && previous !== tab && !instant) {
    window.clearTimeout(leaving.get(previous));
    previous.setAttribute("data-core-leaving", "");
    leaving.set(previous, window.setTimeout(() => previous.removeAttribute("data-core-leaving"), GLIDE_MS));
  }
  tab.removeAttribute("data-core-leaving");
  lastTab.set(pill, tab);
  const { left, width, top, height } = box;
  pill.style.width = `${width}px`;
  pill.style.top = `${top}px`;
  pill.style.height = `${height}px`;
  pill.style.transformOrigin = "0 0";
  pill.style.transform = `translate3d(${left}px, 0, 0)`;
  pill.dataset.left = String(left);
  pill.dataset.width = String(width);
  pill.dataset.top = String(top);
  pill.dataset.height = String(height);
  pill.dataset.placed = "";
  pillMoves.get(pill)?.cancel();
  pillMoves.delete(pill);
  let moved = false;
  if (from && (Math.abs(from.left - left) > .5 || Math.abs(from.width - width) > .5)) {
    const animation = pill.animate(pillFrames(from, { left, width }), { duration: GLIDE_MS, easing: EASE_SPRING });
    pillMoves.set(pill, animation);
    animation.onfinish = () => { if (pillMoves.get(pill) === animation) pillMoves.delete(pill); };
    moved = true;
  }
  if (line) {
    const centre = left + width / 2;
    line.style.top = `${top + height}px`;
    // The individual translate, so the CSS draw-in (scale) grows from the line's own centre.
    line.style.translate = `${centre}px 0`;
    line.dataset.x = String(centre);
    line.dataset.placed = "";
    lineMoves.get(line)?.cancel();
    lineMoves.delete(line);
    if (lineFrom !== null && Math.abs(lineFrom - centre) > .5) {
      // It waits where it was for 40 ms (fill backwards), then lands past the pill's centre and settles back.
      const animation = line.animate([{ translate: `${lineFrom}px 0` }, { translate: `${centre}px 0` }],
        { duration: LINE_MS, delay: LINE_LAG_MS, easing: EASE_POP, fill: "backwards" });
      lineMoves.set(line, animation);
      animation.onfinish = () => { if (lineMoves.get(line) === animation) lineMoves.delete(line); };
      moved = true;
    }
  }
  if (moved) trace(kind, "move", row ?? pill);
  else if (first && !reduced && kind === "orbit") trace(kind, "open", row ?? pill); // Orbit's tabs arriving
  if (first) notePlaced(kind, tab, left, width);
  return { placed: true, first };
}
