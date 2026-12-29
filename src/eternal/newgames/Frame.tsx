// Core 3.4.0 (drawing 8, board M33Frame): from the TV to his Steam Frame. Play on a VR game (launch.ts) starts SteamVR, which
// finds the paired headset by itself, and the TV says "Put on your Steam Frame" with the two steps it waits on. Once the game
// runs in the headset the TV rests: dim and slowly drifting, so the OLED isn't left on a still picture, with how long he's
// played. Taking the headset off or quitting the game brings Core back where he left it. B cancels the wait (the game keeps
// starting in the headset). Core never pulls its own window or Steam's forward for this: it draws in Core's window only.
// Purple is Aincrad's VR colour (#B44CFF, #D46BFF, #5B1FA8), as the Library's VR edge already uses.
import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useStore } from "../../store";
import { useCoreMarks } from "../shell/marks";
import { vrState, type VrState } from "./api";
import { endFrame, useFrame } from "./launch";
import { frameStage, playedFor } from "./rules";
import "./newgames.css";

/** How long the TV waits for the headset before it gives up and goes back to Core. */
const WAIT_MS = 10 * 60_000;

export function SteamFrameHandover() {
  const marks = useCoreMarks();
  const frame = useFrame();
  const running = useStore((state) => frame.gameId ? state.running.some((entry) => entry.id === frame.gameId && entry.detected) : false);
  const [vr, setVr] = useState<VrState>({ steamvr: false, headset: false });
  const [now, setNow] = useState(Date.now());
  const played = useRef<number | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    if (!frame.gameId) { played.current = null; ran.current = false; return; }
    let live = true;
    const read = () => void vrState().then((state) => { if (live) setVr(state); }).catch(() => {});
    read();
    const timer = window.setInterval(() => { read(); setNow(Date.now()); }, 2000);
    return () => { live = false; window.clearInterval(timer); };
  }, [frame.gameId]);

  useEffect(() => {
    if (!frame.gameId) return;
    if (running) { ran.current = true; if (played.current == null) played.current = Date.now(); }
    else if (ran.current) { api.log("info", `[core:newgames] ${frame.name} closed: back to Core`); endFrame(); }
    else if (now - frame.started > WAIT_MS) { api.log("info", `[core:newgames] no headset after 10 min for ${frame.name}: back to Core`); endFrame(); }
  }, [running, now, frame.gameId, frame.name, frame.started]);

  const stage = frame.gameId ? frameStage(vr, running, true) : "done";
  // Headset off while the game runs: Core is back as he left it, and the rest comes back when he puts it on again.
  const shown = !!frame.gameId && marks && !(running && !vr.headset) && stage !== "done";
  const waiting = shown && stage !== "playing";
  useInput((action, repeat) => {
    if (repeat || action !== "b") return false;
    api.log("info", `[core:newgames] Steam Frame wait cancelled for ${frame.name}`);
    endFrame();
    return true;
  }, Layer.modal + 40, waiting);
  useHints([["b", t("Cancel")]], Layer.modal + 40, waiting);
  if (!shown) return null;
  return <div className="core-ng-frame" data-stage={stage} role="status">
    <div className="core-ng-frame-rings" aria-hidden="true"><span /><span /><span /></div>
    <div className="core-ng-frame-mark" aria-hidden="true" />
    {stage === "playing"
      ? <div className="core-ng-frame-text">
        <div className="core-ng-frame-title">{frame.name}</div>
        <div className="core-ng-frame-sub">{t("Playing in your Steam Frame · {time}", { time: playedFor(Date.now() - (played.current ?? Date.now())) })}</div>
        <div className="core-ng-frame-sub">{t("The TV rests while you play")}</div>
      </div>
      : <div className="core-ng-frame-text">
        <div className="core-ng-frame-title">{t("Put on your Steam Frame")}</div>
        <div className="core-ng-frame-sub">{t("{name} is ready on this PC", { name: frame.name })}</div>
        <div className="core-ng-frame-steps">
          <span className={vr.steamvr ? "is-done" : undefined}>{t("SteamVR is running")}</span>
          <span className={vr.headset ? "is-done" : undefined}>{t("Waiting for the headset")}</span>
        </div>
      </div>}
  </div>;
}
