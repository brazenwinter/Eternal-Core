// Warp with picture in picture (2.0.0, board T15WarpPip, owner's note: "the content should become the focus with the
// same logo and loading indication still present"). While a video plays in picture in picture and a game launches,
// the video glides from its corner to the middle of Warp and grows; the game's logo sits above it and Warp's crimson
// line and steps under it. At the hand-off it glides back to its corner over the game. It is the same window the
// whole way (Rust's pip_glide), so the video never stops or reloads. One hook in warp.tsx's CoreWarpLaunch.
import { useEffect, useLayoutEffect, type RefObject } from "react";
import { usePipState } from "../media/pip";
import { screenRect, setPipStage } from "../media/pipPlayer";
import { reducedMotion } from "./common";
import "./warpPip.css";

/** Warp's middle for a picture of `aspect`, in page pixels: about half the screen's width, a little above centre. */
export function warpPipBox(aspect: number, width = window.innerWidth, height = window.innerHeight) {
  const w = Math.min(width * .54, height * .42 * aspect);
  const h = w / aspect;
  return { left: (width - w) / 2, top: height * .445 - h / 2, width: w, height: h };
}

/** Black and the stars come in first (about 0.9 s), then the video moves; it takes a second each way. */
const AFTER_MS = 900;
const GLIDE_MS = 1000;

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

  // The video: to the middle once Warp is black, back to its corner at the hand-off (or if the launch ends).
  useEffect(() => {
    if (!active || handoff) return;
    const timer = window.setTimeout(() => setPipStage("warp", screenRect(warpPipBox(aspect)), GLIDE_MS), reducedMotion() ? 0 : AFTER_MS);
    return () => { window.clearTimeout(timer); setPipStage("warp", null, GLIDE_MS); };
  }, [active, handoff, aspect]);
}
