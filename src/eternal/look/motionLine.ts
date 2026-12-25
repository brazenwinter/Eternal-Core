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
// - long_ms, blame: the longest long-animation-frame report during the move and what ran in it.
// - 3.2.0 (tour P6, "needs a named build"): with it, script_ms (the longest script in that frame), render_ms (its style,
//   layout and paint), forced_ms (style and layout a script forced) and src (where the longest script is: its function's
//   name, or file:character in the minified build, which the matching source map turns into a line), so the next run
//   tells whether a stall is script, rendering, or a forced layout, and where.
// - 3.3.0 (tour Motion, step 3 and 4): move_ms, from the press (or the ask, with no press) to the first frame where what
//   moves had visibly moved (a page: the page being left starting its fade); ready_ms, for a page change, when the new
//   tab's own render landed (it renders in slices since 3.3.0, settle.ts); src names the source file and line
//   (`src=src/input.ts:1254`), looked up in the table the build writes (motionSites.ts) before the line is written.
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
  /** 3.2.0: the longest script in that long frame, the frame's rendering (style, layout, paint), the style and layout
   *  scripts forced, and where the longest script lives. */
  scriptMs?: number;
  renderMs?: number;
  forcedMs?: number;
  src?: string;
  /** 3.3.0: to the first visible movement (from the press, or from the ask when no press started it). */
  moveMs?: number;
  /** 3.3.0: a page change, to the moment the new tab's own render landed. */
  readyMs?: number;
};

/** A long-animation-frame entry, only the parts the probe reads (PerformanceLongAnimationFrameTiming). */
export type LongFrameEntry = {
  startTime: number; duration: number; renderStart?: number; styleAndLayoutStart?: number;
  scripts?: readonly { duration?: number; invoker?: string; sourceFunctionName?: string; sourceURL?: string; sourceCharPosition?: number;
    forcedStyleAndLayoutDuration?: number }[];
};

/** 3.2.0 (tour P6): what one long frame was made of. */
export function longFrameParts(entry: LongFrameEntry): Pick<MoveSample, "longMs" | "blame" | "scriptMs" | "renderMs" | "forcedMs" | "src"> {
  const scripts = [...(entry.scripts ?? [])].sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0));
  const top = scripts[0];
  const end = entry.startTime + entry.duration;
  const renderMs = entry.renderStart && entry.renderStart > 0 ? Math.max(0, end - entry.renderStart) : 0;
  const forcedMs = scripts.reduce((sum, script) => sum + (script.forcedStyleAndLayoutDuration ?? 0), 0);
  const file = (top?.sourceURL ?? "").split("?")[0].split("#")[0].split("/").pop() ?? "";
  const named = top?.sourceFunctionName && top.sourceFunctionName.length > 2 ? top.sourceFunctionName : "";
  const src = named || (file ? `${file}:${Math.max(0, Math.round(top?.sourceCharPosition ?? 0))}` : "");
  return {
    longMs: entry.duration,
    blame: (top?.sourceFunctionName || top?.invoker || "").split("?")[0].slice(0, 60) || undefined,
    scriptMs: top ? Math.round(top.duration ?? 0) : undefined,
    renderMs: Math.round(renderMs),
    forcedMs: Math.round(forcedMs),
    src: src ? src.slice(0, 60) : undefined,
  };
}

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

/** 3.3.0: a source site safe for a key=value line (`src/input.ts:1254`, `@tauri-apps/api:12`, `index-Ab12.js:21384`). */
export function cleanSite(site: string): string {
  const plain = site.trim().replace(/[^A-Za-z0-9_.:/@-]+/g, "-").replace(/^-+|-+$/g, "");
  return (plain || "unknown").slice(0, 80);
}

/** 3.3.0: the first frame (a time on the frames' clock) where the look of what moves differs from its look at the start. */
export function firstMovement(looks: readonly { at: number; look: string }[], before: string): number | null {
  for (const frame of looks) if (frame.look !== before) return frame.at;
  return null;
}

/** The log line (without the logger's own prefix). */
export function moveLine(sample: MoveSample): string {
  const parts = [
    `kind=${sample.kind}`, `page=${sample.page}`, ...(sample.what ? [`what=${sample.what}`] : []),
    `press_ms=${sample.pressMs ?? "-"}`, `first_ms=${sample.firstMs}`,
    ...(sample.moveMs !== undefined ? [`move_ms=${Math.round(sample.moveMs)}`] : []),
    ...(sample.readyMs !== undefined ? [`ready_ms=${Math.round(sample.readyMs)}`] : []),
    `frames=${sample.frames}`, `dur_ms=${sample.durMs}`,
    `fps=${sample.fps}`, `hz=${sample.hz}`, `worst_ms=${sample.worstMs}`, `over_17ms=${sample.over17}`, `over_25ms=${sample.over25}`,
  ];
  if (sample.longMs) parts.push(`long_ms=${Math.round(sample.longMs)}`);
  if (sample.blame) parts.push(`blame=${cleanPage(sample.blame)}`);
  if (sample.longMs && sample.scriptMs !== undefined) parts.push(`script_ms=${Math.round(sample.scriptMs)}`);
  if (sample.longMs && sample.renderMs !== undefined) parts.push(`render_ms=${Math.round(sample.renderMs)}`);
  if (sample.longMs && sample.forcedMs) parts.push(`forced_ms=${Math.round(sample.forcedMs)}`);
  if (sample.longMs && sample.src) parts.push(`src=${cleanSite(sample.src)}`);
  return `[motion] ${parts.join(" ")}`;
}
