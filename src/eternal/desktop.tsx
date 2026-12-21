// Core 2.0.0: the Windows desktop from Core, and Core back on top. The Tools widget (ToolsPage,
// src/eternal/controlCenter/tools.tsx) has two rows for it; the same two commands are the MCP tools
// show_desktop / restore_core (src-tauri/src/eternal/desktop.rs).
//
// desktop_show puts the Windows desktop in front: in Gaming Mode Core releases the screen (Explorer
// comes back, Core minimises); in Desktop Mode Core just minimises. desktop_restore brings Core back:
// in Gaming Mode it takes the screen again (fullscreen, shell takeover); otherwise it un-minimises and
// focuses Core's window. Both answer whether anything changed.
import { errorText, t } from "../i18n";
import { useRuntimeMode } from "../runtimeMode";
import { toast } from "../store";
import { core } from "./coreApi";

/** The Tools widget's two rows: their id and the command behind each. */
export type DesktopAction = "show-desktop" | "restore-core";

const FAILED: Record<DesktopAction, string> = {
  "show-desktop": "Could not show the desktop",
  "restore-core": "Could not bring Core back",
};

export async function desktopAction(action: DesktopAction): Promise<boolean> {
  try { return await core<boolean>(action === "show-desktop" ? "desktop_show" : "desktop_restore"); }
  catch (error) {
    toast(errorText(error) || t(FAILED[action]), "warn");
    throw error;
  }
}

/**
 * The Control Center's action row: "Show desktop" (Gaming Mode) / "Minimize" (Desktop Mode) beside
 * "Switch to Desktop Mode". The Tools widget already has the two rows; this is the same desktop_show command.
 * The label is the phrase for the mode in front of the player; the id stays the same in both modes.
 * QuickMenu spreads the result into its items, and its activate() closes the panel (`leave(run)`) before the
 * action runs: in Gaming Mode desktop_show releases the screen (Explorer comes back, Core minimises); in
 * Desktop Mode it just minimises Core. "Back to Core" stays in the Tools widget and the MCP tools.
 */
export function useDesktopQuickItem(): { id: string; icon: string; label: string; run: () => void }[] {
  const gaming = useRuntimeMode((state) => !!state.mode?.active);
  return [{ id: "core-desktop", icon: "core-desktop", label: t(gaming ? "Show desktop" : "Minimize"),
    run: () => void desktopAction("show-desktop").catch(() => {}) }];
}

/** The Show desktop button's mark: a monitor with an arrow leaving it (out to the desktop). */
export const DESKTOP_ICON = <><rect x="3" y="5" width="18" height="11" rx="1.5" /><path d="M9.5 20.5h5M12 16v4.5M13.5 13l2-2-2-2M15.5 11H9.5" /></>;

/** The two Tools rows: Show desktop first in Gaming Mode, Back to Core first otherwise. */
export function desktopToolsRows(leave: (run: () => void, restore?: boolean, showMain?: boolean) => void,
  gaming: boolean): { id: DesktopAction; label: string; detail: string; run: () => void }[] {
  const show = { id: "show-desktop" as const, label: t("Show desktop"),
    detail: t("The Windows desktop in front; Core steps back"),
    run: () => leave(() => void desktopAction("show-desktop").catch(() => {}), false) };
  const back = { id: "restore-core" as const, label: t("Back to Core"),
    detail: t("Core in front again, over the desktop or the game"),
    run: () => leave(() => void desktopAction("restore-core").catch(() => {}), false) };
  return gaming ? [show, back] : [back, show];
}
