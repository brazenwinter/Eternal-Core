// Core 3.4.0 (tour 31, board M34Groups: "Keep list and guide, ready at once"): with Keep the guide ready on (Settings › Stremio ›
// Live TV), Core reads the channel list and the guide a minute after it starts and again every half hour behind the scenes, so
// Live TV opens at once on what's saved. Nothing is played or tried. Off: they're read only while Live TV is open, as before.
import { isTauri } from "../../api";
import { useStore } from "../../store";
import { refreshCoreSecrets, useCoreSecrets } from "../coreApi";
import { eternalSettings } from "../settings";
import { loadLiveTv } from "./liveTvData";

let started = false;
export function watchLiveTvReady() {
  if (started || !isTauri) return;
  started = true;
  const look = async () => {
    // Core 3.5.0 (tour 26): with the Live TV tab off nothing of Live TV runs behind the scenes.
    if (!useStore.getState().settings || !eternalSettings().liveTvKeepReady || !eternalSettings().liveTvTab) return;
    if (!useCoreSecrets.getState().loaded) await refreshCoreSecrets();
    if (!useCoreSecrets.getState().set.some((name) => name.startsWith("livetv-playlist"))) return;
    await loadLiveTv();
  };
  window.setTimeout(() => void look(), 60_000);
  window.setInterval(() => void look(), 30 * 60_000);
}
