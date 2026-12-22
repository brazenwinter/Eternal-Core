// Core 2.2.0 (the 2.1.0 tour, board T21Stremio: "Should auto play best stream within a few seconds"): once he has asked
// to watch something (Play on a title, or picking an episode) and Ways to watch has a Best match that plays in Core, a
// ring fills on "Play best match" for four seconds and it plays, through the next-episode chain (useNextEpisode.ts
// `playBest`), so a source that doesn't start hands over to the next best one. Any button or stick stops it; A plays at
// once. Never when he comes back to the page from the player (StreamingTab only arms it on a press that asks to watch).
// Settings › Streaming › Play the best match by itself (on by default).
import { useEffect, useRef, useState } from "react";
import { idleFor } from "../../input";
import { useEternal } from "../settings";
import { AUTOPLAY_MS, bestIsReady, nextPhase, ringFill, secondsLeft, type AutoplayPhase } from "./autoplayRules";

export type Countdown = { phase: AutoplayPhase; seconds: number; fill: number };

const TICK_MS = 100;

/** `armed`: the page he asked to watch (StreamingTab's source id), or null. `hasBest`: its Best match plays in Core.
 *  `allAnswered`: every add-on has answered. `play` runs once, when the ring is full. */
export function useBestMatchAutoplay(armed: string | null, hasBest: boolean, allAnswered: boolean, play: () => void): Countdown {
  const on = useEternal("autoPlayBest") !== false;
  const [state, setState] = useState<Countdown>({ phase: "off", seconds: 0, fill: 0 });
  const playRef = useRef(play);
  playRef.current = play;
  const facts = useRef({ hasBest, allAnswered, firstBest: 0 });
  facts.current.hasBest = hasBest;
  facts.current.allAnswered = allAnswered;
  if (hasBest && !facts.current.firstBest) facts.current.firstBest = Date.now();

  useEffect(() => {
    facts.current.firstBest = facts.current.hasBest ? Date.now() : 0;
    if (!armed || !on) { setState({ phase: "off", seconds: 0, fill: 0 }); return; }
    let phase: AutoplayPhase = "waiting";
    let started = 0;
    const armedAt = Date.now();
    setState({ phase, seconds: secondsLeft(0), fill: 0 });
    const timer = window.setInterval(() => {
      const now = Date.now();
      const { hasBest: best, allAnswered: all, firstBest } = facts.current;
      const ready = bestIsReady(best, all, firstBest ? now - firstBest : 0);
      const elapsedMs = started ? now - started : 0;
      const next = nextPhase(phase, { ready, idleMs: idleFor(), elapsedMs, sinceArmMs: now - armedAt });
      if (next === "counting" && phase === "waiting") started = now;
      phase = next;
      const elapsed = started ? now - started : 0;
      setState({ phase, seconds: secondsLeft(elapsed), fill: phase === "counting" || phase === "done" ? ringFill(elapsed, AUTOPLAY_MS) : 0 });
      if (phase === "done") { window.clearInterval(timer); playRef.current(); }
      if (phase === "stopped") window.clearInterval(timer);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [armed, on]);

  return state;
}
