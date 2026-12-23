// Core Control's binding vocabulary as plain data (Core 2.5.0), with no React and no i18n, so node tests load it as it is
// (pickerModel.test.mjs). bindings.ts puts words on it; pickerModel.ts groups it for "What should RB do?" (board
// T24ControlRemap). Bindings are the strings Rust reads (src-tauri/src/eternal/control/model.rs `valid_binding`).

/** Xbox buttons (the virtual pad is an Xbox pad), in the order the Buttons group lists them. */
export const PAD: [string, string][] = [
  ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "LB"], ["rb", "RB"], ["l3", "Left stick press"], ["r3", "Right stick press"],
  ["up", "D-pad up"], ["down", "D-pad down"], ["left", "D-pad left"], ["right", "D-pad right"], ["view", "View"], ["menu", "Menu"],
];
/** A full trigger pull, in Sticks and triggers. */
export const TRIGGERS: [string, string][] = [["lt", "LT"], ["rt", "RT"]];
export const STICK: [string, string][] = [
  ["ls_up", "Left stick up"], ["ls_down", "Left stick down"], ["ls_left", "Left stick left"], ["ls_right", "Left stick right"],
  ["rs_up", "Right stick up"], ["rs_down", "Right stick down"], ["rs_left", "Right stick left"], ["rs_right", "Right stick right"],
];
/** Keyboard keys by Windows virtual-key code. */
export const KEYS: [number, string][] = [
  [0x20, "Space"], [0x0d, "Enter"], [0x1b, "Esc"], [0x09, "Tab"], [0x10, "Shift"], [0x11, "Ctrl"], [0x12, "Alt"], [0x08, "Backspace"],
  ...Array.from("WASDQERFTGZXCVBHMIJKLNOPUY", (letter) => [letter.charCodeAt(0), letter] as [number, string]),
  ...Array.from({ length: 10 }, (_, n) => [0x30 + ((n + 1) % 10), String((n + 1) % 10)] as [number, string]),
  [0x26, "Up arrow"], [0x28, "Down arrow"], [0x25, "Left arrow"], [0x27, "Right arrow"],
  ...Array.from({ length: 12 }, (_, n) => [0x70 + n, `F${n + 1}`] as [number, string]),
  [0x14, "Caps Lock"], [0xc0, "`"], [0x2d, "Insert"], [0x2e, "Delete"], [0x24, "Home key"], [0x23, "End"], [0x21, "Page Up"], [0x22, "Page Down"],
];
export const MOUSE: [string, string][] = [
  ["left", "Left click"], ["right", "Right click"], ["middle", "Middle click"], ["x1", "Mouse back"], ["x2", "Mouse forward"],
  ["wheel_up", "Wheel up"], ["wheel_down", "Wheel down"],
];
/** Media and volume keys (sent by virtual key; Rust inject.rs `by_virtual_key`). */
export const MEDIA: [number, string][] = [
  [0xb3, "Play or pause"], [0xb0, "Next track"], [0xb1, "Previous track"], [0xb2, "Stop"],
  [0xaf, "Volume up"], [0xae, "Volume down"], [0xad, "Mute"],
];
/** Core's own actions a button can do in a game (Rust mod.rs `core_action`). */
export const CORE_ACTIONS: [string, string, string][] = [
  ["panel", "Open the Control Center", "As Home does"],
  ["switcher", "Your windows", "As holding Home does"],
  ["screenshot", "Take a screenshot", "Saved with your captures"],
  ["record", "Record a clip", "Press again to stop"],
];

/** The keyboard as a keyboard: rows of [virtual key, cap, width in keys]. */
export const KEYBOARD: [number, string, number][][] = [
  [[0x1b, "Esc", 1], ...Array.from({ length: 12 }, (_, n) => [0x70 + n, `F${n + 1}`, 1] as [number, string, number])],
  [[0xc0, "`", 1], ...Array.from({ length: 10 }, (_, n) => [0x30 + ((n + 1) % 10), String((n + 1) % 10), 1] as [number, string, number]), [0x08, "Backspace", 2]],
  [[0x09, "Tab", 1.5], ...Array.from("QWERTYUIOP", (letter) => [letter.charCodeAt(0), letter, 1] as [number, string, number])],
  [[0x14, "Caps", 1.75], ...Array.from("ASDFGHJKL", (letter) => [letter.charCodeAt(0), letter, 1] as [number, string, number]), [0x0d, "Enter", 1.75]],
  [[0x10, "Shift", 2.25], ...Array.from("ZXCVBNM", (letter) => [letter.charCodeAt(0), letter, 1] as [number, string, number]), [0x26, "↑", 1]],
  [[0x11, "Ctrl", 1.5], [0x12, "Alt", 1.5], [0x20, "Space", 4], [0x25, "←", 1], [0x28, "↓", 1], [0x27, "→", 1]],
  [[0x2d, "Insert", 1.5], [0x2e, "Delete", 1.5], [0x24, "Home", 1.5], [0x23, "End", 1.5], [0x21, "Pg Up", 1.5], [0x22, "Pg Dn", 1.5]],
];

/** What a control sends when nothing is set (it sends itself). */
export function defaultBinding(control: string): string {
  if (["a", "b", "x", "y", "lb", "rb", "lt", "rt", "l3", "r3", "up", "down", "left", "right", "view", "menu"].includes(control)) return `pad:${control}`;
  return "none";
}

/** One spelling for a binding (a hand-edited or older profile may say "pad:RT" or " pad:rt"). */
export function normalBinding(binding: string | undefined | null): string {
  const text = (binding ?? "").trim();
  if (!text) return "none";
  const at = text.indexOf(":");
  if (at < 0) return text.toLowerCase();
  const kind = text.slice(0, at).toLowerCase();
  const value = text.slice(at + 1).trim();
  return `${kind}:${kind === "key" ? String(Number(value)) : value.toLowerCase()}`;
}

/** True when the binding really changes what the control does (2.5.0: the "RT RT" callout came from a binding that only
 *  looked different). */
export function isRemap(control: string, binding: string | undefined | null): boolean {
  if (binding == null) return false;
  return normalBinding(binding) !== normalBinding(defaultBinding(control));
}
