// Core Control's full page opens over whatever tab is showing: from the Control Center widget (Start), the game
// page's Controller tile (A, Changes apply to: this game only), Settings › Controllers, or the route "control".
import { create } from "zustand";
import { api } from "../../api";
import { useStore } from "../../store";

export type ControlPageOptions = {
  /** The controller to show (its key), else P1. */
  pad?: string | null;
  /** The game the page is about (Changes apply to: this game only), if any. */
  game?: { id: string; name: string } | null;
  /** Open straight on the tester. */
  tester?: boolean;
  /** Core 2.5.0: where it was opened from ("game page", "Control Center", "settings", ...), for the log and the look (over a
   *  game's page it draws on a dimmed copy of it). Worked out when not given. */
  from?: string;
};

/** Where the page is being opened from, as the log says it. */
export function openedFrom(options: ControlPageOptions, state: { detailsId: string | null; overlay: unknown; view: string }): string {
  if (options.from) return options.from;
  if (options.game || state.detailsId) return "game page";
  if (state.overlay === "menu") return "Control Center";
  return options.tester ? `${state.view} (tester)` : state.view;
}

export const useControlPage = create<{ open: boolean; options: ControlPageOptions }>(() => ({ open: false, options: {} }));

/** The controller the Control Center widget shows, so hold Start opens the full page on it (2.1.0). Kept for a few
 *  seconds after the widget goes, since the Control Center closes before the page opens. */
let widgetPad: { key: string; at: number } | null = null;
const WIDGET_PAD_MS = 5000;
export function rememberWidgetPad(key: string | null) { widgetPad = key ? { key, at: Date.now() } : widgetPad && { ...widgetPad, at: Date.now() }; }

export function openControlPage(options: ControlPageOptions = {}) {
  const recent = widgetPad && Date.now() - widgetPad.at < WIDGET_PAD_MS ? widgetPad.key : null;
  const from = openedFrom(options, useStore.getState());
  api.log("info", `[core:control] page opened from ${from}`);
  useStore.setState({ overlay: null });
  const chosen = { ...options, from };
  useControlPage.setState({ open: true, options: options.pad === undefined && recent ? { ...chosen, pad: recent } : chosen });
}

export function closeControlPage() { useControlPage.setState({ open: false }); }

/** Main window only: the route "control" asked for by name (src/eternal/routes.ts). */
export function watchControlRoute() {
  window.addEventListener("core:open-route", (event) => {
    const route = (event as CustomEvent<{ route?: string }>).detail?.route;
    if (route !== "control" && route !== "control-tester") return;
    event.preventDefault();
    openControlPage({ tester: route === "control-tester" });
  });
}
