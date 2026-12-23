// The Moon (signed off 19 Dec 2026, Moon.dc.html; it replaces the focus lean): the ball on the top bar orb's ring
// follows every focus move in the D-pad's direction, always in front of the ring and the orb. Right and Left
// glide to the ring's right or left end, Down runs along the front of the ring toward its lowest point, Up hops
// over the top of the orb, and it settles with a small bounce.
//
// 2.5.0 (T24Logo): the same 32 px at rest; four big moments (coreMoment, below).
// 1.4.0, the calmer logo (T13Logo): no trail of ghosts and no dark disc round the ball (CoreOrb.tsx); the ball
// sways once along the front of the ring when the orb appears, then rests where it is until you move. Comet
// touches are sparing: Play always sends one from the heart into the game, and landing on a new row sends one at
// most every 30 seconds.
//
// Web Animations on transforms only, one element per piece; nothing runs while the animations rest (a game in
// front, a video, the window hidden: hold.ts), with reduced motion, or when the top bar orb isn't the orb.
import { coreMarksOn } from "./marks";
import { animationsHeld, useCoreHold } from "./hold";
import { ORB, orbRingPoint } from "./geometry";
import { useStore } from "../../store";
import "./moon.css";

type Point = { x: number; y: number };
type Direction = "up" | "down" | "left" | "right";

const HOME: Point = { x: ORB.ball.cx, y: ORB.ball.cy };
const TOP: Point = { x: 128, y: 30 };
const HOP_LEFT: Point = { x: 62, y: 44 };
const HOP_RIGHT: Point = { x: 196, y: 44 };
const EASE = "cubic-bezier(.45, 0, .25, 1)";
/** How long after the orb appears the moon sways, once. */
const SWAY_AFTER = 6000;
const SWAY_MS = 8000;
/** The front arc the one sway covers, from the right end (0°) toward the left (180°). */
const SWAY_REACH = 120;
/** At most one row spark in this long. */
const ROW_SPARK_GAP_MS = 30_000;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let svg: SVGSVGElement | null = null;
let enabled = false;
let swayTimer = 0;
let sway: Animation[] = [];
let moves: Animation[] = [];
/** The one sway has played since the orb appeared. */
let swayed = false;
let lastRowSpark = -Infinity;

const arc = (from: number, to: number, step = 15): Point[] => {
  const points: Point[] = [];
  const count = Math.max(1, Math.ceil(Math.abs(to - from) / step));
  for (let i = 0; i <= count; i++) points.push(orbRingPoint(from + (to - from) * i / count));
  return points;
};
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const offset = (point: Point) => `translate(${(point.x - HOME.x).toFixed(2)}px, ${(point.y - HOME.y).toFixed(2)}px)`;

function parts() {
  if (!svg?.isConnected) return null;
  const ball = svg.querySelector<SVGGElement>(".co-ball-move");
  const body = svg.querySelector<SVGGElement>(".co-ball-body");
  return ball && body ? { ball, body } : null;
}

/** Where an element of the moon is now, in the orb's units. */
function placeOf(element: Element): Point {
  const transform = getComputedStyle(element).transform;
  if (!transform || transform === "none") return { ...HOME };
  const matrix = new DOMMatrixReadOnly(transform);
  return { x: HOME.x + matrix.e, y: HOME.y + matrix.f };
}

/** The point on the front of the ring nearest to `point`, as an angle (0° right, 90° front, 180° left). */
function angleOf(point: Point): number {
  let best = 0, nearest = Infinity;
  for (let angle = 0; angle <= 180; angle += 5) {
    const gap = distance(orbRingPoint(angle), point);
    if (gap < nearest) { nearest = gap; best = angle; }
  }
  return best;
}
const onTop = (point: Point) => point.y < 80;

function stopSway() {
  window.clearTimeout(swayTimer);
  swayTimer = 0;
  sway.forEach((animation) => animation.cancel());
  sway = [];
  svg?.removeAttribute("data-swaying");
}

function idle() {
  return !enabled || !svg || reducedMotion() || animationsHeld() || !coreMarksOn();
}

/** The path for one move, from where the moon is now. */
function pathFor(direction: Direction, from: Point): Point[] {
  const top = onTop(from);
  const at = top ? 0 : angleOf(from);
  switch (direction) {
    case "right": return top ? [from, HOP_RIGHT, orbRingPoint(0)] : [from, ...arc(at, 0).slice(1)];
    case "left": return top ? [from, HOP_LEFT, orbRingPoint(180)] : [from, ...arc(at, 180).slice(1)];
    case "down": return top ? [from, HOP_RIGHT, ...arc(0, 90)] : [from, ...arc(at, 90).slice(1)];
    case "up":
      if (top) return [from];
      return at <= 90 ? [from, ...arc(at, 0).slice(1), HOP_RIGHT, TOP] : [from, ...arc(at, 180).slice(1), HOP_LEFT, TOP];
  }
}

