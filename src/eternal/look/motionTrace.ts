// Core 3.0.0 (review item M4): the [motion] probe. CI has no screen, so Core measures its own moves on his PC and writes one
// line per move to aster.log (motionLine.ts has the numbers and the format). Moves traced: a page opening (an Orbit tab or a
// game's page), the Control Center opening, Orbit (opening, and the pill gliding from tab to tab), an options sheet opening,
// a tab change inside a page (Jarvis hub, Forge, the Library's and Emulation's bars), and (3.1.0) the Activities drop
// opening or closing (kind=drop what=open|close).
//
// Cost: one requestAnimationFrame callback per frame while a move runs (it pushes a number), one long-frame observer while it
// runs, and one log line when it ends. Nothing runs between moves. Nothing is logged off his PC (no Tauri), while the page is
// hidden, or when nothing moved: fewer than three frames, or the element named for the move had no animation and didn't change.
// A move of the same kind that starts while one runs (the stick held across Orbit) extends that one: one line per movement.
import { api, isTauri } from "../../api";
import { idleFor } from "../../input";
import { useStore } from "../../store";
import { firstMovement, longFrameParts, measureMove, moveLine, type LongFrameEntry, type MoveKind, type MoveSample } from "./motionLine";
import { nameSite } from "./motionSites"; // Core 3.3.0 (tour Motion, step 3): src names the source file and line

export type { MoveKind } from "./motionLine";

/** How long each kind of move is watched after it starts (the move itself plus a little to settle). */
// 3.1.0: orbit and tab follow the glide (320 ms) and the line that trails it (40 + 360 ms); the drop's opening runs about
// 600 ms (the last row lands then), its close 360 ms.
const WINDOW_MS: Record<MoveKind, number> = { page: 450, controlCenter: 700, orbit: 420, sheet: 400, tab: 420, drop: 620 };
/** A held stick can keep one movement going; it's cut into lines this long at most. */
const MAX_MS = 3000;
/** A press older than this didn't start the move (a timer did): no press_ms. */
const PRESS_FRESH_MS = 1000;

type Options = {
  /** The element that moves: used to tell a real move from nothing (its animations, or its opacity/transform changing). */
  el?: Element | null;
  /** The window it draws in (the Control Center can be its own window). */
  view?: Window;
  /** The page, when it isn't the Orbit tab in view. */
  page?: string;
  /** What moved, when the kind has more than one. */
  what?: string;
  /** How long ago the press was, when the caller knows better than the last input (the Control Center's own request). */
  pressedAgoMs?: number;
  /** 3.3.0: what is watched for the first visible movement (move_ms), when it isn't `el`: a page change watches the page
   *  being left, whose fade starts on the press. */
  moveEl?: Element | null;
  /** 3.3.0: a page change whose new tab renders in slices (settle.ts): watched until that render lands (ready_ms), up to
   *  READY_MAX_MS, so the line's frames cover the whole of it. */
  awaitReady?: boolean;
};

/** 3.3.0: the longest a page change is watched while its new tab renders, and how long after it lands. */
const READY_MAX_MS = 1500;
const READY_TAIL_MS = 150;
/** 3.3.0: frames read for the first movement (about half a second at 120 Hz). */
const MOVE_FRAMES = 60;

type Run = { extend: (until: number) => void; stop: () => void; ready?: (page: string) => void };
const runs = new Map<string, Run>();

const look = (el: Element | null | undefined) => {
  if (!el?.isConnected) return "";
  const style = getComputedStyle(el);
  return `${style.opacity}|${style.transform}|${style.translate}|${style.scale}`;
};

