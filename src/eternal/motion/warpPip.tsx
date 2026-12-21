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
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { usePipState } from "../media/pip";
import { setPipStage } from "../media/pipPlayer";
import { reducedMotion } from "./common";
import "./warpPip.css";

/** Warp's middle for a picture of `aspect`, in page pixels: about half the screen's width, a little above centre. */
export function warpPipBox(aspect: number, width = window.innerWidth, height = window.innerHeight) {
  const w = Math.min(width * .54, height * .42 * aspect);
  const h = w / aspect;
  return { left: (width - w) / 2, top: height * .445 - h / 2, width: w, height: h };
}

/** Black and the stars come in first (about 0.9 s), then the video glides in; it leaves in about a third of a second. */
const AFTER_MS = 900;
const IN_MS = 650;
const OUT_MS = 350;

let left = false;
/** Warp's own hook for the moment it knows the curtain is about to drop: the video leaves for its corner now. */
export function leaveWarpPip() {
  if (left) return;
  left = true;
  setPipStage("warp", null, reducedMotion() ? 0 : OUT_MS);
}

export function useWarpPip(root: RefObject<HTMLElement | null>, on: boolean, handoff: boolean) {
  const pip = usePipState();
  const active = on && pip.active;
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
    left = false;
    placed.current = false;
    const timer = window.setTimeout(() => {
      if (left) return;
      placed.current = true;
      setPipStage("warp", warpPipBox(shape.current), reducedMotion() ? 0 : IN_MS);
    }, reducedMotion() ? 0 : AFTER_MS);
    return () => { window.clearTimeout(timer); placed.current = false; leaveWarpPip(); };
  }, [active, handoff]);
  // Its shape found meanwhile: it reshapes where it is.
  useEffect(() => {
    if (placed.current && !left) setPipStage("warp", warpPipBox(aspect), reducedMotion() ? 0 : 220);
  }, [aspect]);
}
