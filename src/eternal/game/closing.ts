// Core 1.4.0 (Vonn's extra, 20 Dec): "Save before closing an emulator". Close skips the emulator's prompts, so
// before a manual close of an emulated game, Core asks the emulator for a save state first
// (src-tauri/src/eternal/emu_save.rs). On by default (Settings › Emulation). store.ts's closeRunning calls this
// with one line; whatever happens here, the close goes on.
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { notify } from "../../notifications";
import { gameById } from "../../store";
import { isEmulatedGame } from "../../views/libraryView";
import { gamePref } from "./prefs";
import { isParked } from "../resume/parked";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

const SAVED = ["Saved your place in {name} before closing.", "{name}: a save state first, then off it goes.", "Your progress in {name} is in a save state."];
let line = 0;

export async function saveBeforeClose(id: string): Promise<void> {
  // Core 2.1.0: a suspended game is let go first, so it hears the save and the close (resume/api.ts, resume.rs).
  if (isTauri && isParked(id)) await import("@tauri-apps/api/core").then(({ invoke }) => invoke("plugin:eternal|resume_release", { id })).catch(quiet("resume", "a suspended game wasn't let go before closing"));
  const game = gameById(id);
  if (!isTauri || !game || !isEmulatedGame(game) || !gamePref("saveBeforeClose")) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const saved = await invoke<{ state: string; emulator: string | null }>("plugin:eternal|emulator_save_state");
    console.info("[core] save before close", id, saved.state, saved.emulator ?? "");
    if (saved.state === "saved") notify(t(SAVED[line++ % SAVED.length], { name: game.name }), "info", "system");
  } catch (error) {
    console.warn("[core] save before close", error);
  }
}
