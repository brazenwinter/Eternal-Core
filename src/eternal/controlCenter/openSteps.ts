// Core 4.0.0 (his 3.5.0 tour 26, "short stops when the Control Center opens"): measures each open on his PC and moves what
// can wait to after the open motion (openStepsRules.ts says why). Two parts:
// - watchOpenSteps (called by Aster's controlCenterTrace.ts as the panel opens, one hook line): when it was mounted, its
//   first frame and when the rise landed, after the press was asked for, and every long frame in the first 0.9 s broken
//   down. One `[core:cc] open steps` line per open; nothing is logged off his PC.
// - useAfterOpen: Core's widgets start their first reads (Discord pins, the mixer, Bluetooth, the tools list) once the rise
//   has landed, so their answers and the renders they cause don't land inside the open motion.
import { useEffect, useState } from "react";
import { api, isTauri } from "../../api";
import { breakdown, openStepsLine, OPEN_SETTLE_MS, OPEN_WATCH_MS, type FrameBreakdown, type FrameEntry } from "./openStepsRules";

let asked: { at: number; from: string } | null = null;

/** The press asked for the panel (App.tsx, through controlCenterTrace.ts markControlCenterRequest). */
export function markOpenAsked(from: string) {
  asked = { at: Date.now(), from };
}

/** The panel has opened in `view` (Aster's window or its own popup). */
export function watchOpenSteps(view: Window, where: string) {
  if (!isTauri) return;
  const request = asked;
  asked = null;
  const started = Date.now();
  const since = (now: number) => (request ? now - request.at : now - started);
  const origin = view.performance.now() - (Date.now() - (request?.at ?? started));
  const steps = { from: request?.from ?? "-", where, mounted: since(started), firstFrame: null as number | null, landed: null as number | null };
  const frames: FrameBreakdown[] = [];
  let observer: PerformanceObserver | null = null;
  try {
    const Observer = (view as unknown as { PerformanceObserver?: typeof PerformanceObserver }).PerformanceObserver ?? PerformanceObserver;
    if (Observer.supportedEntryTypes?.includes("long-animation-frame")) {
      observer = new Observer((list) => {
        for (const entry of list.getEntries()) if (entry.duration >= 50) frames.push(breakdown(entry as unknown as FrameEntry, origin));
      });
      observer.observe({ type: "long-animation-frame", buffered: false });
    }
  } catch { observer = null; }
  view.requestAnimationFrame(() => { steps.firstFrame = since(Date.now()); });
  const landed = (event: AnimationEvent) => { if (event.animationName === "core-cc-rise-in" && steps.landed === null) steps.landed = since(Date.now()); };
  view.document.addEventListener("animationend", landed, true);
  view.setTimeout(() => {
    observer?.disconnect();
    view.document.removeEventListener("animationend", landed, true);
    void api.log("info", openStepsLine(steps, frames));
  }, OPEN_WATCH_MS);
}

/** False until the open motion has landed (OPEN_SETTLE_MS after the widget mounted with the panel), then true. */
export function useAfterOpen(): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), OPEN_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return settled;
}
