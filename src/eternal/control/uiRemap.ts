// Core Control's profiles in Core's own menus (2.1.0, tour review: "Settings should apply in UI and in game"). Each
// pad's default profile for its kind (Settings › Controllers › Core Control, or the remap page with "every game")
// moves you around Core too: its button changes (menuMap.ts) through the remapping hook in src/input.ts, and its stick
// deadzones when you've changed them. Home, the capture button and View + Menu always stay Core's. Games keep getting
// the profile through the virtual pad, as before. A map made in Settings › Controllers for the menus alone wins.
// Profiles load when a pad of that kind is first used, and again when one is saved (the core-control-profiles event);
// nothing polls, so overlay windows stay quiet.
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "../../api";
import { setCoreSticks, type Action } from "../../input";
import type { NativePad } from "../../padProfiles";
import { setProfileRemap } from "../devices/remap";
import { eternalSettings } from "../settings";
import { controlProfile, type Kind, type Profile } from "./api";
import { keepsOwnButtons, kindOf, menuMap, menuSticks } from "./menuMap";

type PadRef = { native?: NativePad; id?: string };

const profiles = new Map<string, Profile | null>();
const maps = new Map<string, Map<number, string> | null>();
const loading = new Set<string>();

function padKind(pad: PadRef): string | null {
  if (!eternalSettings().controlMenus) return null; // Settings › Controllers › Profiles work in Core's menus: off
  if (pad.native) {
    if (pad.native.virtual || pad.native.model === "steam-virtual") return null; // Steam Input's own pad: Steam maps it
    const kind = kindOf(pad.native.vendorId, pad.native.productId, pad.native.name);
    if (keepsOwnButtons(kind)) return null; // Core 3.1.0: the guitar's frets and strum keep their jobs (board M31Guitar)
    return kind === "generic" && pad.native.vendorId === 0x28de ? null : kind;
  }
  const id = pad.id ?? "";
  const vendor = /vendor:?\s*([0-9a-f]{4})/i.exec(id)?.[1];
  const product = /product:?\s*([0-9a-f]{4})/i.exec(id)?.[1];
  if (!vendor) return null;
  const kind = kindOf(parseInt(vendor, 16), product ? parseInt(product, 16) : null, id);
  if (keepsOwnButtons(kind)) return null;
  return kind === "generic" && parseInt(vendor, 16) === 0x28de ? null : kind;
}

function ensure(kind: string) {
  if (profiles.has(kind) || loading.has(kind) || kind === "wiimote") return;
  loading.add(kind);
  controlProfile(null, kind as Kind).then((profile) => { profiles.set(kind, profile); maps.set(kind, menuMap(profile)); },
    () => { profiles.set(kind, null); maps.set(kind, null); }).finally(() => loading.delete(kind));
}

function reload() {
  const kinds = [...profiles.keys()];
  profiles.clear();
  maps.clear();
  for (const kind of kinds) ensure(kind);
}

let started = false;
export function watchMenuProfiles() {
  if (started || !isTauri) return;
  started = true;
  setProfileRemap((pad, button) => {
    const kind = padKind(pad);
    if (!kind) return undefined;
    ensure(kind);
    return maps.get(kind)?.get(button) as Action | undefined;
  });
  setCoreSticks((pad, axes) => {
    const kind = padKind(pad);
    if (!kind) return undefined;
    ensure(kind);
    return menuSticks(profiles.get(kind), axes) ?? undefined;
  });
  void listen("core-control-profiles", reload).catch(() => {});
}
