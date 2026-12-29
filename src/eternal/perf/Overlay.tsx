// The page in Core's performance overlay window over games (2.0.0, T15Perf; src-tauri/src/eternal/perf_overlay.rs).
// It only draws what the window's owner sends each second (Figures.tsx): one of four levels, in the chosen look,
// colour and spot on the screen. The window itself is placed in that corner of the game's screen.
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { OverlayFigures, type OverlayFrame } from "./Figures";
import "./overlay.css";

/** `scale`: the screen's height against 1080 lines, in physical pixels. */
type Frame = OverlayFrame & { scale: number };

export function PerfOverlay() {
  const [frame, setFrame] = useState<Frame | null>(null);
  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    const stop = listen<Frame>("core-perf-overlay", ({ payload }) => setFrame(payload), { target: "core-perf-overlay" });
    return () => { void stop.then((unlisten) => unlisten()); };
  }, []);
  // The window is placed in physical pixels; 16 board pixels at 1080p are 16 × scale of them.
  // Core 3.4.0 (his 26 Dec photo: the FPS number three times too big and cut in half on the TV at 300%): the ratio was read
  // once, when the scale came, and could still be the first screen's (1) before the window reached the TV. It is read again
  // whenever the window's pixel ratio changes (moved to another screen, or the screen's scale changed).
  const [ratio, setRatio] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    let query: MediaQueryList | null = null;
    const watch = () => {
      const now = window.devicePixelRatio || 1;
      setRatio(now);
      query?.removeEventListener("change", watch);
      query = window.matchMedia(`(resolution: ${now}dppx)`);
      query.addEventListener("change", watch);
    };
    watch();
    window.addEventListener("resize", watch);
    return () => { window.removeEventListener("resize", watch); query?.removeEventListener("change", watch); };
  }, []);
  useEffect(() => {
    if (frame?.scale) document.documentElement.style.fontSize = `${16 * frame.scale / ratio}px`;
  }, [frame?.scale, ratio]);
  if (!frame) return null;
  return <OverlayFigures frame={frame} />;
}
