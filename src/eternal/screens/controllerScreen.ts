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
import { notify } from "../../notifications";
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import { markerDetail, markerText, tvNoticeText, type ControllerMoved } from "./secondRules.ts";
import { playersAfter, useDockHands } from "./dock/dockPage";
import "./homeGlow.css";

/** Core 4.0.0 (board M40Motion2, "Your controller changes screens"): the red edge drops off the TV (300 ms) as it lands on the
 *  monitor (the dock draws that half). Only while Core's own window shows on the TV; over a game the TV draws nothing. With
 *  Windows' animations off it only fades. */
function dropEdge() {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const edge = document.createElement("div");
  edge.setAttribute("aria-hidden", "true");
  Object.assign(edge.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "2147483000",
    boxShadow: "inset 0 0 0 8px #E0314A, inset 0 0 70px rgb(224 49 74 / .35)" });
  document.body.append(edge);
  const frames = reduced ? [{ opacity: 1 }, { opacity: 1, offset: .3 }, { opacity: 0 }]
    : [{ opacity: 1, transform: "none" }, { opacity: 1, transform: "none", offset: .3 }, { opacity: 0, transform: "translateY(160px)" }];
  const done = () => edge.remove();
  const motion = edge.animate(frames, { duration: 430, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
  motion.onfinish = done;
  window.setTimeout(done, 1500);
}

function mark(moved: ControllerMoved) {
  const text = t(markerText(moved));
  const detail = markerDetail(moved) ? t(markerDetail(moved)) : undefined;
  if (moved.screen === "monitor" && !moved.stays && !moved.all) dropEdge();
  if (moved.screen === "monitor" && !moved.stays && !moved.all) {
    // Reaches a dock that is already up; one that comes up for this controller shows the red edge (T34Dock) instead.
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
      // 3.5.0 (tour 3): the dock shows the moment a controller lands there (DockFeed.tsx reads this).
      useDockHands.setState({ players: playersAfter(useDockHands.getState().players, payload) });
      mark(payload);
    }),
    // 3.4.0 (his 26 Dec 1:10 AM yes): no glow at the top on Home's first press any more (it read as a flash, and it went
    // through the notice window, which then showed an old volume); Home twice still moves the controller.
  ])).catch(() => {});
}
