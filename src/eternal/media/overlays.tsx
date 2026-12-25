// Core 1.4.0's two windows above games, each loaded as index.html?overlay=… by one hook in src/main.tsx:
// "core-capture" (the capture toast and REC pill, src-tauri/src/eternal/capture.rs) and "core-pip" (picture in
// picture, src-tauri/src/eternal/pip.rs). Neither takes input.
import { Dock } from "../screens/dock/Dock"; // Core 3.3.0 (S3)
import { useEffect } from "react";
import { core } from "../coreApi";
import { applyCaptureEvent, useCapture, type CaptureEvent } from "./capture";
import { CaptureToast } from "./CaptureToast";
import { PipWindow } from "./PipWindow";
import { MicBadge } from "../system/micBadge"; // Core 2.5.0: the mic-off badge over games (mic.rs)
import { CoreHud } from "../control/gyro/Hud"; // Core 3.0.0: Jarvis, the radial menu and set names over a game (control/hud.rs)

function CaptureOverlay() {
  useEffect(() => {
    document.documentElement.classList.add("core-capture-window");
    let stop: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      stop = await listen<CaptureEvent>("core-capture", ({ payload }) => {
        // Over a game only: back in Core, the main window shows its own.
        // 2.5.0: a screenshot's cue shows here wherever the picture is taken: this window is left out of captures.
        if (payload.kind === "shutter" || payload.kind === "recording" || payload.kind === "saving" || payload.overGame) applyCaptureEvent(payload);
        else if (payload.kind === "clip" || payload.kind === "failed") useCapture.setState({ recordingSince: null, saving: null });
      }, { target: "core-capture" });
      // An event may have gone before this page listened.
      const state = await core<CaptureEvent | null>("capture_overlay_state").catch(() => null);
      if (state) applyCaptureEvent(state);
    });
    return () => stop?.();
  }, []);
  return <CaptureToast interactive={false} />;
}

export function coreOverlay(name: string | null) {
  if (name === "core-dock") return <Dock />; // Core 3.3.0 (S3): the dock on the monitor under the TV
  if (name === "core-capture") return <CaptureOverlay />;
  if (name === "core-pip") return <PipWindow />;
  if (name === "core-mic") return <MicBadge />;
  if (name === "core-hud") return <CoreHud />;
  return null;
}
