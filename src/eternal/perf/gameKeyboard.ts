// Core 3.4.0 (board M34Keys): what the page says when hold Home + Y over a game doesn't open Core's keyboard. Rust decides
// (src-tauri/src/eternal/game_keyboard.rs) and tells the page; the line is drawn above the game by the notice window.
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { useNotifications } from "../../notifications";
import { coreLog } from "../downloads/log";

type Answer = { opened: boolean; refused?: "anti-cheat" | "unknown" | "not-in-front" | null; antiCheat?: string | null };

/** The line for a keyboard that stayed closed, or null when nothing needs saying. */
export function keyboardRefusal(answer: Answer): { text: string; detail: string } | null {
  if (answer.opened || !answer.refused) return null;
  if (answer.refused === "anti-cheat") return { text: t("Core won't type into this game"), detail: t("It has anti-cheat. Message a friend instead") };
  if (answer.refused === "unknown") return { text: t("Core won't type into this game"), detail: t("Core couldn't check it for anti-cheat") };
  return null;
}

let watching = false;
export function watchGameKeyboard() {
  if (!isTauri || watching) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<Answer>("core-game-keyboard", ({ payload }) => {
    const line = payload && keyboardRefusal(payload);
    if (!line) return;
    coreLog("info", `[core:keys] said over the game: ${line.text}`);
    const now = Date.now();
    const { global } = useNotifications.getState();
    void import("@tauri-apps/api/core").then(({ invoke }) => invoke("notice_overlay_show", {
      notice: { id: `core-keys-${now}`, text: line.text, tone: "info", category: "system", at: now,
        theme: global.theme, position: global.position, stay: 4000, media: { detail: line.detail } }, stay: 4000,
    })).catch(() => {});
  })).catch(() => {});
}
