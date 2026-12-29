// Core 2.4.0: when Core starts on blank or emptied settings next to a good copy, Rust holds every settings save
// (src-tauri/src/eternal/settings_recovery.rs) and Core asks "Restore from <time>?" instead of opening first-run Setup
// (board T23Reset). Restore puts the copy back and reloads the page; Start fresh lets saves go on and opens Setup.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { openSetup } from "../../store";
import { core } from "../coreApi";

export type CopyKind = "prev" | "daily" | "latest" | "point";
export type RecoveryCopy = { id: string; kind: CopyKind; at: number; contents: string[] };
export type Recovery = { held: boolean; reason: string; copies: RecoveryCopy[] };

type State = { recovery: Recovery | null; busy: boolean; error: string | null };
export const useRecovery = create<State>(() => ({ recovery: null, busy: false, error: null }));

/** Asked once at start, before Setup is decided (store.ts). True: Core is asking, Setup waits. */
export async function settingsHeld(): Promise<boolean> {
  if (!isTauri) return false;
  try {
    const recovery = await core<Recovery>("core_settings_recovery");
    if (!recovery.held) return false;
    if (!recovery.copies.length) {
      // Core 3.4.0 (code check N1399): held with nothing to offer: let saves go on, or Setup's choices would be lost.
      await core("core_settings_start_fresh").catch((error) => api.log("warn", `[core:settings] couldn't release held saves: ${error}`));
      api.log("info", `[core:settings] saves were held with no copy to offer (${recovery.reason}); released`);
      return false;
    }
    useRecovery.setState({ recovery, error: null });
    api.log("info", `[core:settings] asking to restore (${recovery.reason}; ${recovery.copies.length} cop${recovery.copies.length === 1 ? "y" : "ies"})`);
    return true;
  } catch {
    return false;
  }
}

export async function restoreCopy(id: string) {
  if (useRecovery.getState().busy) return;
  useRecovery.setState({ busy: true, error: null });
  try {
    await core("core_settings_restore", { id });
    api.log("info", `[core:settings] restored ${id}; reloading the page`);
    // The page loads the restored settings; the notice ("Settings put back") comes from Rust's notes.
    window.setTimeout(() => location.reload(), 120);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    useRecovery.setState({ busy: false, error: text || "That copy couldn't be put back" });
  }
}

export async function startFresh() {
  if (useRecovery.getState().busy) return;
  // Core 3.4.0 (code check N0561, N1399): when Rust refuses, the question stays up with the reason, so Setup never
  // opens while every settings save is still held.
  useRecovery.setState({ busy: true, error: null });
  try { await core("core_settings_start_fresh"); }
  catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    api.log("warn", `[core:settings] start fresh refused: ${text}`);
    useRecovery.setState({ busy: false, error: text || "Starting fresh didn't work" });
    return;
  }
  api.log("info", "[core:settings] start fresh chosen; opening Setup");
  useRecovery.setState({ recovery: null, busy: false, error: null });
  openSetup();
}

/** "2:43 AM" today, "yesterday, 8:46 PM", or "Dec 20, 11:33 PM". */
export function copyTime(at: number, now = Date.now(), time: (date: Date) => string = (date) =>
  date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })): string {
  const date = new Date(at);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const clock = time(date);
  if (at >= today.getTime()) return clock;
  if (at >= today.getTime() - 86_400_000) return `yesterday, ${clock}`;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock}`;
}

/** What kind of copy, in a few words (the X list). */
export const KIND_WORDS: Record<CopyKind, string> = {
  prev: "Last save",
  daily: "Daily copy",
  latest: "Kept at start",
  point: "Restore point",
};
