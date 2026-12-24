// Core 2.2.0 (the 2.1.0 tour, board T21Stremio: "Should auto play best stream within a few seconds"): once he has asked
// to watch something (Play on a title, or picking an episode) and Ways to watch has a Best match that plays in Core, a
// ring fills on "Play best match" for four seconds and it plays, through the next-episode chain (useNextEpisode.ts
// `playBest`), so a source that doesn't start hands over to the next best one. Any button or stick stops it; A plays at
// once. Never when he comes back to the page from the player (StreamingTab only arms it on a press that asks to watch).
// Settings › Streaming › Play the best match by itself (on by default).
// Core 3.2.0 (final check): ANY press stops it, not only the ones a screen acts on: every pad button and stick, any key, a
// mouse click or the wheel (input.ts rawIdleFor). Leaving the screen stops it for good (coming back doesn't start it
// again; only a new ask to watch does), and so does Core's window losing the focus or being hidden.
import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { rawIdleFor } from "../../input";
import { useEternal } from "../settings";
import { AUTOPLAY_MS, bestIsReady, countsDown, nextPhase, ringFill, secondsLeft, type AutoplayPhase } from "./autoplayRules";

export type Countdown = { phase: AutoplayPhase; seconds: number; fill: number };

const TICK_MS = 100;

/** `armed`: the page he asked to watch (StreamingTab's source id with the ask's number), or null. `hasBest`: its Best match plays in Core.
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

  // Asks that ended without playing (stopped, or he left the screen): coming back to them never counts down again.
  const spent = useRef(new Set<string>());

  useEffect(() => {
    facts.current.firstBest = facts.current.hasBest ? Date.now() : 0;
    if (!armed || !on || spent.current.has(armed)) { setState({ phase: "off", seconds: 0, fill: 0 }); return; }
    let phase: AutoplayPhase = "waiting";
    let started = 0;
    const armedAt = Date.now();
    setState({ phase, seconds: secondsLeft(0), fill: 0 });
    const stop = (why: string) => {
      if (!countsDown(phase)) return;
      phase = "stopped";
      window.clearInterval(timer);
      spent.current.add(armed);
      setState((last) => ({ phase, seconds: last.seconds, fill: 0 }));
      api.log("info", `[core:streams] best match countdown stopped: ${why}`);
    };
    const timer = window.setInterval(() => {
      const now = Date.now();
      const { hasBest: best, allAnswered: all, firstBest } = facts.current;
      const ready = bestIsReady(best, all, firstBest ? now - firstBest : 0);
      const elapsedMs = started ? now - started : 0;
      const next = nextPhase(phase, { ready, idleMs: rawIdleFor(), elapsedMs, sinceArmMs: now - armedAt });
      if (next === "counting" && phase === "waiting") started = now;
      if (next === "stopped") { stop("a press"); return; }
      phase = next;
      const elapsed = started ? now - started : 0;
      setState({ phase, seconds: secondsLeft(elapsed), fill: phase === "counting" || phase === "done" ? ringFill(elapsed, AUTOPLAY_MS) : 0 });
      if (phase === "done") { window.clearInterval(timer); spent.current.add(armed); playRef.current(); }
    }, TICK_MS);
    // The window losing the focus (a game, another app or a window of Core's own in front) or being hidden stops it.
    const blurred = () => stop("Core's window lost the focus");
    const hidden = () => { if (document.hidden) stop("Core's window was hidden"); };
    window.addEventListener("blur", blurred);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("blur", blurred);
      document.removeEventListener("visibilitychange", hidden);
      // Leaving the screen (or the setting going off) while it waited or counted: that ask is over.
      if (countsDown(phase)) { spent.current.add(armed); api.log("info", "[core:streams] best match countdown stopped: left the screen"); }
    };
  }, [armed, on]);

  return state;
}
