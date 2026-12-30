// Core 4.0.0 (his 3.5.0 tour 26, "short stops when the Control Center opens"): what the Control Center does in the moment it
// opens, as one log line per open. His 3.5.0 log showed the worst frame of an open over Core's own pages at 167 to 450 ms
// (median about 270) and over a game at 83 to 150 ms, but the [motion] line names only the biggest script, which was small
// (12 to 34 ms), so the rest of the time was never named. This breaks every long frame down: all its scripts (how many, how
// long, the three biggest), the layout they forced, the frame's own rendering (animation callbacks and observers, then style,
// layout and paint), and what is left over (work that is no script: the browser's own, garbage collection, decoding).
// Pure (no value imports), so openSteps.test.mjs runs it; openSteps.ts feeds it on his PC.

export type FrameScript = { duration?: number; invoker?: string; sourceFunctionName?: string; sourceURL?: string; forcedStyleAndLayoutDuration?: number };
export type FrameEntry = { startTime: number; duration: number; renderStart?: number; styleAndLayoutStart?: number; scripts?: readonly FrameScript[] };

export type FrameBreakdown = {
  /** When the frame started, after the open began (ms). */
  at: number; ms: number;
  scriptsMs: number; scripts: number; top: string[];
  forcedMs: number;
  /** requestAnimationFrame callbacks and observers (renderStart to styleAndLayoutStart). */
  callbacksMs: number;
  /** Style, layout and paint (styleAndLayoutStart to the frame's end). */
  layoutMs: number;
  /** Neither a script nor the frame's rendering. */
  otherMs: number;
};

const round = (value: number) => Math.max(0, Math.round(value));
const fileOf = (url?: string) => (url ?? "").split("?")[0].split("#")[0].split("/").pop() ?? "";

/** One script in a few words: its function (or what called it) and its file, never an address. */
export function scriptName(script: FrameScript): string {
  const name = (script.sourceFunctionName && script.sourceFunctionName.length > 2 ? script.sourceFunctionName : script.invoker ?? "").split("?")[0];
  const file = fileOf(script.sourceURL);
  return [name.slice(0, 40), file.slice(0, 40)].filter(Boolean).join(" ") || "script";
}

/** Pure: what one long frame was made of, `origin` being when the open began (same clock as the entry). */
export function breakdown(entry: FrameEntry, origin: number): FrameBreakdown {
  const scripts = [...(entry.scripts ?? [])].sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0));
  const scriptsMs = scripts.reduce((sum, script) => sum + (script.duration ?? 0), 0);
  const forcedMs = scripts.reduce((sum, script) => sum + (script.forcedStyleAndLayoutDuration ?? 0), 0);
  const end = entry.startTime + entry.duration;
  const render = entry.renderStart && entry.renderStart > 0 ? entry.renderStart : end;
  const layout = entry.styleAndLayoutStart && entry.styleAndLayoutStart > 0 ? entry.styleAndLayoutStart : render;
  const callbacksMs = Math.max(0, layout - render);
  const layoutMs = Math.max(0, end - layout);
  return {
    at: round(entry.startTime - origin), ms: round(entry.duration),
    scriptsMs: round(scriptsMs), scripts: scripts.length,
    top: scripts.slice(0, 3).map((script) => `${scriptName(script)} ${round(script.duration ?? 0)} ms`),
    forcedMs: round(forcedMs), callbacksMs: round(callbacksMs), layoutMs: round(layoutMs),
    otherMs: round(entry.duration - scriptsMs - callbacksMs - layoutMs),
  };
}

/** The open's steps, in ms after the press was asked for (null when the step wasn't seen). */
export type OpenSteps = { from: string; where: string; mounted: number | null; firstFrame: number | null; landed: number | null };

/** Pure: the one log line for an open: its steps, then its long frames (three at most, the longest first). */
export function openStepsLine(steps: OpenSteps, frames: readonly FrameBreakdown[]): string {
  const ms = (value: number | null) => value === null ? "-" : `${round(value)} ms`;
  const head = `[core:cc] open steps where=${steps.where} from=${steps.from}: mounted ${ms(steps.mounted)}, first frame ${ms(steps.firstFrame)}, `
    + `rise landed ${ms(steps.landed)}`;
  const worst = [...frames].sort((a, b) => b.ms - a.ms).slice(0, 3);
  if (!worst.length) return `${head}; no long frame`;
  return `${head}; long frames: ` + worst.map((frame) => `+${frame.at} ms ${frame.ms} ms (scripts ${frame.scriptsMs} ms in ${frame.scripts}`
    + `${frame.top.length ? `: ${frame.top.join(", ")}` : ""}; forced layout ${frame.forcedMs} ms; callbacks ${frame.callbacksMs} ms; `
    + `style, layout and paint ${frame.layoutMs} ms; other ${frame.otherMs} ms)`).join(" | ");
}

/** How long after the open Core's own reads wait (the rise is 360 ms): what isn't needed for the first frames comes after. */
export const OPEN_SETTLE_MS = 420;
/** How long an open is watched for long frames. */
export const OPEN_WATCH_MS = 900;
