// "What should RB do?" (Core 2.5.0, board T24ControlRemap): the choices for a button, grouped, and how focus moves through
// them. Pure, so node tests load it as it is (pickerModel.test.mjs); BindingPicker.tsx draws it.
// His 2.4.0 tour: "When changing what button does, long list of everything is too much to scroll though." One list of about a
// hundred rows becomes seven groups: Recent, Buttons, Sticks and triggers, Keyboard (laid out as a keyboard), Mouse, Media and
// Core actions. L2/R2 jump between groups (lists use L2/R2, tabs L1/R1); Up and Down run on through them as one list.
import { CORE_ACTIONS, KEYBOARD, KEYS, MEDIA, MOUSE, PAD, STICK, TRIGGERS, defaultBinding, normalBinding } from "./bindingData.ts";

export type GroupId = "recent" | "buttons" | "sticks" | "keyboard" | "mouse" | "media" | "core";
export const GROUP_TITLES: Readonly<Record<GroupId, string>> = {
  recent: "Recent", buttons: "Buttons", sticks: "Sticks and triggers", keyboard: "Keyboard", mouse: "Mouse", media: "Media", core: "Core actions",
};
export type ItemKind = "itself" | "none" | "pad" | "stick" | "key" | "mouse" | "media" | "core";
export type Item = { value: string; label: string; detail?: string; kind: ItemKind; cap?: string; width?: number };
export type Group = { id: GroupId; items: Item[]; rows?: number[][] };
export type Pos = { group: number; index: number };
export type Recent = { value: string; game?: string | null };
export type Direction = "up" | "down" | "left" | "right";

/** Recent choices kept (newest first). */
export const RECENT_KEEP = 4;
/** Where L2/R2 lands in the keyboard: F, where a finger rests on a real one. */
export const KEYBOARD_HOME = 0x46;
/** The gap between two keys, in keys (the board: 6 px between 46 px keys). */
const KEY_GAP = 0.13;

const keyName = (vk: number) => KEYS.find(([code]) => code === vk)?.[1] ?? `Key ${vk}`;
const mediaName = (vk: number) => MEDIA.find(([code]) => code === vk)?.[1];

/** Words for a binding and the group it belongs to (English; the screen puts them through t()). */
export function describe(binding: string): { label: string; group: GroupId | null; kind: ItemKind } {
  const value = normalBinding(binding);
  if (value === "none") return { label: "Nothing", group: null, kind: "none" };
  const [kind, rest] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
  if (kind === "pad") {
    const trigger = TRIGGERS.find(([id]) => id === rest);
    if (trigger) return { label: trigger[1], group: "sticks", kind: "pad" };
    return { label: PAD.find(([id]) => id === rest)?.[1] ?? rest.toUpperCase(), group: "buttons", kind: "pad" };
  }
  if (kind === "stick") return { label: STICK.find(([id]) => id === rest)?.[1] ?? rest, group: "sticks", kind: "stick" };
  if (kind === "key") {
    const vk = Number(rest);
    const media = mediaName(vk);
    return media ? { label: media, group: "media", kind: "media" } : { label: `Keyboard: ${keyName(vk)}`, group: "keyboard", kind: "key" };
  }
  if (kind === "mouse") return { label: MOUSE.find(([id]) => id === rest)?.[1] ?? rest, group: "mouse", kind: "mouse" };
  if (kind === "core") return { label: CORE_ACTIONS.find(([id]) => id === rest)?.[1] ?? rest, group: "core", kind: "core" };
  return { label: binding, group: null, kind: "none" };
}

/** A new recent list after choosing `value` for a game: newest first, each once, never "itself" or "nothing". */
export function remember(recent: readonly Recent[], value: string, game: string | null | undefined, control: string): Recent[] {
  const chosen = normalBinding(value);
  if (chosen === "none" || chosen === normalBinding(defaultBinding(control))) return [...recent];
  const rest = recent.filter((entry) => normalBinding(entry.value) !== chosen);
  return [{ value: chosen, game: game ?? null }, ...rest].slice(0, RECENT_KEEP);
}

