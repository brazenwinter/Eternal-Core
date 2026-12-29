// Core 1.4.0 (Vonn's extra, 20 Dec): "Save before closing an emulator". Close skips the emulator's prompts, so
// before a manual close of an emulated game, Core asks the emulator for a save state first
// (src-tauri/src/eternal/emu_save.rs). On by default (Settings › Emulation). store.ts's closeRunning calls this
// with one line; whatever happens here, the close goes on.
import { reportTitle } from "../adult/adult"; // Core 3.5.0 (drawing 61): notices never name an adult game
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { gameById } from "../../store";
import { isEmulatedGame } from "../../views/libraryView";
import { gamePref } from "./prefs";
import { isParked } from "../resume/parked";
import { quiet, reportProblem } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed
import { coreLog } from "../downloads/log";
import { closeSaveWords } from "./closeSaveWords";

export async function saveBeforeClose(id: string): Promise<void> {
  // Core 2.1.0: a suspended game is let go first, so it hears the save and the close (resume/api.ts, resume.rs).
  if (isTauri && isParked(id)) await import("@tauri-apps/api/core").then(({ invoke }) => invoke("plugin:eternal|resume_release", { id })).catch(quiet("resume", "a suspended game wasn't let go before closing"));
  const game = gameById(id);
  if (!isTauri || !game || !isEmulatedGame(game) || !gamePref("saveBeforeClose")) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const saved = await invoke<{ state: string; emulator: string | null }>("plugin:eternal|emulator_save_state");
    // Core 3.5.0 (his 3.4.0 tour, item 4: "don't need notification that it was saved on close, just if something went
    // wrong"): a save that worked goes only to the log; a save that didn't, or two emulators running, is said once.
    const words = closeSaveWords(saved.state, reportTitle(game), saved.emulator);
    coreLog(words ? "warn" : "info", `[core:save] save before close: ${game.name}: ${saved.state}${saved.emulator ? ` (${saved.emulator})` : ""}`);
    if (words) reportProblem({ area: "saves", gameId: id, what: t(words.what, { name: reportTitle(game) }), why: t(words.why, { emulator: saved.emulator ?? "" }) });
  } catch (error) {
    reportProblem({ area: "saves", gameId: id, what: t("{name} closed without a save state", { name: reportTitle(game) }),
      why: t("Core couldn't ask the emulator just now. The game's own saves are as it last wrote them."), error });
  }
}
