// Core 3.1.0 (review A6): Rust's "Steam's Desktop layout" status for Settings › Controllers (steam_desktop.rs).
import { create } from "zustand";
import { isTauri } from "../../api";
import { core } from "../coreApi";
import { quiet } from "../notices/problem";
import type { SteamDesktopStatus } from "./steamDesktopWords.ts";

export const useSteamDesktop = create<{ status: SteamDesktopStatus | null; busy: boolean }>(() => ({ status: null, busy: false }));

export async function refreshSteamDesktop(): Promise<void> {
  if (!isTauri) return;
  const status = await core<SteamDesktopStatus>("steam_desktop_status").catch(quiet("pads", "Steam's Desktop layout couldn't be read"));
  if (status) useSteamDesktop.setState({ status });
}

/** His press: Steam closes the way it closes itself and starts again in the background, with the quiet layout in. */
export async function restartSteamForDesktop(): Promise<void> {
  if (!isTauri || useSteamDesktop.getState().busy) return;
  useSteamDesktop.setState({ busy: true });
  try {
    const status = await core<SteamDesktopStatus>("steam_desktop_restart_steam").catch(quiet("pads", "Steam couldn't be restarted for its Desktop layout"));
    if (status) useSteamDesktop.setState({ status });
  } finally { useSteamDesktop.setState({ busy: false }); }
}