/** The groups for one control. `itself` is the control's name on this pad ("RB"). */
export function pickerGroups(control: string, itself: string, recent: readonly Recent[]): Group[] {
  const own = normalBinding(defaultBinding(control));
  const recentItems: Item[] = [
    { value: own, label: "Itself", detail: own === "none" ? "Nothing, as it came" : `${itself}, as it is`, kind: "itself" },
    ...(own === "none" ? [] : [{ value: "none", label: "Nothing", detail: "The game gets nothing", kind: "none" as const }]),
  ];
  for (const entry of recent) {
    const value = normalBinding(entry.value);
    if (recentItems.some((item) => item.value === value)) continue;
    const said = describe(value);
    if (!said.group) continue;
    recentItems.push({ value, label: said.label, kind: said.kind, detail: entry.game ? `Used in ${entry.game}` : GROUP_TITLES[said.group] });
    if (recentItems.length >= RECENT_KEEP + 2) break;
  }
  const keyboardItems: Item[] = [];
  const rows: number[][] = KEYBOARD.map((row) => row.map(([vk, cap, width]) => {
    keyboardItems.push({ value: `key:${vk}`, label: keyName(vk), cap, width, kind: "key" });
    return keyboardItems.length - 1;
  }));
  return [
    { id: "recent", items: recentItems },
    { id: "buttons", items: PAD.map(([id, label]) => ({ value: `pad:${id}`, label, kind: "pad" as const })) },
    { id: "sticks", items: [...TRIGGERS.map(([id, label]) => ({ value: `pad:${id}`, label: `${label} (full pull)`, kind: "pad" as const })),
      ...STICK.map(([id, label]) => ({ value: `stick:${id}`, label, kind: "stick" as const }))] },
    { id: "keyboard", items: keyboardItems, rows },
    { id: "mouse", items: MOUSE.map(([id, label]) => ({ value: `mouse:${id}`, label, kind: "mouse" as const })) },
    { id: "media", items: MEDIA.map(([vk, label]) => ({ value: `key:${vk}`, label, kind: "media" as const })) },
    { id: "core", items: CORE_ACTIONS.map(([id, label, detail]) => ({ value: `core:${id}`, label, detail, kind: "core" as const })) },
  ];
}

/** Where the list opens: on the control's current binding (in its own group), "Itself" when it has none. */
export function openAt(groups: readonly Group[], binding: string | undefined, control: string): Pos {
  const value = normalBinding(binding ?? defaultBinding(control));
  if (value === normalBinding(defaultBinding(control))) return { group: 0, index: 0 };
  const home = describe(value).group;
  for (let group = 0; group < groups.length; group++) {
    if (home && groups[group].id !== home) continue;
    const index = groups[group].items.findIndex((item) => item.value === value);
    if (index >= 0) return { group, index };
  }
  const index = groups[0].items.findIndex((item) => item.value === value);
  return { group: 0, index: Math.max(0, index) };
}

/** A key's row and the middle of it across the keyboard, in keys (rows start at the left edge, as on a real keyboard, so
 *  F sits over V and under R). */
function keyPlace(group: Group, index: number): { row: number; column: number; centre: number } {
  const rows = group.rows ?? [group.items.map((_, n) => n)];
  for (let row = 0; row < rows.length; row++) {
    const column = rows[row].indexOf(index);
    if (column < 0) continue;
    let left = 0;
    for (let n = 0; n < column; n++) left += (group.items[rows[row][n]].width ?? 1) + KEY_GAP;
    return { row, column, centre: left + (group.items[index].width ?? 1) / 2 };
  }
  return { row: 0, column: 0, centre: 0 };
}

/** The key in `row` nearest to `centre`. */
function nearestIn(group: Group, row: number, centre: number): number {
  const rows = group.rows!;
  let best = rows[row][0], gap = Infinity;
  for (const index of rows[row]) {
    const distance = Math.abs(keyPlace(group, index).centre - centre);
    if (distance < gap) { gap = distance; best = index; }
  }
  return best;
}

/** First and last place of a group, from above or below (a keyboard enters at its top-left or bottom-left key). */
const firstOf = (group: Group) => (group.rows ? group.rows[0][0] : 0);
const lastOf = (group: Group) => (group.rows ? group.rows[group.rows.length - 1][0] : group.items.length - 1);

/** Up, Down, Left and Right. Lists run on into the next group; null at the very ends (the screen says "edge"). */
export function step(groups: readonly Group[], at: Pos, direction: Direction): Pos | null {
  const group = groups[at.group];
  if (!group) return null;
  const vertical = direction === "up" || direction === "down";
  const by = direction === "up" || direction === "left" ? -1 : 1;
  if (group.rows) {
    const place = keyPlace(group, at.index);
    if (!vertical) {
      const next = group.rows[place.row][place.column + by];
      return next === undefined ? null : { group: at.group, index: next };
    }
    const row = place.row + by;
    if (row >= 0 && row < group.rows.length) return { group: at.group, index: nearestIn(group, row, place.centre) };
  } else {
    if (!vertical) return null;
    const index = at.index + by;
    if (index >= 0 && index < group.items.length) return { group: at.group, index };
  }
  for (let next = at.group + by; next >= 0 && next < groups.length; next += by) {
    if (!groups[next].items.length) continue;
    return { group: next, index: by > 0 ? firstOf(groups[next]) : lastOf(groups[next]) };
  }
  return null;
}

/** L2/R2: the previous or next group (the keyboard opens on F). Null past the first or the last. */
export function jump(groups: readonly Group[], at: Pos, side: -1 | 1): Pos | null {
  for (let next = at.group + side; next >= 0 && next < groups.length; next += side) {
    const group = groups[next];
    if (!group.items.length) continue;
    const home = group.id === "keyboard" ? group.items.findIndex((item) => item.value === `key:${KEYBOARD_HOME}`) : -1;
    return { group: next, index: home >= 0 ? home : 0 };
  }
  return null;
}
