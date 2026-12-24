// Core 3.0.0 (review item M4, "a speed target, checked before each release"): the pure part of the [motion] probe. One
// move's frame times (requestAnimationFrame timestamps) become one log line on his PC:
//
//   [motion] kind=sheet page=library press_ms=38 first_ms=12 frames=40 dur_ms=330 fps=118 hz=120 worst_ms=18 over_17ms=1 over_25ms=0
//
// - press_ms: from the button press (the input's own time) to the first frame of the move; "-" when no press started it.
// - first_ms: from the moment the move was asked for to its first frame (for a page: the page's first frame).
// - frames, dur_ms, fps: frames drawn from the first frame to the last, and the frame rate over that time.
// - hz: the screen's refresh rate, read from the shortest steady frame gap (120 on his TV).
// - worst_ms: the longest gap between two frames during the move; over_17ms / over_25ms count the gaps past those.
// Leaf file (no imports), so node's tests read it as it is (src/eternal/look/motionLine.test.ts).

/** 3.1.0 (M5): "drop" is the Activities drop opening or closing (what=open|close). */
export type MoveKind = "page" | "controlCenter" | "orbit" | "sheet" | "tab" | "drop";

export type MoveSample = {
  kind: MoveKind;
  /** The page it happened on (the Orbit tab's id, or the page's own name); no spaces. */
  page: string;
  /** What moved, when the kind has more than one (orbit: "open" or "move"). */
  what?: string;
  pressMs: number | null;
  firstMs: number;
  frames: number;
  durMs: number;
  fps: number;
  hz: number;
  worstMs: number;
  over17: number;
  over25: number;
  /** The longest long-animation-frame report during the move, and what ran in it, when the browser gave one. */
  longMs?: number;
  blame?: string;
};

/** Frames needed before a move is worth a line: fewer means nothing moved (or the page wasn't drawing). */
export const MIN_FRAMES = 3;

/** Turns one move's frame times into its numbers. `asked` is when the move was asked for, `pressed` when the button went
 *  down (same clock as the frames), `frames` the rAF timestamps in order. Null when nothing worth a line moved. */
export function measureMove(kind: MoveKind, page: string, asked: number, pressed: number | null, frames: readonly number[], what?: string): MoveSample | null {
  if (frames.length < MIN_FRAMES) return null;
  const first = frames[0];
  const last = frames[frames.length - 1];
  const durMs = last - first;
  if (durMs <= 0) return null;
  const gaps: number[] = [];
  for (let i = 1; i < frames.length; i++) gaps.push(frames[i] - frames[i - 1]);
  const worstMs = Math.max(...gaps);
  const fps = ((frames.length - 1) * 1000) / durMs;
  return {
    kind, page: cleanPage(page), what,
    pressMs: pressed === null || pressed > first ? null : Math.round(first - pressed),
    firstMs: Math.max(0, Math.round(first - asked)),
    frames: frames.length,
    durMs: Math.round(durMs),
    fps: Math.round(fps),
    hz: refreshRate(gaps),
    worstMs: Math.round(worstMs),
    over17: gaps.filter((gap) => gap > 17).length,
    over25: gaps.filter((gap) => gap > 25).length,
  };
}

/** The screen's refresh rate from the frame gaps: the 20th-percentile gap (the steady ones), snapped to a usual rate. */
export function refreshRate(gaps: readonly number[]): number {
  if (!gaps.length) return 0;
  const sorted = [...gaps].filter((gap) => gap > 0).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const steady = sorted[Math.floor((sorted.length - 1) * .2)];
  const raw = 1000 / steady;
  const usual = [24, 30, 48, 50, 60, 75, 90, 100, 120, 144, 165, 240];
  const near = usual.reduce((best, rate) => (Math.abs(rate - raw) < Math.abs(best - raw) ? rate : best), usual[0]);
  return Math.abs(near - raw) / near < .08 ? near : Math.round(raw);
}

/** A page name safe for a key=value log line. */
export function cleanPage(page: string): string {
  const plain = page.trim().replace(/[^A-Za-z0-9_.:-]+/g, "-").replace(/^-+|-+$/g, "");
  return (plain || "unknown").slice(0, 40);
}

/** The log line (without the logger's own prefix). */
export function moveLine(sample: MoveSample): string {
  const parts = [
    `kind=${sample.kind}`, `page=${sample.page}`, ...(sample.what ? [`what=${sample.what}`] : []),
    `press_ms=${sample.pressMs ?? "-"}`, `first_ms=${sample.firstMs}`, `frames=${sample.frames}`, `dur_ms=${sample.durMs}`,
    `fps=${sample.fps}`, `hz=${sample.hz}`, `worst_ms=${sample.worstMs}`, `over_17ms=${sample.over17}`, `over_25ms=${sample.over25}`,
  ];
  if (sample.longMs) parts.push(`long_ms=${Math.round(sample.longMs)}`);
  if (sample.blame) parts.push(`blame=${cleanPage(sample.blame)}`);
  return `[motion] ${parts.join(" ")}`;
}
