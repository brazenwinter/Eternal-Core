// Warp with picture in picture (2.0.0, board T15WarpPip, owner's note: "the content should become the focus with the
// same logo and loading indication still present"). While a video plays in picture in picture and a game launches,
// the video glides from its corner to the middle of Warp and grows; the game's logo sits above it and Warp's line and
// steps under it. It is the same window the whole way (Rust's pip_dock / pip_glide), so the video never stops or
// reloads. One hook in warp.tsx's CoreWarpLaunch.
//
// 2.1.0 (the 2.0.0 tour's video, T20Warp): top to bottom it is logo, video, then the line and its steps (with no video,
// the line sits right under the logo: warp.tsx). The video never drops behind Warp's curtain (Rust re-raises it after
// every raise of the curtain: pip::reassert, warp_launchers::lift_pip, and pip.rs's keep-on-top watch), it glides in
// once Warp is black, and it leaves for its corner in about a third of a second as the hand-off begins, before the
// curtain drops, rather than a second after the game shows. `leaveWarpPip()` lets Warp send it away earlier still, when it knows the curtain is about to go.
//
// 2.2.0 (the 2.1.0 tour): it sets off on Warp's first frame instead of 0.9 s in, so a quick game can't skip it, and the
// move itself works again (Rust found no main window once Discord's page was in it: window_lookup.rs).
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { usePipState } from "../media/pip";
import { useSecondOpen } from "../screens/openSecond";
import { setPipStage } from "../media/pipPlayer";
import { reducedMotion } from "./common";
import "./warpPip.css";

/** Warp's middle for a picture of `aspect`, in page pixels: about half the screen's width, a little above centre. */
export function warpPipBox(aspect: number, width = window.innerWidth, height = window.innerHeight) {
  const w = Math.min(width * .54, height * .42 * aspect);
  const h = w / aspect;
  return { left: (width - w) / 2, top: height * .445 - h / 2, width: w, height: h };
}

/** 2.2.0 (the 2.1.0 tour: a quick game skipped the middle): it sets off for the middle on Warp's first painted frame,
 *  where 2.1.0 waited 0.9 s, and a hand-off that comes sooner waits until it has been seen there for `SEEN_MS`. */
const IN_MS = 650;
const OUT_MS = 350;
const SEEN_MS = 700;

let left = false;
/** When it set off for the middle in this launch (0: not yet). */
let setOff = 0;
let leaveTimer = 0;
/** Warp's own hook for the moment it knows the curtain is about to drop: the video leaves for its corner now (or, if
 *  it has only just reached the middle, once it has been seen there). */
export function leaveWarpPip() {
  if (left) return;
  left = true;
  window.clearTimeout(leaveTimer);
  const go = () => setPipStage("warp", null, reducedMotion() ? 0 : OUT_MS);
  const wait = setOff && !reducedMotion() ? setOff + SEEN_MS - performance.now() : 0;
  if (wait > 0) leaveTimer = window.setTimeout(go, wait);
  else go();
}

export function useWarpPip(root: RefObject<HTMLElement | null>, on: boolean, handoff: boolean) {
  const pip = usePipState();
  // Core 3.4.0 (second screen 2): a film playing on the monitor (useSecondOpen) stays there; a launch never pulls it in.
  const filmOnMonitor = useSecondOpen((state) => !!state.film);
  const active = on && pip.active && !filmOnMonitor;
  const aspect = pip.aspect && pip.aspect > .3 ? pip.aspect : 16 / 9;

  // The logo and the line make room for the video before the first paint.
  useLayoutEffect(() => {
    const parent = root.current?.parentElement;
    if (!parent || !active) return;
    const place = () => {
      const box = warpPipBox(aspect);
      parent.style.setProperty("--core-pip-top", `${box.top}px`);
      parent.style.setProperty("--core-pip-bottom", `${box.top + box.height}px`);
    };
    place();
    parent.classList.add("core-warp-pip");
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      parent.classList.remove("core-warp-pip");
      parent.style.removeProperty("--core-pip-top");
      parent.style.removeProperty("--core-pip-bottom");
    };
  }, [root, active, aspect]);

  // The video: to the middle once Warp is black; back to its corner as the hand-off begins (or if the launch ends).
  const shape = useRef(aspect);
  shape.current = aspect;
  const placed = useRef(false);
  useEffect(() => {
    if (!active || handoff) return;
    window.clearTimeout(leaveTimer);
    left = false;
    setOff = 0;
    placed.current = false;
    let gone = false;
    const go = () => {
      if (gone || left || placed.current) return;
      placed.current = true;
      setOff = performance.now();
      setPipStage("warp", warpPipBox(shape.current), reducedMotion() ? 0 : IN_MS);
    };
    // Two frames: Warp's black is on screen. The timer covers a page whose frames are held back.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(go); });
    const timer = window.setTimeout(go, 120);
    return () => { gone = true; cancelAnimationFrame(frame); window.clearTimeout(timer); placed.current = false; leaveWarpPip(); };
  }, [active, handoff]);
  // Its shape found meanwhile: it reshapes where it is.
  useEffect(() => {
    if (placed.current && !left) setPipStage("warp", warpPipBox(aspect), reducedMotion() ? 0 : 220);
  }, [aspect]);
}
