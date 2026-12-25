// Core 3.3.0 (board T25MouseMode): what the pill says when Home + R3 turns the mouse and keyboard mode on or off
// (guide.rs, "aster-pad-control-toggle": true on, false off, null: Core itself is in front). It goes out as a notice, so it
// shows over the program in front (components/NoticeOverlay.tsx) and under the clock on Core's own pages (NoticeDrop.tsx);
// MousePill.tsx draws it. Aster mode keeps Aster's own signs. Called from store.ts.
import { timeText } from "../../clock";
import { t } from "../../i18n";
import { notify } from "../../notifications";
import { useStore } from "../../store";
import { coreMarksOn } from "../shell/marks";

const PILL_MS = 3000;

export function coreMousePill(payload: unknown): boolean {
  if (!coreMarksOn()) return false;
  const on = payload === true, core = payload !== true && payload !== false;
  notify(on ? t("Mouse and keyboard on") : core ? t("Core already works with the controller") : t("Mouse and keyboard off"),
    "info", "system", false, { overGame: true, duration: PILL_MS, padControl: { mouse: on, core: {
      at: timeText(new Date(), useStore.getState().settings?.aster?.timeFormat), line: on ? t("Home + R3 to stop") : undefined } } }, "top-right");
  return true;
}
