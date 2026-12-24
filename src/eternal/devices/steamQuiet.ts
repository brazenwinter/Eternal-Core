// Core 3.2.0 (3.1.0 tour P3, P4): Rust's "Steam stays quiet" status for Settings › Library › Steam (steam_quiet.rs), the
// overlay switch, his yes once to quiet restarts, and Core's notice when Steam restarted quietly.
import { create } from "zustand";
import { isTauri } from "../../api";
import { toast } from "../../store";
import { core } from "../coreApi";
import { quiet } from "../notices/problem";
import { setEternal } from "../settings";
import { steamQuietNotice, type SteamQuietStatus } from "./steamQuietWords.ts";
import { refreshSteamDesktop } from "../controls/steamDesktop";

export const useSteamQuiet = create<{ status: SteamQuietStatus | null; busy: boolean }>(() => ({ status: null, busy: false }));

export async function refreshSteamQuiet(): Promise<void> {
  if (!isTauri) return;
  const status = await core<SteamQuietStatus>("steam_quiet_status").catch(quiet("pads", "Steam's quiet settings couldn't be read"));
  if (status) useSteamQuiet.setState({ status });
}

/** His press: his yes once, and a quiet restart now (Rust refuses while a game runs). */
export async function restartSteamQuietly(): Promise<void> {
  if (!isTauri || useSteamQuiet.getState().busy) return;
  useSteamQuiet.setState({ busy: true });
  try {
    await setEternal({ steamQuietRestart: true });
    const status = await core<SteamQuietStatus>("steam_quiet_restart").catch(quiet("pads", "Steam couldn't be restarted quietly"));
    if (status) useSteamQuiet.setState({ status });
    void refreshSteamDesktop();
  } finally { useSteamQuiet.setState({ busy: false }); }
}

/** Settings › Steam's overlay: saved now, given to Steam at the next quiet moment. */
export async function setSteamOverlay(on: boolean): Promise<void> {
  await setEternal({ steamOverlay: on });
  void refreshSteamQuiet();
}

let watching = false;
let turn = 0;
/** Rust's word after a quiet restart, or when it waits for his yes once: one calm notice. */
export function watchSteamQuiet(): void {
  if (watching || !isTauri) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => {
    void listen<{ kind: string; ok?: boolean; left?: string[] }>("core-steam-quiet", ({ payload }) => {
      const notice = steamQuietNotice(payload, turn++);
      if (notice) toast(notice.text, notice.tone);
      void refreshSteamQuiet();
    });
    // Core 3.2.0 (T1): a shop that refused its search opens on its home page, and Core says so.
    void listen<string>("core-buy-note", ({ payload }) => { if (typeof payload === "string" && payload) toast(payload, "info"); });
  });
}
