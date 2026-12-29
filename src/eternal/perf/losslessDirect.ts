// Core 3.5.0 (drawing 49): Lossless Scaling's direct way, Aster 1.3's commands (lossless_scaling_status, _set, _scale), used
// first by Core's Frame generation tile; Core's shortcut way stays the backup for versions Aster doesn't know.
// When the graphics card runs out of memory Aster's process steps aside: one notice, and the game keeps running.
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { t } from "../../i18n";
import { notify } from "../../notifications";
import type { Game } from "../../types";
import type { LosslessChoice } from "./state";
import { directFields, directReady, outOfMemory, type DirectStatus } from "./losslessDirectRules";

const log = (line: string) => api.log("info", `[core:lossless] ${line}`);

export const useLosslessDirect = create<{ status: DirectStatus | null }>(() => ({ status: null }));

export async function refreshLosslessDirect(game?: string | null): Promise<DirectStatus | null> {
  if (!isTauri) return null;
  const status = await invoke<DirectStatus>("lossless_scaling_status", { id: game ?? null }).catch(() => null);
  useLosslessDirect.setState({ status });
  return status;
}

/** Whether Core uses the direct way now (as last read). */
export const directWayNow = () => directReady(useLosslessDirect.getState().status);

/** Sends Core's choice for the game the direct way, then turns scaling on or off for the game being played. Errors are
 *  Aster's own words (lossless_scaling.rs), said once by the caller. */
export async function applyDirect(game: Game, choice: LosslessChoice, on: boolean, playing: boolean): Promise<DirectStatus | null> {
  const current = useLosslessDirect.getState().status?.profile;
  let status: DirectStatus | null = null;
  for (const [field, value] of directFields(choice, on, current)) {
    status = await invoke<DirectStatus>("lossless_scaling_set", { id: game.id, field, value });
  }
  if (playing) status = await invoke<DirectStatus>("lossless_scaling_scale", { on: on && choice.framegen !== "off" });
  log(`${game.id}: ${on ? choice.framegen : "off"} the direct way${playing ? ", live" : ", from its next start"}`);
  if (status) useLosslessDirect.setState({ status });
  return status;
}

let watching = false;
/** Aster's process says when it stopped by itself: out of memory gets Core's one notice (drawing 49). */
export function watchLosslessDirect() {
  if (!isTauri || watching) return;
  watching = true;
  void refreshLosslessDirect();
  let saidAt = 0;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<string | null>("aster-lossless-scaling", ({ payload }) => {
    void refreshLosslessDirect();
    if (!payload) return;
    log(`stopped by itself: ${payload}`);
    if (outOfMemory(payload) && Date.now() - saidAt > 60_000) {
      saidAt = Date.now();
      notify(t("Lossless Scaling is off"), "warn", "system", false, { detail: t("The graphics card ran out of memory"), overGame: true });
    }
  })).catch(() => {});
}
