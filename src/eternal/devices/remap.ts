// Core 1.3.0: button remapping for moving around Core, per controller (Settings › Controllers › a controller).
// Each physical button can do another Core action (A, B, Home and so on) or nothing. Saved per controller
// model ("vendor:product"; every pad Steam Input presents shares "steam-input"), applied through one hook
// in src/input.ts while Core reads the pad. Games never see it: in-game remapping stays with Steam Input.
import { setCoreRemap, type Action } from "../../input";
import type { NativePad } from "../../padProfiles";
import { useStore } from "../../store";
import { eternalSettings, setEternal } from "../settings";
import { identify } from "../pads/identify.ts";
import { planButton } from "./remapPlan.ts";

/** The physical buttons that can be remapped (standard mapping index) and what they do by default. */
export const REMAPPABLE: readonly (readonly [number, Action])[] = [
  [0, "a"], [1, "b"], [2, "x"], [3, "y"], [4, "lb"], [5, "rb"], [6, "lt"], [7, "rt"], [10, "l3"], [11, "r3"],
];

/** What a button can do in Core, in the order the drop-down lists them. */
export const REMAP_ACTIONS: readonly (readonly [Action | "none", string])[] = [
  ["a", "Select (A)"], ["b", "Back (B)"], ["x", "X"], ["y", "Y"], ["home", "Home"], ["view", "View"], ["menu", "Menu"],
  ["lb", "Left bumper"], ["rb", "Right bumper"], ["lt", "Left trigger"], ["rt", "Right trigger"],
  ["l3", "Left stick press"], ["r3", "Right stick press"], ["none", "Nothing"],
];

const hex = (value: number) => value.toString(16).padStart(4, "0");

/** The key a controller's map is saved under: its model, or "steam-input" for what Steam presents. */
export function remapKey(vendorId: number | null | undefined, productId: number | null | undefined, name?: string | null): string | null {
  // Core 2.4.0: only Steam's stand-in pad is "steam-input"; a real Steam Controller, read by Core itself, has its own map.
  if (identify(vendorId, productId, name).kind === "steam-virtual") return "steam-input";
  if (vendorId && productId) return `${hex(vendorId)}:${hex(productId)}`;
  return name ? `name:${name.trim().toLowerCase()}` : null;
}

function keyOfPad(pad: { native?: NativePad; id?: string }): string | null {
  if (pad.native) {
    if (pad.native.model === "steam-virtual") return "steam-input";
    return remapKey(pad.native.vendorId, pad.native.productId, pad.native.name);
  }
  const id = pad.id ?? "";
  const vendor = /vendor:?\s*([0-9a-f]{4})/i.exec(id)?.[1];
  const product = /product:?\s*([0-9a-f]{4})/i.exec(id)?.[1];
  return remapKey(vendor ? parseInt(vendor, 16) : null, product ? parseInt(product, 16) : null);
}

const ACTIONS = new Set<string>(REMAP_ACTIONS.map(([action]) => action));

let maps: Record<string, Record<string, string>> = {};
type PadRef = { native?: NativePad; id?: string };
/** Core 2.1.0: Core Control's profile for the pad, in the menus (src/eternal/control/uiRemap.ts). A map set here for a
 *  button wins over it, since it's made for the menus alone. */
let profileRemap: ((pad: PadRef, button: number) => Action | null | undefined) | null = null;
export function setProfileRemap(remap: typeof profileRemap) { profileRemap = remap; install(); }
function install() {
  const any = Object.values(maps).some((map) => Object.keys(map).length);
  setCoreRemap(any || profileRemap ? (pad, button) => {
    if (any) {
      const key = keyOfPad(pad);
      const mapped = key ? maps[key]?.[String(button)] : undefined;
      if (mapped !== undefined && ACTIONS.has(mapped)) return mapped === "none" ? null : mapped as Action;
    }
    return profileRemap?.(pad, button);
  } : null);
}
function apply() {
  const next = eternalSettings().buttonMaps;
  if (next === maps) return;
  maps = next;
  install();
}

export function watchRemap() {
  apply();
  useStore.subscribe(apply);
}

/** A controller's map, physical button → action, with the defaults filled in. */
export function buttonMap(key: string | null): Record<number, Action | "none"> {
  const saved = key ? eternalSettings().buttonMaps[key] ?? {} : {};
  return Object.fromEntries(REMAPPABLE.map(([button, action]) => {
    const value = saved[String(button)];
    return [button, value && ACTIONS.has(value) ? value as Action | "none" : action];
  }));
}

/** Sets what one physical button does; the default is not stored. Core 3.4.0: never leaves a pad without Select or
 *  Back (answers false then, and nothing changes). */
export function setButton(key: string, button: number, action: Action | "none") {
  const planned = planButton(buttonMap(key), button, action);
  if (!planned) return Promise.resolve(false);
  const all = { ...eternalSettings().buttonMaps };
  const map: Record<string, string> = {};
  for (const [index, fallback] of REMAPPABLE) if (planned[index] !== fallback) map[String(index)] = planned[index];
  if (Object.keys(map).length) all[key] = map; else delete all[key];
  return setEternal({ buttonMaps: all });
}

export function resetButtons(key: string) {
  const all = { ...eternalSettings().buttonMaps };
  delete all[key];
  return setEternal({ buttonMaps: all });
}

export function changedButtons(key: string | null) {
  return key ? Object.keys(eternalSettings().buttonMaps[key] ?? {}).length : 0;
}
