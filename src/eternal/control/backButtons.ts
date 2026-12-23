// Core 3.0.0 (Mark III plan, DualSense, "Your back button kit"): his DualSense has eXtremeRate's RISE4 back kit. Its buttons copy
// one of the controller's own (set on the controller itself), so Windows and Core only ever see the copied button. Core shows
// all four on the back picture, with what each copies as he set it (he can change the words here; nothing reaches the pad).
// Left and right are as you hold it. His words, 23 Dec: "Large are A on left B on right others are unmapped".
// Pure, for node tests.

export type BackButton = { id: "pl" | "pr" | "k3" | "k4"; name: string; copies: string };

/** What each back button copies before he changes it: the left paddle Cross (Core's `a`), the right one Circle (`b`). */
export const DUALSENSE_BACK: readonly BackButton[] = [
  { id: "pl", name: "Left paddle", copies: "a" }, { id: "pr", name: "Right paddle", copies: "b" },
  { id: "k3", name: "K3", copies: "" }, { id: "k4", name: "K4", copies: "" },
];

/** The buttons a back button can copy (Core's ids), in the order the choice steps through them; "" is not set. */
export const COPYABLE: readonly string[] = ["", "a", "b", "x", "y", "lb", "rb", "lt", "rt", "l3", "r3", "up", "down", "left", "right", "touchpad"];

/** His back buttons with what each copies (his saved words first). */
export function backButtons(saved: Readonly<Record<string, string>> | null | undefined): BackButton[] {
  return DUALSENSE_BACK.map((button) => ({ ...button, copies: COPYABLE.includes(saved?.[`dualsense.${button.id}`] ?? "\u0000") ? saved![`dualsense.${button.id}`] : button.copies }));
}

/** The back buttons to light with the controls lit now (pressing a paddle reaches Core as the button it copies). */
export function litBackButtons(lit: Iterable<string>, saved: Readonly<Record<string, string>> | null | undefined): Set<string> {
  const on = new Set(lit);
  return new Set(backButtons(saved).filter((button) => button.copies && on.has(button.copies)).map((button) => button.id));
}
