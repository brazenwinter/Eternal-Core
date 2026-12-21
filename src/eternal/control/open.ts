// Core Control's full page opens over whatever tab is showing: from the Control Center widget (Start), the game
// page's Controller tile (A, Changes apply to: this game only), Settings › Controllers, or the route "control".
import { create } from "zustand";
import { useStore } from "../../store";

export type ControlPageOptions = {
  /** The controller to show (its key), else P1. */
  pad?: string | null;
  /** The game the page is about (Changes apply to: this game only), if any. */
  game?: { id: string; name: string } | null;
  /** Open straight on the tester. */
  tester?: boolean;
};

export const useControlPage = create<{ open: boolean; options: ControlPageOptions }>(() => ({ open: false, options: {} }));

export function openControlPage(options: ControlPageOptions = {}) {
  useStore.setState({ overlay: null });
  useControlPage.setState({ open: true, options });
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
