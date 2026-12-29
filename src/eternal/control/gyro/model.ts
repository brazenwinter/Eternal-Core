// Core 3.0.0's part of Core Control's page, pure (node tests in model.test.mjs): which controllers get a Gyro stop and trackpad stops
// (board M3Pads: Core only shows what's real), the words for each setting, stepping through them, button sets (M3Sets: a set
// keeps only what differs from Gameplay), kinds of press (M3Press) and the status words for Steam layouts (M3Layouts).
// The maths that moves the game (gyro, flick stick, trackpads, radial menu, presses) runs in Rust and is tested there.
import type { ButtonSet, GyroTune, PadTune, Presses, ProfileM3 } from "./api";
import { defaultBinding } from "../bindingData.ts";

export const GYRO_DEFAULT: GyroTune = { mode: "off", when: "lt_half", sensitivity: 3, vertical: 80, smoothing: "light", invertY: false, turn: 1840, stickTo: "rs" };
export const PAD_DEFAULT: PadTune = { mode: "none", speed: 1, roll: "medium", ticks: "light", touch: "none", gyroTouch: false, stickTo: "ls", ways: 4,
  byTouch: false, picks: [], pickWith: "release", split: false };
export const PRESSES_DEFAULT: Presses = { long: "none", double: "none", with: "", withBinding: "none", down: "none", up: "none" };

/** Strip stops are prefixed, so they never clash with a button's own id (the DualSense's "touchpad" is its press). */
export const STOP = "m3:";
export type PadId = "trackpad_l" | "trackpad_r" | "touchpad";
export const isStop = (id: string) => id.startsWith(STOP);
export const stopOf = (id: string) => id.slice(STOP.length);

/** What a kind of controller has (M3Pads): gyro, trackpads, grip sensing, by what's inside it. The Pro 3 only in D mode, which
 *  the page itself says (the pads worker's Check page); the Wii Remote's motion is Dolphin's. */
export function capabilities(kind: string): { gyro: boolean; pads: PadId[]; grip: boolean } {
  switch (kind) {
    case "dualsense": return { gyro: true, pads: ["touchpad"], grip: false };
    case "steam2026": return { gyro: true, pads: ["trackpad_l", "trackpad_r"], grip: true };
    case "steam": return { gyro: true, pads: [], grip: false };
    case "pro3": return { gyro: true, pads: [], grip: false };
    default: return { gyro: false, pads: [], grip: false };
  }
}

/** The extra stops in the strip, right after the sticks: Gyro, then each pad (the DualSense's halves too once it's split). */
export function motionStops(kind: string, split: boolean): [string, string][] {
  const caps = capabilities(kind);
  const out: [string, string][] = [];
  if (caps.gyro) out.push([`${STOP}gyro`, "Gyro"]);
  if (caps.pads.includes("trackpad_l")) out.push([`${STOP}trackpad_l`, "Left trackpad"], [`${STOP}trackpad_r`, "Right trackpad"]);
  if (caps.pads.includes("touchpad")) {
    out.push([`${STOP}touchpad`, "Touchpad"]);
    if (split) out.push([`${STOP}trackpad_l`, "Touchpad, left side"], [`${STOP}trackpad_r`, "Touchpad, right side"]);
  }
  return out;
}

/** A pad's control names with the motion stops put right after the sticks. */
export function withStops(names: readonly (readonly [string, string])[], stops: readonly [string, string][]): [string, string][] {
  const list = names.map(([id, label]) => [id, label] as [string, string]);
  if (!stops.length) return list;
  const after = list.reduce((at, [id], n) => (id === "ls" || id === "rs" ? n + 1 : at), 0);
  return [...list.slice(0, after), ...stops, ...list.slice(after)];
}

/** The SDL button whose press belongs to a pad (the Steam Controller's left pad is SDL's touchpad button, its right SDL's MISC2,
 *  which Core Control calls `rpad`: the name `misc2` is the "…" button since the pads slice moved it to bit 26). */
export const pressOf = (pad: PadId) => (pad === "trackpad_r" ? "rpad" : "touchpad");

