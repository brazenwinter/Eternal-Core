// When Core can't drive Steam's updates itself (Steam's background update control is off), Steam's own
// Downloads page takes the update, with one calm line instead of a warning. This is Aster's behaviour,
// so it's also kept for Aster's developers (docs/eternal/FOR-ASTER.md, entries 5 and 6).
//
// 1.3.0: every Steam route goes through here, not three of them. Aster's own error ("Steam's background
// update control isn't available", in English or translated) is never shown: `toast` in store.ts asks
// `steamHandoffNotice` first, so a route that isn't hooked yet (Vonn saw it on Home after starting a
// download) still gets the hand-off.
import { t } from "../../i18n";
import { notify } from "../../notifications";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

const UNAVAILABLE = "Steam's background update control isn't available";
const LINES = [
  "Steam's Downloads page is open. Finish the update there.",
  "Over to Steam's Downloads page for this one. Finish it there.",
];
let lastHandoff = 0;
let line = 0;

/** Steam's Downloads page, for his press or the hand-off. Aster 1.1 dropped its own command for it; Core keeps one. */
export async function openSteamDownloads(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<void>("plugin:eternal|steam_downloads_open");
}

function mentionsUnavailable(text: string) {
  return text.includes(UNAVAILABLE) || text.includes(t(UNAVAILABLE));
}

function handOff() {
  // Several routes can fail on the same press (Update all, then each row): one page, one line.
  const now = Date.now();
  if (now - lastHandoff < 8000) return;
  lastHandoff = now;
  void openSteamDownloads().catch(quiet("steam", "Steam's downloads page didn't open"));
  notify(t(LINES[line++ % LINES.length]), "info", "installs");
}

/** True when it handed the update to Steam, so the caller skips its own warning. */
export function steamHandoff(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (!mentionsUnavailable(text)) return false;
  handOff();
  return true;
}

/** The last guard, in `toast`: a notice carrying Aster's raw error becomes the hand-off instead. */
export function steamHandoffNotice(text: unknown): boolean {
  if (typeof text !== "string" || !mentionsUnavailable(text)) return false;
  handOff();
  return true;
}