function keyframes(points: Point[]): Keyframe[] {
  const lengths = points.slice(1).map((point, i) => distance(points[i], point));
  const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
  let run = 0;
  return points.map((point, i) => {
    if (i > 0) run += lengths[i - 1];
    return { transform: offset(point), offset: i === points.length - 1 ? 1 : run / total };
  });
}

function bounce(body: Element) {
  body.animate([{ scale: "1" }, { scale: "1.35", offset: .4 }, { scale: "1" }], { duration: 260, easing: "ease-out" });
}

/** A focus move: the moon goes the D-pad's way, and stays where it lands. */
export function moonMove(direction: Direction) {
  if (idle()) return;
  const found = parts();
  if (!found) return;
  const { ball, body } = found;
  const from = placeOf(ball);
  stopSway();
  swayed = true;
  moves.forEach((animation) => animation.cancel());
  moves = [];
  const path = pathFor(direction, from);
  const length = path.slice(1).reduce((sum, point, i) => sum + distance(path[i], point), 0);
  if (length < 4) {
    // Already there (Right at the right end, Up on top): it stays, with the settle bounce.
    ball.style.transform = offset(from);
    bounce(body);
    return;
  }
  const duration = Math.min(650, 300 + length * 1.1);
  const main = ball.animate(keyframes(path), { duration, easing: EASE, fill: "forwards" });
  moves.push(main);
  main.finished.then(() => bounce(body), () => {});
}

function scheduleSway() {
  window.clearTimeout(swayTimer);
  if (swayed) return;
  swayTimer = window.setTimeout(startSway, SWAY_AFTER);
}

/** Once, when the orb appears: along the front of the ring and back to the right end, eased, then still. */
function startSway() {
  swayTimer = 0;
  if (idle() || swayed) return;
  const found = parts();
  if (!found) return;
  const { ball } = found;
  const from = placeOf(ball);
  // Only from home (the right end); anywhere else it simply stays where it is.
  if (distance(from, orbRingPoint(0)) > 4) { swayed = true; return; }
  swayed = true;
  moves.forEach((animation) => animation.cancel());
  moves = [];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const frames: Keyframe[] = [{ transform: offset(orbRingPoint(0)), offset: 0 }, { transform: offset(orbRingPoint(0)), offset: .1 }];
  const steps = 10;
  for (let i = 1; i <= steps; i++) frames.push({ transform: offset(orbRingPoint(SWAY_REACH * smooth(i / steps))), offset: .1 + .38 * i / steps });
  for (let i = 1; i <= steps; i++) frames.push({ transform: offset(orbRingPoint(SWAY_REACH - SWAY_REACH * smooth(i / steps))), offset: .48 + .44 * i / steps });
  frames.push({ transform: offset(orbRingPoint(0)), offset: 1 });
  const once = ball.animate(frames, { duration: SWAY_MS, iterations: 1, easing: "linear" });
  sway = [once];
  svg!.setAttribute("data-swaying", "");
  once.finished.then(() => { sway = []; svg?.removeAttribute("data-swaying"); }, () => {});
}

/** Puts the moon home at once (the orb became the keyhole, or motion stopped). */
function settleHome() {
  stopSway();
  moves.forEach((animation) => animation.cancel());
  moves = [];
  const found = parts();
  if (!found) return;
  found.ball.style.transform = "";
}

/** The top bar orb hands itself to the moon (null when it unmounts), and says whether it is the orb now. */
export function moonTarget(element: SVGSVGElement | null, active: boolean) {
  if (element !== svg) { stopSway(); moves = []; svg = element; }
  const was = enabled;
  enabled = !!element && active;
  if (!enabled) { settleHome(); swayed = false; }
  else if (!was) scheduleSway();
}

// ---- Comet touches ----------------------------------------------------------------------------------------

let layer: HTMLDivElement | null = null;
function cometLayer() {
  if (!layer || !layer.isConnected) {
    layer = document.createElement("div");
    layer.className = "core-comets";
    layer.setAttribute("aria-hidden", "true");
    document.body.append(layer);
  }
  return layer;
}

function centreOf(element: Element | null | undefined): Point | null {
  const rect = element?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) return null;
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** What has the focus on the page: the last marked item outside the top bar. */
function focusedItem(): Element | null {
  const marked = [...document.querySelectorAll(".app .is-focused")].filter((item) => !item.closest(".topbar") && centreOf(item));
  return marked.at(-1) ?? null;
}

