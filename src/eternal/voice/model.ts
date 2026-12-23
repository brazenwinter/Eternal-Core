// Core 2.5.0, voice items 1 and 8 (the page's side; the ears part owns the engine in Rust): Core's own ears, as the page sees
// them. `voice_model_state` says whether the listening model is on this PC (about 490 MB, downloaded only when he presses
// Download on the one-time card or in Settings › Audio › Core's own listening), and `voice_model_download` starts it. A build
// without the ears part answers neither: then `state` stays null, the card never shows and the row says "Not in this build".
// Also here: the mics Windows has (for the panel's "Use the DualSense" when one hears nothing), from mic.rs.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { core } from "../coreApi";
import type { ModelState } from "./panelRules";

export type VoiceModel = { state: ModelState; bytesDone: number; bytesTotal: number; sizeMb: number; reason: string | null };

export const useVoiceModel = create<{ model: VoiceModel | null; checked: boolean }>(() => ({ model: null, checked: false }));

const log = (line: string, level: "info" | "warn" = "info") => { try { api.log(level, `[core:voice] ${line}`); } catch { /* outside the app */ } };

let polling = 0;
let lastState: ModelState | null = null;

function sane(value: unknown): VoiceModel | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const states: ModelState[] = ["none", "downloading", "verifying", "ready", "failed"];
  if (!states.includes(raw.state as ModelState)) return null;
  const number = (key: string) => (typeof raw[key] === "number" && Number.isFinite(raw[key]) ? raw[key] as number : 0);
  return { state: raw.state as ModelState, bytesDone: number("bytesDone"), bytesTotal: number("bytesTotal"), sizeMb: number("sizeMb"),
    reason: typeof raw.reason === "string" ? raw.reason.slice(0, 160) : null };
}

/** Reads the model's state once (and keeps reading every second while it downloads or is checked). */
export async function refreshVoiceModel(): Promise<VoiceModel | null> {
  if (!isTauri) { useVoiceModel.setState({ checked: true }); return null; }
  let model: VoiceModel | null = null;
  try { model = sane(await core("voice_model_state")); }
  catch { model = null; } // this build has no ears part yet
  useVoiceModel.setState({ model, checked: true });
  if (model && model.state !== lastState) {
    if (lastState !== null) log(`listening model: ${lastState} → ${model.state}${model.state === "failed" && model.reason ? ` (${model.reason})` : ""}`);
    lastState = model.state;
  }
  const busy = model?.state === "downloading" || model?.state === "verifying";
  window.clearTimeout(polling);
  if (busy) polling = window.setTimeout(() => void refreshVoiceModel(), 1000);
  return model;
}

/** Starts the download. Only ever called from a button he pressed (the one-time card, Settings › Audio). */
export async function downloadVoiceModel(where: "card" | "settings"): Promise<boolean> {
  if (!isTauri) return false;
  try {
    await core("voice_model_download");
    log(`listening model: download started from the ${where === "card" ? "first-time card" : "Settings row"}`);
    void refreshVoiceModel();
    return true;
  } catch (error) {
    log(`listening model: download didn't start (${String(error).slice(0, 120)})`, "warn");
    void refreshVoiceModel();
    return false;
  }
}

/** A recording device Windows has (mic.rs `core_mic_devices`): names and ids only. */
export type MicDevice = { id: string; name: string; isDefault: boolean; controller: boolean; muted: boolean };

export async function micDevices(): Promise<MicDevice[]> {
  if (!isTauri) return [];
  try {
    const list = await core<MicDevice[]>("core_mic_devices");
    return Array.isArray(list) ? list.filter((device) => device && typeof device.id === "string" && typeof device.name === "string") : [];
  } catch { return []; }
}

/** Makes a mic Windows' default recording device (all three roles), as picking it in Windows would. */
export async function chooseMicDevice(id: string): Promise<boolean> {
  if (!isTauri) return false;
  try { await core("core_mic_use", { id }); return true; } catch { return false; }
}
