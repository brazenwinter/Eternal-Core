// What each of Vonn's nine controllers has (Mark II spec › Controller pages): its controls with their names on that
// pad, whether it gets a Back view (only pads with controls on the back or underside: both Steam Controllers, the
// Pro 3, the N64 pad's Z, and the Wii Remote's B), its triggers and rumble, and where each part sits in its drawing
// (viewBox 640 × 360, front and back). Any other pad is drawn as a generic pad from what SDL reports.
import type { Kind } from "./api";
import { pad as dualsense } from "./pads/dualsense";
import { pad as xbox } from "./pads/xbox";
import { pad as steam2026 } from "./pads/steam2026";
import { pad as pro3 } from "./pads/pro3";
import { pad as arcade } from "./pads/arcade";
import { pad as n64 } from "./pads/n64";
import { pad as gamecube } from "./pads/gamecube";
import { pad as wiimote } from "./pads/wiimote";
import { pad as generic } from "./pads/generic";
import { pad as guitar } from "./pads/guitar"; // Core 3.1.0: his CRKD Gibson guitar
import type { Pad } from "./pads/types";

export type { Part, Pad } from "./pads/types";

// One file per controller (src/eternal/control/pads/), so a traced drawing of one pad drops in without touching the others.
// 2.3.0: the original (2015) Steam Controller has no drawing of its own any more (he doesn't own one); one shows as a
// generic pad under its own name.
const steam: Pad = { ...generic, kind: "steam", label: "Steam Controller" };
export const PADS: Record<Kind, Pad> = { dualsense, xbox, steam, steam2026, pro3, arcade, n64, gamecube, wiimote, guitar, generic };

/** Core's own buttons: never remapped, Home and capture never reach a game (tour review, 20 Dec). */
export const CORE_OWNED = ["home", "capture", "view", "menu"] as const;
export const isCoreOwned = (id: string) => (CORE_OWNED as readonly string[]).includes(id);

/** SDL3 gamepad button index of each control (the bits in a live pad's `buttons`). Core 3.0.0 (review B8): the Steam
 *  Controller's "⋯" (`misc2`) is bit 26, where Rust moves it from SDL's MISC1 (src-tauri/src/eternal/pads.rs), so it's its own
 *  button; `extra` is SDL's MISC2 (21), the GameCube pad's round button if Windows sends it. */
export const SDL_INDEX: Record<string, number> = {
  a: 0, b: 1, x: 2, y: 3, view: 4, home: 5, menu: 6, l3: 7, r3: 8, lb: 9, rb: 10, up: 11, down: 12, left: 13, right: 14,
  capture: 15, r4: 16, l4: 17, r5: 18, l5: 19, touchpad: 20, extra: 21, misc2: 26,
};

export const padFor = (kind: Kind | undefined) => PADS[kind ?? "generic"] ?? PADS.generic;
export const nameOf = (pad: Pad, id: string) => pad.names.find(([control]) => control === id)?.[1] ?? id.toUpperCase();

/** What a control reads now from a live pad (0..1), for the tester, action mode and the drawing. Sticks and
 *  triggers count past a threshold so drift can't light them (action mode: sticks 60%, triggers 50%). */
export function activeControls(buttons: number, axes: number[], stickAt = 0.25, triggerAt = 0.12): Set<string> {
  const on = new Set<string>();
  for (const [id, index] of Object.entries(SDL_INDEX)) if (Math.floor(buttons / 2 ** index) % 2 === 1) on.add(id);
  if (on.has("up") || on.has("down") || on.has("left") || on.has("right")) on.add("dpad");
  const stick = (x = 0, y = 0) => Math.hypot(x, y) / 32767;
  if (stick(axes[0], axes[1]) >= stickAt) on.add("ls");
  if (stick(axes[2], axes[3]) >= stickAt) on.add("rs");
  if ((axes[4] ?? 0) / 32767 >= triggerAt) on.add("lt");
  if ((axes[5] ?? 0) / 32767 >= triggerAt) on.add("rt");
  return on;
}
