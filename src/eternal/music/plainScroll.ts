// Core 3.2.0 (3.1.0 tour M3, "Lyrics should scroll"): plain (untimed) lyrics scroll slowly with the song, so the screen
// never just sits there. The right stick still scrolls them; after a scroll of his own the slow scroll waits 8 s, then
// carries on from where the song is. With Reduce Motion or Core's animations off it moves once a second, without gliding.
import { useEffect, useRef, type RefObject } from "react";
import { useMotionStill } from "../motion/common";
import { plainScrollAt } from "./lyricsTiming";

const PAUSE_AFTER_TOUCH_MS = 8000;

export function usePlainScroll(box: RefObject<HTMLElement | null>, on: boolean, position: number, duration: number, playing: boolean) {
  const still = useMotionStill();
  const clock = useRef({ position, at: performance.now(), playing });
  if (clock.current.position !== position || clock.current.playing !== playing) clock.current = { position, at: performance.now(), playing };
  useEffect(() => {
    const element = box.current;
    if (!on || !element || !(duration > 0)) return;
    let frame = 0, set = element.scrollTop, touched = 0, last = 0;
    const onScroll = () => { if (Math.abs(element.scrollTop - set) > 4) touched = performance.now(); };
    element.addEventListener("scroll", onScroll, { passive: true });
    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      if (now - touched < PAUSE_AFTER_TOUCH_MS) return;
      if (still && now - last < 1000) return;
      last = now;
      const { position: at, at: since, playing: running } = clock.current;
      const seconds = running ? at + (now - since) / 1000 : at;
      const room = element.scrollHeight - element.clientHeight;
      if (room <= 2) return;
      const target = plainScrollAt(seconds, duration) * room;
      const next = still ? target : element.scrollTop + (target - element.scrollTop) * 0.06;
      if (Math.abs(next - element.scrollTop) < 0.5) return;
      set = next;
      element.scrollTop = next;
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); element.removeEventListener("scroll", onScroll); };
  }, [box, on, duration, still]);
}
