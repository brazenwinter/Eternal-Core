// Steam Controller: it only works through Steam Input, so when one is connected and Steam is closed,
// Core starts Steam in the background (Settings › Controllers, on by default) or asks once with the
// Steam Controller prompt (devices/Overlay.tsx). Checked every few seconds while Core is on screen;
// once per connection.
import { create } from "zustand";
import { isTauri } from "../api";
import { notify } from "../notifications";
import { t } from "../i18n";
import { eternalSettings } from "./settings";

type State = { present: boolean; steamRunning: boolean };
let handled = false;

export const useSteamPrompt = create<{ open: boolean }>(() => ({ open: false }));
/** Core 1.3.0: a real Steam Controller (original or 2026) is connected, by Valve's USB/HID ids. Steam-style
 *  prompts follow it while Steam Input presents it as an Xbox pad (devices/preferences.ts). */
export const useSteamControllerPresent = create<{ present: boolean; steamRunning: boolean }>(() => ({ present: false, steamRunning: false }));
export function closeSteamPrompt() { useSteamPrompt.setState({ open: false }); }

export async function startSteamForController() {
  closeSteamPrompt();
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    await invoke("plugin:eternal|steam_controller_start_steam");
    notify(t("Starting Steam for your Steam Controller"), "info", "system");
  } catch {
    notify(t("Your Steam Controller needs Steam, and Steam couldn't be started"), "warn", "system");
  }
}

async function check() {
  if (document.hidden) return;
  const { invoke } = await import("@tauri-apps/api/core");
  const state = await invoke<State>("plugin:eternal|steam_controller_state");
  const known = useSteamControllerPresent.getState();
  // 2.2.0: whether Steam runs too, so Steam's Desktop layout counts as the controller (devices/steamKeys.ts).
  if (known.present !== state.present || known.steamRunning !== state.steamRunning) useSteamControllerPresent.setState({ present: state.present, steamRunning: state.steamRunning });
  if (!state.present) { handled = false; closeSteamPrompt(); return; }
  if (state.steamRunning) { closeSteamPrompt(); return; }
  if (handled) return;
  handled = true;
  if (eternalSettings().steamControllerStartsSteam) await startSteamForController();
  else useSteamPrompt.setState({ open: true });
}

export function watchSteamController() {
  if (!isTauri) return;
  const run = () => void check().catch((error) => console.warn("[core] steam controller", error));
  window.setTimeout(run, 4000);
  window.setInterval(run, 8000);
}
