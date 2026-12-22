// Core 2.2.0: a Steam Controller outside a Steam game is driven by Steam's Desktop layout, which types keys and moves
// the mouse instead of being a gamepad, so Core saw a keyboard and showed keyboard prompts. While a Steam Controller
// is connected and Steam runs, the keys that layout sends (and the pointer its trackpad moves) count as the
// controller, with its own prompts. A key only a real keyboard sends (a letter, a digit) is the keyboard: after one,
// keys count as the keyboard again for a while. No imports, so node's test runner loads it as it stands.

/** The keys Steam's Desktop layout sends from the controller's buttons, pads and sticks (Valve's default layout and
 *  the usual edits of it): navigation and editing keys, never letters or digits. */
export const STEAM_DESKTOP_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", " ", "Tab", "Backspace", "Delete",
  "PageUp", "PageDown", "Home", "End", "Shift", "Control", "Alt", "Meta", "ContextMenu",
  "AudioVolumeUp", "AudioVolumeDown", "AudioVolumeMute", "MediaPlayPause", "MediaTrackNext", "MediaTrackPrevious",
  "BrowserBack", "BrowserForward",
]);

/** How long one real keystroke keeps every key reading as the keyboard. */
export const REAL_KEYBOARD_MS = 90_000;

export type SteamKeysState = {
  /** A Steam Controller is connected (by Valve's ids). */
  controller: boolean;
  /** Steam runs, so its Desktop layout is what the controller sends. */
  steam: boolean;
  /** When a key only a keyboard sends was last pressed (performance.now()), or -Infinity. */
  realKeyboardAt: number;
};

/** A key that a real keyboard, not Steam's layout, sent: one printable character other than a space. */
export function onlyKeyboardSends(key: string): boolean {
  return [...key].length === 1 && key !== " ";
}

/** This key comes from the Steam Controller. `typing`: a text field has focus (then it's the keyboard). */
export function keyFromSteamController(state: SteamKeysState, key: string, now: number, typing = false): boolean {
  if (!state.controller || !state.steam || typing) return false;
  if (!STEAM_DESKTOP_KEYS.has(key)) return false;
  return now - state.realKeyboardAt >= REAL_KEYBOARD_MS;
}

/** The pointer moving now is the controller's trackpad, not a mouse (same rule: no real keyboard lately). */
export function pointerFromSteamController(state: SteamKeysState, now: number): boolean {
  return state.controller && state.steam && now - state.realKeyboardAt >= REAL_KEYBOARD_MS;
}
