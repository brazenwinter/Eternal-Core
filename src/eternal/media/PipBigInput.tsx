// Core 2.1.0 (T20Pip): the picture-in-picture big view's buttons while Core is in front. The video's window never takes
// the focus, so Core's page hears the pad and passes each button on (pipPlayer.ts's pipBigButton); over a game Rust reads
// the pad instead (src-tauri/src/eternal/pip.rs).
// Core 2.3.0 (T22PiP, the control rules): left and right move along the row, A presses, LB/RB and LT/RT skip 10 s, up and
// down set the volume. B shrinks the video to its corner; holding B for a second (CONFIRM_MS, a ring fills in the video's
// window) closes it. A press of B that's let go after the tap limit and before the second does nothing.
import { useRef } from "react";
import { coreHeldMs, Layer, useInput } from "../../input";
import { CONFIRM_MS, TAP_LIMIT_MS } from "../controls/map";
import { usePipState } from "./pip";
import { pipBigButton } from "./pipPlayer";

const MOVES = new Set(["left", "right", "up", "down", "lb", "rb", "lt", "rt"]);

export function PipBigInput() {
  const pip = usePipState();
  const watching = useRef<number | null>(null);
  useInput((action, repeat) => {
    if (repeat && !MOVES.has(action)) return "silent";
    switch (action) {
      case "a": case "x": case "left": case "right": case "up": case "down": case "lb": case "rb": case "lt": case "rt":
        pipBigButton(action);
        return "silent";
      case "b": { // meaning: back (tap) / closeThis (hold 1 s with a ring)
        if (watching.current !== null) return "silent";
        const started = performance.now();
        pipBigButton("b-down");
        watching.current = window.setInterval(() => {
          const held = coreHeldMs("b");
          const stop = () => { window.clearInterval(watching.current ?? 0); watching.current = null; };
          if (held >= CONFIRM_MS) { stop(); pipBigButton("hold-b"); }
          else if (held <= 0 && performance.now() - started > 50 || performance.now() - started > 3000) {
            stop();
            pipBigButton(performance.now() - started <= TAP_LIMIT_MS ? "b" : "b-cancel");
          }
        }, 30);
        return "silent";
      }
      case "view": case "menu": case "home": return false;
      default: return "silent";
    }
  }, Layer.update + 40, !!pip.active && !!pip.big);
  return null;
}