/** 2.5.0 (T24Logo): a moment's sparks are three times today's (24, 15 and 9 px at 1080p) with a longer tail. */
export const SPARKS = { row: [8, 5, 3], moment: [24, 15, 9, 6, 4] } as const;

function sparkFly(from: Point, to: Point, big: boolean) {
  const host = cometLayer();
  const dx = to.x - from.x, dy = to.y - from.y;
  // A gentle arc: the spark rises a little before it falls on the target.
  const lift = Math.min(80, Math.hypot(dx, dy) * .18);
  const duration = Math.min(big ? 820 : 620, (big ? 420 : 320) + Math.hypot(dx, dy) * .25);
  const sizes = big ? SPARKS.moment : SPARKS.row;
  const sparks = sizes.map((size, i) => {
    const spark = document.createElement("span");
    spark.className = "core-spark";
    spark.style.width = spark.style.height = `${size / 16}rem`;
    spark.style.left = `${from.x}px`;
    spark.style.top = `${from.y}px`;
    host.append(spark);
    const animation = spark.animate([
      { transform: "translate(-50%, -50%)", opacity: 0 },
      { transform: `translate(calc(${dx * .5}px - 50%), calc(${dy * .5 - lift}px - 50%))`, opacity: 1, offset: .45 },
      { transform: `translate(calc(${dx}px - 50%), calc(${dy}px - 50%))`, opacity: 1, offset: .92 },
      { transform: `translate(calc(${dx}px - 50%), calc(${dy}px - 50%))`, opacity: 0 },
    ], { duration, delay: i * (big ? 70 : 60), easing: "cubic-bezier(.2, .6, .3, 1)", fill: "both" });
    animation.finished.finally(() => spark.remove()).catch(() => {});
    return animation;
  });
  sparks[0].finished.then(() => starAt(to, big), () => {});
}

function starAt(at: Point, big: boolean) {
  const star = document.createElement("span");
  star.className = "core-comet-star";
  star.style.left = `${at.x}px`;
  star.style.top = `${at.y}px`;
  cometLayer().append(star);
  const scale = big ? 1.9 : 1.1;
  star.animate([
    { transform: "translate(-50%, -50%) scale(0) rotate(0deg)", opacity: 1 },
    { transform: `translate(-50%, -50%) scale(${scale}) rotate(45deg)`, opacity: 1, offset: .32 },
    { transform: "translate(-50%, -50%) scale(0) rotate(90deg)", opacity: 0 },
  ], { duration: big ? 700 : 520, easing: "ease-out" }).finished.finally(() => star.remove()).catch(() => {});
}

function burstAt(at: Point) {
  const host = cometLayer();
  for (let i = 0; i < 5; i++) {
    const spark = document.createElement("span");
    spark.className = "core-spark";
    spark.style.width = spark.style.height = `${(i % 2 ? 3 : 5) / 16}rem`;
    spark.style.left = `${at.x}px`;
    spark.style.top = `${at.y}px`;
    host.append(spark);
    const angle = (i / 5) * Math.PI * 2 + .4;
    const reach = 18 + (i % 3) * 6;
    spark.animate([
      { transform: "translate(-50%, -50%)", opacity: 1 },
      { transform: `translate(calc(${Math.cos(angle) * reach}px - 50%), calc(${Math.sin(angle) * reach}px - 50%))`, opacity: 0 },
    ], { duration: 420, easing: "cubic-bezier(.2, .6, .3, 1)" }).finished.finally(() => spark.remove()).catch(() => {});
  }
}

function orbPart(selector: string): Point | null {
  return svg?.isConnected ? centreOf(svg.querySelector(selector)) : null;
}

/** Landing on a new row: a spark jumps from the moon to the game you land on (a burst at the orb when the
 *  page has no marked item to land on). 1.4.0: at most one every 30 seconds. */
function newRowSpark(before: Point | null) {
  if (idle() || performance.now() - lastRowSpark < ROW_SPARK_GAP_MS) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (idle()) return;
    const from = orbPart(".co-world");
    if (!from) return;
    const target = centreOf(focusedItem());
    if (target && before && Math.abs(target.y - before.y) < innerHeight * .1) return; // the same row
    lastRowSpark = performance.now();
    if (target) sparkFly(from, target, false);
    else burstAt(from);
  }));
}

/** Called by Aster's input (one hook in src/input.ts) for every move a screen took. */
export function coreNavigated(action: string, repeat = false) {
  if (action !== "up" && action !== "down" && action !== "left" && action !== "right") return;
  moonMove(action);
  if ((action === "up" || action === "down") && !repeat && !idle()) newRowSpark(centreOf(focusedItem()));
}

