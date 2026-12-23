// Core 2.2.0 (2.1.0 tour: "Library tab scroll and Orbit tab scroll animations are different"): Orbit moves like the
// Library's tabs. One smoked-glass pill glides from the tab you leave to the tab you land on, and the row scrolls,
// both over 300 ms on Core's ease-out, cubic-bezier(.16, 1, .3, 1), the curve the Library's names fold on
// (shell.css). Names fold with the same curve (orbit.css). Reduced motion: the pill and the row jump.

export const GLIDE_MS = 300;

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

const EASE_OUT = "cubic-bezier(.16, 1, .3, 1)";

/** M4: a [motion] line for the move (look/motionTrace.ts). Loaded on use, so node's tests of this file stay free of the app. */
function trace(kind: "orbit" | "tab", what: "open" | "move", el: Element) {
  void import("../look/motionTrace").then(({ traceMove }) => traceMove(kind, { what, el })).catch(() => {});
}
const lastX = new WeakMap<HTMLElement, number>();
const slides = new WeakMap<HTMLElement, Animation>();
const pillMoves = new WeakMap<HTMLElement, Animation>();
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

/** Slides every tab in `row` (but `skip`) from where it was drawn to where layout now puts it. */
export function flipRow(row: HTMLElement, skip: Element | null, reduced: boolean, record = false) {
  for (const child of Array.from(row.children) as HTMLElement[]) {
    if (child === skip) continue;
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

/** Where the pill is drawn now: its left (px, in the row) and its drawn width. */
function drawnPill(pill: HTMLElement): { left: number; width: number } | null {
  const left = Number(pill.dataset.left ?? NaN);
  const width = Number(pill.dataset.width ?? NaN);
  if (!Number.isFinite(left) || !Number.isFinite(width)) return null;
  if (!pillMoves.get(pill)) return { left, width };
  const m = new DOMMatrixReadOnly(getComputedStyle(pill).transform);
  return { left: m.e, width: width * m.a };
}

/** The pill: placed once at the tab's size, gliding from wherever it was drawn when the focus moved. The layout is
 *  written once per move and the frames in between are the compositor's. The row's other tabs slide (flipRow). */
export function glidePill(pill: HTMLElement, tab: HTMLElement, reduced: boolean, first: boolean, kind: "orbit" | "tab" = "orbit") {
  const row = pill.parentElement;
  const instant = reduced || first;
  const from = instant ? null : drawnPill(pill);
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
  const left = tab.offsetLeft, width = tab.offsetWidth;
  pill.style.width = `${width}px`;
  pill.style.top = `${tab.offsetTop}px`;
  pill.style.height = `${tab.offsetHeight}px`;
  pill.style.transformOrigin = "0 0";
  pill.style.transform = `translate3d(${left}px, 0, 0)`;
  pill.dataset.left = String(left);
  pill.dataset.width = String(width);
  pillMoves.get(pill)?.cancel();
  pillMoves.delete(pill);
  if (from && width > 0 && (Math.abs(from.left - left) > .5 || Math.abs(from.width - width) > .5)) {
    const animation = pill.animate([
      { transform: `translate3d(${from.left}px, 0, 0) scaleX(${from.width / width})` },
      { transform: `translate3d(${left}px, 0, 0) scaleX(1)` },
    ], { duration: GLIDE_MS, easing: EASE_OUT });
    pillMoves.set(pill, animation);
    animation.onfinish = () => { if (pillMoves.get(pill) === animation) pillMoves.delete(pill); };
    trace(kind, "move", row ?? pill);
  } else if (first && !reduced && kind === "orbit") trace(kind, "open", row ?? pill); // Orbit's tabs arriving
  return () => {};
}
