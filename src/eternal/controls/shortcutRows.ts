// Core 3.1.0 (review A4, board Tour30Shortcuts; his answer 23 Dec: "the shortcut list opens on Home + L3", Home + Start held
// on pads with no stick click): one sheet with his signed-off shortcut map in the words of the controller in his hand. What
// that pad can't do is dimmed and says why (padButtons.ts, the plan's "What each controller can do").
//
// The pure part: the sections and rows. ShortcutList.tsx draws them in Core's one options sheet. No React and only type
// imports plus the two pure leaves, so node's test runner loads it as it is.
import { comboSlot, parseCombo, SHORTCUT_ACTIONS, STICK_SHORTCUTS, type ChordButton } from "./map.ts";
import { hasStickClick, listPress, padButtons, partName, partProblem, selectName, type PadPart } from "./padButtons.ts";

export type ListRow = { id: string; press: string; does: string; detail?: string; dim?: string };
export type ListSection = { title: string; sub?: string; rows: ListRow[] };
export type ListTable = Readonly<Record<string, { action: string }>>;

const ARROWS: Readonly<Record<string, string>> = { up: "↑", down: "↓", left: "←", right: "→" };

/** Pure: the first reason a pad can't press these buttons, or undefined when it can. */
function whyNot(kind: string | null | undefined, parts: readonly PadPart[]): string | undefined {
  for (const part of parts) {
    const why = partProblem(kind, part);
    if (why) return why;
  }
  return undefined;
}

/** Pure: "PS + ✕" (or the part's usual name where the pad has none, for a dimmed row). */
function pressWords(kind: string | null | undefined, parts: readonly PadPart[], held = false): string {
  const home = partName(kind, "home") ?? "Home";
  const words = parts.map((part) => partName(kind, part) ?? partName("generic", part) ?? part.toUpperCase());
  const joined = [home, ...words].join(" + ");
  return held ? `Hold ${joined}` : joined;
}

const labelOf = (action: string) => SHORTCUT_ACTIONS.find((entry) => entry.id === action)?.label ?? action;
const order = (action: string) => { const at = SHORTCUT_ACTIONS.findIndex((entry) => entry.id === action); return at < 0 ? 99 : at; };

/** Core 3.3.0 (board T25MouseMode): what each button does while the mouse and keyboard mode is on. The map is Aster's own
 *  (src-tauri/src/app_controller.rs CONTROLS, for `Scope::Anywhere`), and the keyboard's hold is for his apps and web pages,
 *  where a press of the same button is Escape (src-tauri/src/eternal/mouse_mode.rs HoldY). */
const MOUSE_MAP: readonly { id: string; parts: readonly PadPart[]; does: string; detail?: string; held?: boolean }[] = [
  { id: "move", parts: ["leftStick"], does: "Move the pointer" },
  { id: "scroll", parts: ["rightStick"], does: "Scroll" },
  { id: "click", parts: ["a"], does: "Click", detail: "hold: drag" },
  { id: "right", parts: ["x"], does: "Right click" },
  { id: "escape", parts: ["b"], does: "Escape" },
  { id: "keyboard", parts: ["y"], does: "Keyboard on screen" },
  { id: "enter", parts: ["menu"], does: "Enter" },
  { id: "arrows", parts: ["up", "down", "left", "right"], does: "Arrow keys" },
  { id: "pages", parts: ["lb", "rb"], does: "Back and forward" },
  { id: "volume", parts: ["lt", "rt"], does: "Quieter or louder" },
  { id: "apps", parts: ["y"], held: true, does: "Keyboard on screen", detail: "in apps and web pages, mode off" },
];
/** Pure: that map in this pad's words. Only a part the pad lacks dims a row: on their own the N64's C buttons are X and Y. */
export function mouseRows(kind: string | null | undefined): ListRow[] {
  return MOUSE_MAP.map(({ id, parts, does, detail, held }): ListRow => {
    const words = parts.length > 2 ? "D-pad" : parts.map((part) => partName(kind, part) ?? partName("generic", part) ?? part).join(" / ");
    return { id: `mouse-${id}`, press: held ? `Hold ${words}` : words, does, detail, dim: whyNot(kind, parts.filter((part) => !partName(kind, part))) };
  });
}

