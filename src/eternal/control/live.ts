// The pads' live state, read from Core Control in Rust (the same SDL state it maps from), for the tester, action
// mode and the drawings. Reading keeps the controller loop sampling for a few seconds after the last ask.
import { useEffect, useState } from "react";
import { isTauri } from "../../api";
import { controlLive, type LivePad } from "./api";

export function useLivePads(active: boolean, every = 33): LivePad[] {
  const [pads, setPads] = useState<LivePad[]>([]);
  useEffect(() => {
    if (!active || !isTauri) return;
    let live = true;
    let busy = false;
    const read = () => {
      if (busy) return;
      busy = true;
      controlLive().then((next) => { if (live) setPads(next); }).catch(() => {}).finally(() => { busy = false; });
    };
    read();
    const timer = setInterval(read, every);
    return () => { live = false; clearInterval(timer); };
  }, [active, every]);
  return pads;
}

export const pressed = (pad: LivePad | undefined, index: number) => !!pad && Math.floor(pad.buttons / 2 ** index) % 2 === 1;