// ---- Moments (Core 2.5.0, 2.4.0 tour "The core logo animations are a bit too small to ever be noticed", board T24Logo,
// signed off) --------------------------------------------------------------------------------------------------------
// The orb keeps its 32 px at rest. For Play, a notice, Activities opening and Jarvis answering it grows about 1.6 times
// over half a second with a soft crimson glow and settles back over the next half; the ball leaves its place along a
// short arc on the front of the ring (always in view, never under the ring) and comes back; sparks three times today's
// size, with a longer tail, fly from the heart to where the moment lands (the game, the card, the drop's corner) and
// land as a star. No more often than today: these four events only, and never two within 1.2 s.

export type MomentKind = "play" | "notice" | "activities" | "jarvis";
export const MOMENT = { scale: 1.6, growMs: 500, settleMs: 500, arcDegrees: 70, gapMs: 1200 } as const;
let lastMoment = -Infinity;

/** The ball's short arc: along the front of the ring and back, from wherever it rests. Never from the top hop. */
function momentArc() {
  const found = parts();
  if (!found) return;
  const { ball, body } = found;
  const from = placeOf(ball);
  if (onTop(from)) return;
  stopSway();
  moves.forEach((animation) => animation.cancel());
  moves = [];
  const at = angleOf(from);
  const to = at + MOMENT.arcDegrees <= 180 ? at + MOMENT.arcDegrees : at - MOMENT.arcDegrees;
  const out = arc(at, to, 7);
  const path = [from, ...out.slice(1), ...out.slice(0, -1).reverse()];
  const total = MOMENT.growMs + MOMENT.settleMs;
  const animation = ball.animate(keyframes(path), { duration: total, easing: "cubic-bezier(.3, .6, .3, 1)", fill: "forwards" });
  moves.push(animation);
  animation.finished.then(() => bounce(body), () => {});
}

/** A big moment on the top bar orb. `target` is where its sparks land (an element or a point); none, no sparks. */
export function coreMoment(kind: MomentKind, target?: Element | Point | null) {
  if (idle() || !svg) return;
  const now = performance.now();
  if (now - lastMoment < MOMENT.gapMs) return;
  lastMoment = now;
  const head = (svg.closest(".accented-aster-logo-head") as HTMLElement | null) ?? svg;
  const rest = "drop-shadow(0 0 0 rgb(224 49 74 / 0)) drop-shadow(0 0 0 rgb(224 49 74 / 0))";
  const glow = "drop-shadow(0 0 .5rem rgb(224 49 74 / .9)) drop-shadow(0 0 1.25rem rgb(224 49 74 / .45))";
  const total = MOMENT.growMs + MOMENT.settleMs;
  head.animate([
    { transform: "scale(1)", filter: rest },
    { transform: `scale(${MOMENT.scale})`, filter: glow, offset: MOMENT.growMs / total },
    { transform: "scale(1)", filter: rest },
  ], { duration: total, easing: "cubic-bezier(.3, .6, .3, 1)", composite: "add" });
  head.setAttribute("data-moment", kind);
  window.setTimeout(() => head.removeAttribute("data-moment"), total);
  momentArc();
  if (!target) return;
  // The sparks leave as the orb nears its peak, from the heart.
  window.setTimeout(() => {
    if (idle()) return;
    const from = orbPart(".co-heart");
    const to = target instanceof Element ? centreOf(target) : target;
    if (from && to) sparkFly(from, to, true);
  }, MOMENT.growMs * .6);
}

/** Play: the moment, its sparks into the game you start. */
function launchComet() {
  coreMoment("play", centreOf(focusedItem()) ?? { x: innerWidth / 2, y: innerHeight / 2 });
}

export function watchMoon() {
  useCoreHold.subscribe(() => { if (animationsHeld()) { stopSway(); moves.forEach((animation) => animation.pause()); } else {
    moves.forEach((animation) => { if (animation.playState === "paused") animation.play(); });
    if (enabled && !swayTimer && !sway.length) scheduleSway();
  } });
  let launching = useStore.getState().launching?.id ?? null;
  useStore.subscribe((state) => {
    const id = state.launching?.id ?? null;
    if (id && id !== launching) launchComet();
    launching = id;
  });
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", () => { if (reducedMotion()) settleHome(); else scheduleSway(); });
  // 2.5.0: Jarvis answering is a moment (jarvis/home.ts keeps the last exchange); loaded late, it's no part of the shell.
  void import("../jarvis/home").then(({ useJarvisLast }) => {
    let at = useJarvisLast.getState().last?.at ?? 0;
    useJarvisLast.subscribe((state) => {
      const next = state.last?.at ?? 0;
      if (next && next !== at) coreMoment("jarvis", document.querySelector(".core-voice"));
      at = next;
    });
  }).catch(() => {});
}
