// Core 3.1.0 (review A6, "X on the Steam Controller opens Steam's keyboard"): the words for Settings › Controllers'
// "Steam's Desktop layout" row, from Rust's status (src-tauri/src/eternal/steam_desktop.rs). Pure, so node tests read it.

export type SteamDesktopStatus = {
  steamInstalled: boolean;
  steamRunning: boolean;
  active: boolean;
  bound: { button: string; action: string }[];
  source: "his" | "steam" | "none";
  quiet: boolean;
  waitingForSteam: boolean;
};

/** Steam's action names, said plainly. */
const ACTIONS: Record<string, string> = {
  SHOW_KEYBOARD: "Steam's keyboard",
  SCREENSHOT: "a Steam screenshot",
  SHOW_SCREENSHOTS: "Steam's screenshots",
  SHOW_STEAM_UI: "Steam's window",
  TOGGLE_MAGNIFIER: "Steam's magnifier",
  QUICK_ACCESS_MENU: "Steam's quick menu",
};

export function actionWords(action: string): string {
  const key = action.trim().split(/\s+/)[0]?.toUpperCase() ?? "";
  return ACTIONS[key] ?? "a Steam action";
}

export const UNBIND_STEPS = "In Steam: Settings › Controller › Desktop Layout › Edit Layout, then set X and Y to nothing and save.";

export type SteamDesktopRow = { detail: string; description: string; value: string; restart: boolean };

/** The row's words. Null when Steam isn't on this PC (no row). */
export function steamDesktopRow(status: SteamDesktopStatus | null): SteamDesktopRow | null {
  if (!status) return { detail: "Checking…", description: UNBIND_STEPS, value: "Check", restart: false };
  if (!status.steamInstalled) return null;
  const bound = status.bound.map((b) => `${b.button} opens ${actionWords(b.action)}`);
  const said = bound.length ? `${bound.join(", ")} when no game is open` : "";
  if (status.quiet) return {
    detail: "Quiet while Gaming Mode is on: X and Y do nothing in Steam's Desktop layout",
    description: "Your own layout comes back when Gaming Mode is off. The trackpads and the mouse stay as you set them.",
    value: "Check", restart: false };
  if (status.waitingForSteam) return {
    detail: `${said}. Core quiets it once Steam closes`,
    description: "Restart Steam quietly to do it now: it starts again in the background, its window stays away. Your layout is copied first and comes back when Gaming Mode is off.",
    value: "Restart Steam quietly", restart: true };
  if (status.source === "steam" && bound.length) return {
    detail: `${said} (Steam's own Desktop layout)`,
    description: `${UNBIND_STEPS} Core changes only a layout you saved yourself, never Steam's own.`,
    value: "Check", restart: false };
  if (bound.length) return { detail: said, description: UNBIND_STEPS, value: "Check", restart: false };
  return { detail: "No face button opens anything in Steam", description: "Steam's Desktop layout drives the Steam Controller when no game is open.", value: "Check", restart: false };
}
