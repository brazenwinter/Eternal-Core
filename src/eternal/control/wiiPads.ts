// Core 3.0.0 (Mark III plan, LEGO Wii Remote: "Core Control never lists it, so you can't reach its page"): the remotes Core's own
// reader holds (devices/wiimote.ts, src-tauri/src/eternal/wiimote.rs) as pads on Core Control's page, with what's held down now,
// their battery and their Nunchuk. Dolphin owns them in Wii games; here they get their picture, battery, Check and buzz.
import type { LivePad } from "./api";
import { SDL_INDEX } from "./controls";

export type WiiRemote = { slot: number; battery: number | null; nunchuk: boolean };

/** Key of a remote on Core Control's page: its slot on the DolphinBar. */
export const wiiKey = (slot: number) => `wiimote:${slot}`;
export const isWiiKey = (key: string | null | undefined) => !!key && key.startsWith("wiimote:");

/** A remote as a live pad: its held buttons on the same bits SDL uses (A, B, 1 as X, 2 as Y, − as View, + as Menu, Home). */
export function wiiLivePad(remote: WiiRemote, pressed: readonly string[]): LivePad {
  let buttons = 0;
  for (const action of new Set(pressed)) {
    const index = SDL_INDEX[action];
    if (index !== undefined && index < 15) buttons += 2 ** index;
  }
  return { key: wiiKey(remote.slot), id: -remote.slot, player: 0, kind: "wiimote", name: "LEGO Wii Remote", vendor: 0x057e, product: 0x0306, buttons, axes: [0, 0, 0, 0, 0, 0] };
}
