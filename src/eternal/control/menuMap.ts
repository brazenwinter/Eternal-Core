// Core Control's profile in Core's own menus (2.1.0, tour review: "Settings should apply in UI and in game"): the
// pure part, kept apart so it can be tested on its own (menuMap.test.mjs). uiRemap.ts loads the profiles and hands
// these to Core's input layer. Plain TypeScript with only erasable types.

/** What a profile needs here: its button bindings and its stick tuning. */
export type MenuProfile = { bindings: Record<string, string>; sticks: Record<string, { inner?: number; outer?: number } | undefined> };

/** Standard-mapping button index → Core Control's control id, for the controls that move you around Core. View (8),
 *  Menu (9), Home (16), the touchpad (17) and capture (18) are never here: they stay Core's. */
export const MENU_BUTTONS: readonly (readonly [number, string])[] = [
  [0, "a"], [1, "b"], [2, "x"], [3, "y"], [4, "lb"], [5, "rb"], [6, "lt"], [7, "rt"], [10, "l3"], [11, "r3"],
  [12, "up"], [13, "down"], [14, "left"], [15, "right"],
];
const TARGETS = new Set(MENU_BUTTONS.map(([, id]) => id));

/** Physical button → the Core action it gives in the menus, for the buttons the profile changes. Null when the
 *  profile changes nothing that matters there, or when it would leave no button for A or B (you'd be stuck). */
export function menuMap(profile: MenuProfile | null | undefined): Map<number, string> | null {
  if (!profile) return null;
  const out = new Map<number, string>();
  for (const [index, control] of MENU_BUTTONS) {
    const binding = profile.bindings[control];
    if (!binding || !binding.startsWith("pad:")) continue; // keys, mouse, sticks and "nothing" keep Core's own action
    const target = binding.slice(4);
    if (target !== control && TARGETS.has(target)) out.set(index, target);
  }
  if (!out.size) return null;
  const gives = (action: string) => MENU_BUTTONS.some(([index, control]) => (out.get(index) ?? control) === action);
  if (!gives("a") || !gives("b")) return null;
  return out;
}

/** Kind of controller from its USB ids and name, as Core Control's Rust (model.rs `kind_of`) reads it. */
export function kindOf(vendor: number | null | undefined, product: number | null | undefined, name: string | null | undefined): string {
  const lower = (name ?? "").toLowerCase();
  const v = vendor ?? 0, p = product ?? 0;
  if (v === 0x054c && [0x0ce6, 0x0df2, 0x0e5f].includes(p)) return "dualsense";
  if (v === 0x28de && p >= 0x1302 && p <= 0x1305) return "steam2026";
  if (v === 0x28de && [0x1102, 0x1142, 0x1106].includes(p)) return "steam";
  if (v === 0x057e && [0x0306, 0x0330].includes(p)) return "wiimote";
  if (v === 0x2dc8 || lower.includes("8bitdo")) {
    if (lower.includes("n64") || lower.includes(" 64")) return "n64";
    if (lower.includes("gamecube") || lower.includes("ngc")) return "gamecube";
    if (lower.includes("arcade") || lower.includes("leverless") || lower.includes("stick")) return "arcade";
    if (lower.includes("pro 3") || lower.includes("pro3")) return "pro3";
    return "generic";
  }
  if (v === 0x045e || lower.includes("xbox")) return "xbox";
  if (lower.includes("dualsense")) return "dualsense";
  return "generic";
}

const INNER = 6, OUTER = 98;

/** The sticks with the profile's deadzones, for menus: only when they differ from the defaults, so an untouched profile
 *  moves you around exactly as before. Axes in -1..1, [lx, ly, rx, ry, …]. */
export function menuSticks(profile: MenuProfile | null | undefined, axes: readonly number[]): number[] | null {
  if (!profile) return null;
  const tunes = (["ls", "rs"] as const).map((id) => {
    const tune = profile.sticks[id];
    const inner = Math.max(0, Math.min(90, tune?.inner ?? INNER)) / 100;
    const outer = Math.max(inner * 100 + 5, Math.min(100, tune?.outer ?? OUTER)) / 100;
    return { inner, outer, changed: (tune?.inner ?? INNER) !== INNER || (tune?.outer ?? OUTER) !== OUTER };
  });
  if (!tunes.some((tune) => tune.changed)) return null;
  const out = [...axes];
  tunes.forEach((tune, stick) => {
    if (!tune.changed) return;
    const x = axes[stick * 2] ?? 0, y = axes[stick * 2 + 1] ?? 0;
    const length = Math.hypot(x, y);
    const scaled = length <= tune.inner ? 0 : Math.min(1, (length - tune.inner) / (tune.outer - tune.inner));
    out[stick * 2] = length ? x / length * scaled : 0;
    out[stick * 2 + 1] = length ? y / length * scaled : 0;
  });
  return out;
}
