// Core 3.3.0 (tour32/causes/F-screencontrols.md, board Tour32Second, his "Lock in both"): Home twice moves the controller
// to the other screen while the monitor is on. The native Home reader tells a double press apart before anything opens
// (src-tauri/src/eternal/home_keys.rs DoubleHome) and Rust keeps which screen each controller is on
// (src-tauri/src/eternal/control/screens.rs): in a Core Control game its virtual pad rests; with Steam Input or "Game sees
// your controller" the real pad is hidden while it's on the monitor, so the game sees it unplugged. Here the page draws:
// - the glow as Home goes down while the first tap waits (within 50 ms): on the TV in Core's own window when Core is in
//   front, in the notice window above the game when a game is, and on the monitor through the dock;
// - the marker where the controller lands: on the dock "Controller N is here" with a glow along the top, on the TV a 2 s notice.
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { notify, useNotifications } from "../../notifications";
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import { markerDetail, markerText, tvNoticeText, type ControllerMoved } from "./secondRules.ts";
import "./homeGlow.css";

function mark(moved: ControllerMoved) {
  const text = t(markerText(moved));
  const detail = markerDetail(moved) ? t(markerDetail(moved)) : undefined;
  if (moved.screen === "monitor" && !moved.stays && !moved.all) {
    // The dock shows it with a glow along the top for 2 s (Dock.tsx); a dock that isn't up shows nothing, so say it on the TV too.
    void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", "core-dock-marker", { text, detail })).catch(() => {});
  }
  notify(t(tvNoticeText(moved)), "info", "system", false, { duration: detail ? 3500 : 2000, overGame: true, detail });
}

/** The page's own call: moves the controller that pressed Home last (the native double press does this by itself). */
export async function moveController() {
  if (!isTauri) return;
  await core<ControllerMoved | null>("core_controller_move").catch(() => null); // Rust tells the page ("core-controller-screen")
}

let glowAt = 0;
/** A soft glow along the top of the TV: in Core's window when Core is in front, above the game when a game is. */
function glowOnTv() {
  const now = Date.now();
  if (now - glowAt < 120) return; // the same press told twice
  glowAt = now;
  if (document.hasFocus()) {
    const glow = document.createElement("div");
    glow.className = "core-home-glow";
    glow.setAttribute("aria-hidden", "true");
    document.body.appendChild(glow);
    window.setTimeout(() => glow.remove(), 900);
    return;
  }
  // The game is in front and Core's window is behind it: the notice window above the game draws it (NoticeOverlay.tsx).
  const { global } = useNotifications.getState();
  void import("@tauri-apps/api/core").then(({ invoke }) => invoke("notice_overlay_show", {
    notice: { id: `core-home-glow-${now}`, text: "Home", tone: "info", category: "system", at: now, theme: global.theme,
      position: global.position, stay: 1200, media: { homeGlow: true, silent: true } }, stay: 1200,
  })).catch(() => {});
}

let watching = false;
/** The marker for every move Rust makes, the glow for every first press while the monitor is on. */
export function watchControllerScreens() {
  if (!isTauri || watching) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => Promise.all([
    listen<ControllerMoved>("core-controller-screen", ({ payload }) => {
      if (!payload) return;
      coreLog("info", `[core:screens] the page heard: ${payload.all ? "every controller back on the TV" : payload.stays
        ? `controller ${payload.player} stays on the TV` : `controller ${payload.player} on the ${payload.screen}`}`);
      mark(payload);
    }),
    listen<{ screen: "tv" | "monitor" }>("core-home-glow", ({ payload }) => { if (payload?.screen !== "monitor") glowOnTv(); }),
  ])).catch(() => {});
}
