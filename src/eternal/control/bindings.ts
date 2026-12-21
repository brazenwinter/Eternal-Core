// The words for Core Control's bindings, and the remap list: Xbox buttons and sticks, keyboard keys, mouse
// buttons and wheel, or nothing (Mark II spec › What you can change in 2.0.0).
import { t } from "../../i18n";

export type Choice = { value: string; label: string; group: "pad" | "stick" | "key" | "mouse" | "none" };

const PAD: [string, string][] = [
  ["a", "A"], ["b", "B"], ["x", "X"], ["y", "Y"], ["lb", "LB"], ["rb", "RB"], ["lt", "LT"], ["rt", "RT"], ["l3", "Left stick press"],
  ["r3", "Right stick press"], ["up", "D-pad up"], ["down", "D-pad down"], ["left", "D-pad left"], ["right", "D-pad right"], ["view", "View"], ["menu", "Menu"],
];
const STICK: [string, string][] = [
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
const MOUSE: [string, string][] = [
  ["left", "Left click"], ["right", "Right click"], ["middle", "Middle click"], ["x1", "Mouse back"], ["x2", "Mouse forward"],
  ["wheel_up", "Wheel up"], ["wheel_down", "Wheel down"],
];

export function bindingLabel(binding: string | undefined): string {
  if (!binding || binding === "none") return t("Nothing");
  const [kind, value] = binding.split(":");
  if (kind === "pad") return t(PAD.find(([id]) => id === value)?.[1] ?? value.toUpperCase());
  if (kind === "stick") return t(STICK.find(([id]) => id === value)?.[1] ?? value);
  if (kind === "key") return KEYS.find(([vk]) => vk === Number(value))?.[1] ?? t("Key {n}", { n: value });
  if (kind === "mouse") return t(MOUSE.find(([id]) => id === value)?.[1] ?? value);
  return binding;
}

/** Everything a control can send, in the order the list shows. `sticks` limits stick directions to the sticks the
 *  game's pad has (all Xbox sticks: the virtual pad always has both). */
export function choices(): Choice[] {
  return [
    ...PAD.map(([id, label]) => ({ value: `pad:${id}`, label: t(label), group: "pad" as const })),
    ...STICK.map(([id, label]) => ({ value: `stick:${id}`, label: t(label), group: "stick" as const })),
    ...KEYS.map(([vk, label]) => ({ value: `key:${vk}`, label, group: "key" as const })),
    ...MOUSE.map(([id, label]) => ({ value: `mouse:${id}`, label: t(label), group: "mouse" as const })),
    { value: "none", label: t("Nothing"), group: "none" as const },
  ];
}

/** What a control sends when nothing is set (it sends itself). */
export function defaultBinding(control: string): string {
  if (["a", "b", "x", "y", "lb", "rb", "lt", "rt", "l3", "r3", "up", "down", "left", "right", "view", "menu"].includes(control)) return `pad:${control}`;
  return "none";
}
