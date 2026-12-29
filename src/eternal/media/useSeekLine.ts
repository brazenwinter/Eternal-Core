// Core 3.5.0 (drawing 62, T34Seek): the time line in a React screen (Music's full player). The stepper is seekLine.ts's.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Action, PadPhase, Result } from "../../input";
import { createSeeker } from "./seekLine";

/** The time line's presses: `handle` takes left and right (and their repeats and letting go) while the line has the focus;
 *  `preview` is where the dot is while it moves (null: it follows the video); `repeats` is the screen's padRepeat. */
export function useSeekLine(position: number, duration: number, seek: (to: number) => void) {
  const [preview, setPreview] = useState<number | null>(null);
  const live = useRef({ position, duration, seek });
  live.current = { position, duration, seek };
  const seeker = useMemo(() => createSeeker({
    position: () => live.current.position,
    duration: () => live.current.duration,
    seek: (to) => live.current.seek(to),
    show: setPreview,
  }), []);
  useEffect(() => { seeker.heard(position); }, [seeker, position]);
  useEffect(() => () => seeker.stop(), [seeker]);
  const handle = (action: Action, repeat: boolean, phase: PadPhase | undefined): Result | false => {
    if (action !== "left" && action !== "right") return false;
    if (phase === "release") { seeker.release(); return "silent"; }
    seeker.press(action === "left" ? -1 : 1, repeat);
    return "silent";
  };
  const repeats = (action: Action) => action === "left" || action === "right";
  return { preview, handle, repeats, stop: () => seeker.stop() };
}
