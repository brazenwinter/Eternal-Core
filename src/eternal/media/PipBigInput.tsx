// Core 2.1.0 (T20Pip): the picture-in-picture big view's buttons while Core is in front. The video's window never takes
// the focus, so Core's page hears the pad and passes each button on (pipPlayer.ts's pipBigButton); over a game Rust reads
// the pad instead (src-tauri/src/eternal/pip.rs). A press of B shrinks the video back to its corner, a hold closes it.
import { useRef } from "react";
import { coreHeldMs, Layer, useInput } from "../../input";
import { usePipState } from "./pip";
import { pipBigButton } from "./pipPlayer";

const HOLD_B_MS = 700;

export function PipBigInput() {
  const pip = usePipState();
  const watching = useRef<number | null>(null);
  useInput((action, repeat) => {
    if (repeat && action !== "left" && action !== "right" && action !== "up" && action !== "down") return "silent";
    switch (action) {
      case "a": case "x": case "left": case "right": case "up": case "down":
        pipBigButton(action);
        return "silent";
      case "b": {
        // Wait to see whether it's a press or a hold.
        if (watching.current !== null) return "silent";
        const started = performance.now();
        watching.current = window.setInterval(() => {
          const held = coreHeldMs("b");
          if (held >= HOLD_B_MS) { window.clearInterval(watching.current ?? 0); watching.current = null; pipBigButton("hold-b"); }
          else if (held <= 0 || performance.now() - started > 3000) { window.clearInterval(watching.current ?? 0); watching.current = null; pipBigButton("b"); }
        }, 40);
        return "silent";
      }
      case "view": case "menu": case "home": return false;
      default: return "silent";
    }
  }, Layer.update + 40, !!pip.active && !!pip.big);
  return null;
}