/** Starts watching one move. Safe to call anywhere: it does nothing off his PC. */
export function traceMove(kind: MoveKind, options: Options = {}) {
  if (!isTauri) return;
  const view = options.view ?? window;
  try { if (view.closed || view.document.hidden) return; } catch { return; }
  const clock = () => view.performance.now();
  const asked = clock();
  const key = `${kind}:${view === window ? "main" : "other"}`;
  const existing = runs.get(key);
  if (existing) { existing.extend(asked + WINDOW_MS[kind]); return; }

  const ago = options.pressedAgoMs ?? idleFor();
  const pressed = ago >= 0 && ago <= PRESS_FRESH_MS ? asked - ago : null;
  const page = options.page ?? useStore.getState().view;
  const el = options.el;
  const before = look(el);
  const moveEl = options.moveEl ?? el;
  const moveBefore = moveEl === el ? before : look(moveEl);
  const looks: { at: number; look: string }[] = [];
  let readyAt: number | null = null;
  const frames: number[] = [];
  let until = asked + (options.awaitReady ? READY_MAX_MS : WINDOW_MS[kind]);
  let animated = false;
  let frame = 0;
  let stopped = false;
  let longMs = 0;
  let long: ReturnType<typeof longFrameParts> | undefined;
  let observer: PerformanceObserver | undefined;
  try {
    const Observer = (view as Window & { PerformanceObserver?: typeof PerformanceObserver }).PerformanceObserver;
    if (Observer?.supportedEntryTypes?.includes("long-animation-frame")) {
      observer = new Observer((list) => {
        for (const entry of list.getEntries() as unknown as LongFrameEntry[]) {
          if (entry.duration <= longMs) continue;
          longMs = entry.duration;
          long = longFrameParts(entry); // 3.2.0 (tour P6): script vs rendering vs forced layout, and where
        }
      });
      observer.observe({ type: "long-animation-frame", buffered: false });
    }
  } catch { observer = undefined; }

  const finish = () => {
    if (stopped) return;
    stopped = true;
    runs.delete(key);
    view.cancelAnimationFrame(frame);
    observer?.disconnect();
    // Nothing moved: the element named for the move had no animation and looks the same as before.
    if (el && !animated && look(el) === before) return;
    const sample = measureMove(kind, page, asked, pressed, frames, options.what);
    if (!sample) return;
    if (longMs > 0 && long) Object.assign(sample, long satisfies Partial<MoveSample>);
    // 3.3.0: the first visible movement, from the press (or the ask), and the new tab's render landing.
    const moved = moveEl ? firstMovement(looks, moveBefore) : null;
    if (moved !== null) sample.moveMs = Math.max(0, moved - (pressed ?? asked));
    if (readyAt !== null) sample.readyMs = Math.max(0, readyAt - asked);
    if (!sample.src) { api.log("info", moveLine(sample)); return; }
    void nameSite(sample.src).then((src) => { sample.src = src; }, () => {}).finally(() => api.log("info", moveLine(sample)));
  };
  const tick = (now: number) => {
    if (stopped) return;
    frames.push(now);
    if (moveEl && looks.length < MOVE_FRAMES && (looks.length === 0 || looks[looks.length - 1].look === moveBefore)) {
      looks.push({ at: now, look: look(moveEl) });
    }
    if (el && !animated && frames.length <= 3) {
      try { animated = (el.getAnimations?.({ subtree: true }).length ?? 0) > 0; } catch { animated = false; }
    }
    let gone = false;
    try { gone = view.closed || view.document.hidden; } catch { gone = true; }
    if (!gone && now < until && now - asked < MAX_MS) { frame = view.requestAnimationFrame(tick); return; }
    finish();
  };
  runs.set(key, {
    extend: (next) => { until = Math.max(until, next); },
    stop: finish,
    // 3.3.0: the new tab's render landed (settle.ts); the line ends a little after it.
    ready: options.awaitReady ? (shown) => {
      if (readyAt !== null || shown !== page) return;
      readyAt = clock();
      until = Math.min(until, readyAt + READY_TAIL_MS);
      until = Math.max(until, asked + WINDOW_MS[kind]);
    } : undefined,
  });
  frame = view.requestAnimationFrame(tick);
}

/** 3.3.0: the tabs now show `page` (settle.ts calls this when a page change's deferred render lands). */
export function markPageShown(page: string) {
  runs.get("page:main")?.ready?.(page);
}

/** The page on screen now: what a page change watches for its first movement (the page being left starts to fade). */
const activePage = () => document.querySelector(".aster-scene > .view.is-active");

/** Pages: an Orbit tab coming into view, and a game's page opening. Called once at start-up (index.ts). */
export function watchMotionTrace() {
  if (!isTauri) return;
  useStore.subscribe((state, previous) => {
    if (state.view !== previous.view) {
      // A new tab always draws something new (Aster's fade-through), so the frames alone tell the story.
      traceMove("page", { page: state.view, moveEl: activePage(), awaitReady: true });
    } else if (state.detailsId && state.detailsId !== previous.detailsId) {
      traceMove("page", { page: "game", moveEl: activePage() });
    }
  });
}