/** Pure: the whole list for a pad kind (null: Core doesn't know which pad is in his hand) and his table. */
export function shortcutList(kind: string | null | undefined, table: ListTable): ListSection[] {
  const sections: ListSection[] = [];

  // Home's own presses.
  const home = partName(kind, "home") ?? "Home";
  sections.push({ title: "Home", sub: home === "Home" ? undefined : `Home is ${home} on this pad`, rows: [
    { id: "home-tap", press: `Tap ${home}`, does: "Control Center" },
    { id: "home-double", press: `Tap ${home} twice`, does: "Swap the game and Core" },
    { id: "home-hold", press: `Hold ${home}, then let go`, does: "Your open windows" },
  ] });

  // Core: Home + a button, from his table. A tap and a hold of the same buttons share one row ("hold: record").
  const groups = new Map<string, { tap?: string; held?: string; buttons: ChordButton[] }>();
  for (const [combo, entry] of Object.entries(table)) {
    const chord = parseCombo(combo);
    if (!chord || !chord.buttons.includes("home")) continue;
    const key = comboSlot(combo).replace("@held", "");
    const group = groups.get(key) ?? { buttons: chord.buttons.filter((button) => button !== "home") };
    if (chord.gesture === "tap") group.tap = entry.action; else group.held = entry.action;
    groups.set(key, group);
  }
  const core: ListRow[] = [...groups.entries()]
    .sort(([, a], [, b]) => order(a.tap ?? a.held ?? "") - order(b.tap ?? b.held ?? ""))
    .map(([key, group]) => {
      const parts = group.buttons as PadPart[];
      const does = group.tap ? labelOf(group.tap) : labelOf(group.held ?? "");
      const detail = group.tap && group.held ? `hold: ${labelOf(group.held).toLowerCase()}` : !group.tap ? "held" : undefined;
      return { id: `core-${key}`, press: pressWords(kind, parts, !group.tap), does, detail, dim: whyNot(kind, parts) };
    });
  // The volume (read in Rust, never a row of his table): one row, or two when the pad has only one of the triggers.
  const quieter = whyNot(kind, ["lt"]), louder = whyNot(kind, ["rt"]);
  if (!!quieter === !!louder) core.push({ id: "core-volume", press: `${home} + ${partName(kind, "lt") ?? "L2"} / ${partName(kind, "rt") ?? "R2"}`, does: "Quieter or louder", dim: quieter });
  else core.push({ id: "core-quieter", press: pressWords(kind, ["lt"]), does: "Quieter", dim: quieter },
    { id: "core-louder", press: pressWords(kind, ["rt"]), does: "Louder", dim: louder });
  core.push({ id: "core-mouse", press: pressWords(kind, ["r3"]), does: "Mouse and keyboard mode", detail: `${partName(kind, "y") ?? "Y"}: the keyboard`, dim: whyNot(kind, ["r3"]) });
  const list = listPress(kind);
  core.push({ id: "core-list", press: hasStickClick(kind) ? pressWords(kind, ["l3"]) : pressWords(kind, ["menu"], true), does: "This list",
    detail: list.combo === "home+menu@hold" ? "no stick to click" : undefined });
  sections.push({ title: "Core", sub: "Home + a button", rows: core });

  sections.push({ title: "Mouse and keyboard", sub: "While the mode is on", rows: mouseRows(kind) });

  // The sticks: emulators on the right one, PC games on the left one.
  const stick = (side: "right" | "left"): ListRow[] => STICK_SHORTCUTS.filter((item) => item.stick === side).map((item) => {
    const part: PadPart = side === "right" ? "rightStick" : "leftStick";
    const name = partName(kind, part) ?? (side === "right" ? "R" : "L");
    const held = /held/.test(item.label);
    return { id: `stick-${item.id}`, press: `${home} + ${name} ${ARROWS[item.direction]}`, does: item.label.replace(/, held$/, ""),
      detail: held ? "held" : undefined, dim: partProblem(kind, part) };
  });
  sections.push({ title: "Emulator", sub: "Home + right stick", rows: stick("right") });
  sections.push({ title: "PC game", sub: "Home + left stick", rows: stick("left") });

  // The house waits for his lights.
  sections.push({ title: "House", sub: "Home + D-pad, later", rows: [
    { id: "house-dim", press: `${home} + ↑ / ↓`, does: "Brighter or dimmer", dim: "Waits for your lights" },
    { id: "house-scene", press: `${home} + ← / →`, does: "Previous or next scene", dim: "Waits for your lights" },
  ] });

  // Jarvis: Select, in the pad's own word for it.
  const select = selectName(kind);
  sections.push({ title: "Jarvis", sub: `Select is ${select} on this pad`, rows: [
    { id: "jarvis-talk", press: `Hold ${select}`, does: "Talk to Jarvis" },
    { id: "jarvis-page", press: `Tap ${select}`, does: "Jarvis's page", detail: "on Core's screens" },
    { id: "jarvis-game", press: `Tap ${select}`, does: "The game gets it", detail: "in a game" },
  ] });
  return sections;
}

/** Pure: the line under the list for this pad (its stand-ins and limits), if it has one. */
export function padNote(kind: string | null | undefined): string | undefined {
  return padButtons(kind).note;
}

/** Pure: the sheet's second line, which pad it is drawn for. */
export function listContext(kind: string | null | undefined): string {
  return kind && kind !== "generic" ? `${padButtons(kind).label}, the one in your hand` : "Your controller";
}

/** Pure: the Home strip's last line ("L3: every shortcut", "Hold Start: every shortcut" on a pad with no stick to click). */
export function stripListLine(kind: string | null | undefined): string {
  return `${listPress(kind).short}: every shortcut`;
}