export const GYRO_MODES: [GyroTune["mode"], string, string][] = [
  ["off", "Off", "How every game starts"], ["mouse", "Mouse", "Steadiest aim"], ["stick", "Stick", "When a game won't take a mouse"],
  ["flick", "Mouse, with flick stick", "Right stick turns you round"],
];
export const WHENS: [GyroTune["when"], string, string][] = [
  ["lt_half", "While L2 is half pulled", "Aim down sights, then tilt"], ["touch", "While a pad is touched", "Rest a thumb on it"],
  ["grip", "While gripping", "Steam Controller only"], ["always", "Always", ""],
];
export const SMOOTHING: [GyroTune["smoothing"], string][] = [["off", "Off"], ["light", "Light"], ["medium", "Medium"], ["strong", "Strong"]];
export const PAD_MODES: [PadTune["mode"], string, string][] = [
  ["none", "Nothing", "A resting thumb presses nothing"], ["trackball", "Trackball mouse", "Flick it and it keeps rolling"],
  ["flick", "Flick stick", "Point to face that way"], ["joystick", "Joystick", "A stick with no push back"],
  ["radial", "Radial menu", "Up to eight picks"], ["dpad", "D-pad", "Four or eight ways"], ["scroll", "Scroll wheel", "Circle to scroll"],
];
export const ROLLS: [PadTune["roll"], string][] = [["off", "Off"], ["short", "Short"], ["medium", "Medium"], ["long", "Long"]];
export const TICKS: [PadTune["ticks"], string][] = [["off", "Off"], ["light", "Light"], ["strong", "Strong"]];
export const FEELS: ["sent" | "crisp" | "soft", string, string][] = [["sent", "As sent", "What the game asks for"], ["crisp", "Crisp", "Short, sharp taps"],
  ["soft", "Soft and low", "Gentler, for late nights"]];

/** The "It's on" choices this controller can have: gripping on the Steam Controller alone, touching where there's a pad. */
export function whensFor(kind: string): GyroTune["when"][] {
  const caps = capabilities(kind);
  return WHENS.map(([when]) => when).filter((when) => (when === "grip" ? caps.grip : when === "touch" ? caps.pads.length > 0 : true));
}

/** The next of a list of choices, or undefined at either end (the page then answers "edge"). */
export function stepChoice<T>(options: readonly T[], current: T, direction: -1 | 1): T | undefined {
  const at = options.indexOf(current);
  return options[(at < 0 ? 0 : at) + direction];
}

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
export const clampTo = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Sensitivity in quarter steps up to 3×, then half steps. */
export function stepSensitivity(value: number, direction: -1 | 1): number {
  const step = value + (direction > 0 ? 0 : -0.01) >= 3 ? 0.5 : 0.25;
  return round(clampTo(value + direction * step, 0.5, 10), 2);
}
/** The one full turn, in tens (Left and Right change it, M3GyroFeel). */
export const stepTurn = (value: number, direction: -1 | 1) => clampTo(Math.round(value / 10) * 10 + direction * 10, 100, 40000);
export const label = <T,>(list: readonly (readonly [T, string, ...string[]])[], value: T) => list.find(([v]) => v === value)?.[1] ?? String(value);
/** 1,840 */
export const counts = (value: number) => Math.round(value).toLocaleString("en-US");

// ——— Button sets ———

export const MAX_SETS = 3;
export const SET_KINDS: { id: "menus" | "driving" | "own"; name: string; icon: string }[] = [
  { id: "menus", name: "Menus", icon: "menu" }, { id: "driving", name: "Driving", icon: "car" }, { id: "own", name: "My set", icon: "star" },
];
/** Buttons a set can be switched with: the back buttons first (they're free in most games), never Core's own. */
export const SWITCH_ORDER = ["l5", "r5", "l4", "r4", "l3", "r3", "lb", "rb", "up", "down", "left", "right", "a", "b", "x", "y"];

const json = (value: unknown) => JSON.stringify(value ?? null);

/** A new set, starting as a copy of Gameplay (nothing of its own yet), on the first free switch button this pad has. */
export function newSet(kind: "menus" | "driving" | "own", has: (control: string) => boolean, taken: readonly string[]): ButtonSet {
  const template = SET_KINDS.find((entry) => entry.id === kind) ?? SET_KINDS[2];
  const free = SWITCH_ORDER.find((control) => has(control) && !taken.includes(control)) ?? "";
  return { name: template.name, icon: template.icon, switch: free, hold: false, bindings: {}, sticks: {}, triggers: {}, gyro: null, pads: {}, presses: {} };
}

/** The profile as it is in set `at` (0 Gameplay): what the set holds over Gameplay's own (Rust's sets::effective). */
export function effective(profile: ProfileM3, at: number): ProfileM3 {
  const set = at > 0 ? profile.sets?.[at - 1] : undefined;
  const out: ProfileM3 = JSON.parse(JSON.stringify(profile));
  if (!set) return out;
  Object.assign(out.bindings, set.bindings);
  out.sticks = { ...out.sticks, ...(set.sticks as ProfileM3["sticks"]) };
  out.triggers = { ...out.triggers, ...(set.triggers as ProfileM3["triggers"]) };
  if (set.gyro) out.gyro = set.gyro;
  out.pads = { ...(out.pads ?? {}), ...set.pads };
  out.presses = { ...(out.presses ?? {}), ...set.presses };
  return out;
}

/** Applies a change to set `at`: the change edits the set as you see it, and the set keeps only what then differs from
 *  Gameplay. At 0 the change edits Gameplay itself. */
