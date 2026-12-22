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

/** The pill: follows the focused tab, gliding from wherever it stood when the focus moved. The tab itself can move
 *  while names fold, so its box is read on every frame and the glide lands exactly on it. */
export function glidePill(pill: HTMLElement, tab: HTMLElement, reduced: boolean, first: boolean) {
  const place = (left: number, width: number) => {
    pill.style.transform = `translate3d(${left}px, 0, 0)`;
    pill.style.width = `${width}px`;
    pill.style.top = `${tab.offsetTop}px`;
    pill.style.height = `${tab.offsetHeight}px`;
  };
  const target = () => ({ left: tab.offsetLeft, width: tab.offsetWidth });
  const from = { left: Number(pill.dataset.left ?? NaN), width: Number(pill.dataset.width ?? NaN) };
  let frame = 0;
  const start = performance.now();
  const step = (now: number) => {
    const to = target();
    const instant = reduced || first || !Number.isFinite(from.left);
    const elapsed = now - start;
    const left = instant ? to.left : glideAt(from.left, to.left, elapsed);
    const width = instant ? to.width : glideAt(from.width, to.width, elapsed);
    place(left, width);
    pill.dataset.left = String(left);
    pill.dataset.width = String(width);
    // Keep following the tab a little past the glide, while its name finishes folding open.
    if (elapsed < GLIDE_MS + 120) frame = requestAnimationFrame(step);
  };
  step(start);
  return () => cancelAnimationFrame(frame);
}
