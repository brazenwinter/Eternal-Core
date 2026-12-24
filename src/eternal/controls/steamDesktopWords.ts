// Core 3.1.0 (review A6, "X on the Steam Controller opens Steam's keyboard"): the words for Settings › Controllers'
// "Steam's Desktop layout" row, from Rust's status (src-tauri/src/eternal/steam_desktop.rs). Pure, so node tests read it.
// Core 3.2.0 (3.1.0 tour P3): Steam's own default layout is quieted too, at a quiet moment Core picks (steam_quiet.rs).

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
    description: "Steam's layout comes back when Gaming Mode is off. The trackpads and the mouse stay as they were.",
    value: "Check", restart: false };
  // Core 3.2.0 (P3): Core quiets his layout, or Steam's own default when he has none, at the next quiet moment.
  if (status.waitingForSteam) return {
    detail: `${said}. Core quiets ${status.source === "steam" ? "Steam's default layout" : "your layout"} at the next quiet moment`,
    description: "Steam takes it only while closed: before it starts, or in a quiet restart in the background with nothing running. Press once and Core does that by itself from now on. The file is copied first and comes back when Gaming Mode is off.",
    value: "Restart Steam quietly", restart: true };
  if (status.source === "steam" && bound.length) return {
    detail: `${said} (Steam's own Desktop layout)`,
    description: `Core quiets it while Gaming Mode is on. ${UNBIND_STEPS}`,
    value: "Check", restart: false };
  if (bound.length) return { detail: said, description: UNBIND_STEPS, value: "Check", restart: false };
  return { detail: "No face button opens anything in Steam", description: "Steam's Desktop layout drives the Steam Controller when no game is open.", value: "Check", restart: false };
}