export function applyInSet(draft: ProfileM3, at: number, change: (view: ProfileM3) => void) {
  const set = at > 0 ? draft.sets?.[at - 1] : undefined;
  if (!set) { change(draft); return; }
  const view = effective(draft, at);
  change(view);
  const diff = <T,>(base: Record<string, T> | undefined, seen: Record<string, T> | undefined) => {
    const out: Record<string, T> = {};
    for (const [key, value] of Object.entries(seen ?? {})) if (json(value) !== json(base?.[key])) out[key] = value;
    return out;
  };
  set.bindings = diff(draft.bindings, view.bindings);
  set.sticks = diff(draft.sticks as Record<string, unknown>, view.sticks as Record<string, unknown>);
  set.triggers = diff(draft.triggers as Record<string, unknown>, view.triggers as Record<string, unknown>);
  set.pads = diff(draft.pads, view.pads);
  set.presses = diff(draft.presses, view.presses);
  // Core 3.4.0 (N0320, N1194): a binding or press cleared in the set (its key removed) while Gameplay has one is kept as an
  // explicit "nothing", or Gameplay's would show through again (Rust's sets::effective takes the set's value over Gameplay's).
  for (const key of Object.keys(draft.bindings ?? {})) if (!(key in (view.bindings ?? {}))) set.bindings[key] = defaultBinding(key);
  for (const key of Object.keys(draft.presses ?? {})) if (!(key in (view.presses ?? {}))) set.presses[key] = { ...PRESSES_DEFAULT };
  set.gyro = json(view.gyro) === json(draft.gyro) ? null : view.gyro ?? null;
  // Core 3.4.0 (N0321, N1196): rumble belongs to the whole profile (a set has none of its own), so it isn't lost on a set.
  draft.rumble = view.rumble;
}

/** "4 controls": how many a set changes. */
export const setChanges = (set: ButtonSet) =>
  Object.keys(set.bindings).length + Object.keys(set.sticks).length + Object.keys(set.triggers).length + (set.gyro ? 1 : 0)
  + Object.keys(set.pads).length + Object.keys(set.presses).length;

/** The set chips: Gameplay, the profile's sets, and "+ Your own" / "+ Add a set" while there's room. */
export function setChips(profile: ProfileM3 | null): { at: number; label: string; add?: boolean }[] {
  const sets = profile?.sets ?? [];
  const chips = [{ at: 0, label: "Gameplay" }, ...sets.map((set, n) => ({ at: n + 1, label: set.name }))];
  if (sets.length < MAX_SETS) chips.push({ at: -1, label: sets.length ? "+ Your own" : "+ Add a set", add: true } as { at: number; label: string; add?: boolean });
  return chips;
}

// ——— Kinds of press ———

const set = (binding: string | undefined) => !!binding && binding !== "none";
/** Whether a button's presses make its quick press wait (the row says so first). */
export const pressWaits = (presses: Presses | undefined) => !!presses && (set(presses.long) || set(presses.double));
/** Whether anything beyond the plain press is used. */
export const pressUsed = (presses: Presses | undefined) => !!presses && (pressWaits(presses) || (!!presses.with && set(presses.withBinding)) || set(presses.down) || set(presses.up));
/** The press timings, as the board's "red line" shows them (seconds). */
export const LONG_S = 0.4;
export const DOUBLE_S = 0.25;
/** "Held 0.3 s" / "Long press at 0.4 s". */
export const heldWords = (seconds: number) => `Held ${seconds.toFixed(1)} s`;

/** A press binding cleared back to the default, and an emptied entry dropped, so a profile carries nothing it doesn't use. */
export function tidyPresses(presses: Record<string, Presses> | undefined): Record<string, Presses> {
  const out: Record<string, Presses> = {};
  // Core 3.4.0 (N0319, N1193): a half-made "with another held first" (the other button picked, its binding not yet) is kept,
  // or the row that sets its binding could never appear.
  for (const [control, entry] of Object.entries(presses ?? {})) if (pressUsed(entry) || entry.with) out[control] = entry;
  return out;
}

// ——— Steam layouts ———

/** The amber or green word beside a layout (M3Layouts). */
export function layoutStatus(status: string): { text: string; tone: "fits" | "some" | "steam" } {
  if (status === "fits") return { text: "Fits", tone: "fits" };
  if (status === "steam") return { text: "Stays with Steam", tone: "steam" };
  return { text: status, tone: "some" };
}

/** "Your Steam layout, changed Nov 3" (no date when Steam's file has none). */
export function layoutWhen(changed: number | null, now = Date.now()): string {
  if (!changed) return "Your Steam layout";
  const date = new Date(changed * 1000);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return `Your Steam layout, changed ${date.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })}`;
}

// ——— Jarvis over a game ———

/** Whether the voice panel's state is one the small panel over a game shows. */
export const showsOverGame = (phase: string) => ["listening", "thinking", "answer", "command", "muted", "trouble", "choose"].includes(phase); // 3.2.0: close matches
