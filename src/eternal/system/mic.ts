// Core 2.5.0 (his "Add all three", 22 Dec): the mic mute and the controller's mic, the page's side. Rust does the work
// (src-tauri/src/eternal/mic.rs): it mutes the default recording device, follows a mute made elsewhere, switches to a
// USB DualSense's mic while it's plugged in and sends `core-mic` on every change. The page shows the red "Mic muted"
// pill under the clock (MicLayer.tsx) and tells Rust the Settings › Audio choice.
import { create } from "zustand";
import { isTauri } from "../../api";
import { core } from "../coreApi";

export type MicStatus = { muted: boolean; device: string | null; controller: boolean };

export const useMic = create<MicStatus>(() => ({ muted: false, device: null, controller: false }));

let watching = false;

/** Main window only: the mic's state now, then every change Rust sends. */
export function watchMic() {
  if (watching || !isTauri) return;
  watching = true;
  void core<MicStatus>("core_mic_state").then((status) => useMic.setState(status), () => undefined);
  void import("@tauri-apps/api/event").then(({ listen }) => listen<MicStatus>("core-mic", ({ payload }) => useMic.setState(payload)));
}

/** The mic mute shortcut from Core's page (over games, guide.rs calls Rust's `mic::toggle_mute` itself). */
export async function toggleMicMute(): Promise<MicStatus | null> {
  try {
    const status = await core<MicStatus>("core_mic_mute_toggle");
    useMic.setState(status);
    return status;
  } catch { return null; }
}

/** Settings › Audio › "Use the controller's mic when plugged in". Rust switches nothing until this has been said. */
export function tellMicAuto(on: boolean) {
  if (!isTauri) return;
  void core("core_mic_auto", { on }).catch(() => undefined);
}
