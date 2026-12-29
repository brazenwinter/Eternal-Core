// Core 3.3.0 (R3, board Tour32Screens): the Screens card's words, pure (erasable types only) so secondRules.test.mjs runs it.

export type TvLook = {
  paired: boolean; reachable: boolean; power: string | null; input: string | null; coreInput: string | null;
  inputs: { id: string; label: string }[]; outcome: string | null;
};
export type MonitorLook = { present: boolean; answers: boolean | null; asleep: boolean; input: number | null; inputs: [number, string][] };

/** "HDMI_1" as the TV's own label ("HDMI 1"), else plain words. */
export function inputLabel(id: string | null, inputs: { id: string; label: string }[]): string {
  if (!id) return "";
  return inputs.find((input) => input.id === id)?.label ?? id.replace(/_/g, " ");
}

/** The TV's power, in a word: On, Screen off, Off, Not answering. */
export function tvPower(tv: TvLook): "on" | "screenOff" | "off" | "away" | "unpaired" {
  if (!tv.paired) return "unpaired";
  if (!tv.reachable) return tv.outcome === "unreachable" ? "off" : "away";
  const state = (tv.power ?? "").toLowerCase();
  if (state === "screen off" || state === "screen saver") return "screenOff";
  if (state === "active" || state === "") return "on";
  return "off";
}

/** The line under "LG TV": "On · HDMI 1 · Core", "On · HDMI 3", "Screen off", "Off or asleep", "Not paired". */
export function tvLine(tv: TvLook): string {
  const power = tvPower(tv);
  if (power === "unpaired") return "Not paired yet";
  if (power === "away") return "Not answering";
  if (power === "off") return "Off or asleep";
  if (power === "screenOff") return "Screen off · sound on";
  const label = inputLabel(tv.input, tv.inputs);
  if (!label) return "On";
  return tv.input && tv.input === tv.coreInput ? `On · ${label} · Core` : `On · ${label}`;
}

/** The status pill at the top of the TV's half: "On · Core's input", "On · HDMI 3", "Off". */
export function tvPill(tv: TvLook): { text: string; good: boolean } {
  const power = tvPower(tv);
  if (power === "on") return tv.input && tv.input === tv.coreInput ? { text: "On · Core's input", good: true } : { text: tv.input ? `On · ${inputLabel(tv.input, tv.inputs)}` : "On", good: !tv.input || tv.input === tv.coreInput };
  if (power === "screenOff") return { text: "Screen off", good: false };
  if (power === "unpaired") return { text: "Not paired", good: false };
  if (power === "away") return { text: "Not answering", good: false };
  return { text: "Off", good: false };
}

/** The line under the monitor's name on the card: "On · dock: Home", "On · buttons only", "Asleep". */
export function monitorLine(monitor: MonitorLook, dock: string | null): string {
  if (!monitor.present) return "Not on";
  if (monitor.asleep) return "Asleep · wakes when needed";
  const base = monitor.answers === false ? "On · buttons only" : "On";
  return dock ? `${base} · dock: ${dock}` : base;
}

/** His C9's picture modes as its menu names them (webOS keys), the one in use first if it isn't listed. */
const PICTURE: [string, string][] = [["game", "Game"], ["cinema", "Cinema"], ["normal", "Standard"], ["vivid", "Vivid"], ["eco", "Eco"],
  ["sports", "Sports"], ["expert1", "Expert (bright room)"], ["expert2", "Expert (dark room)"], ["filmMaker", "Filmmaker"]];
export function pictureModes(current: string | null): { id: string; label: string }[] {
  const list = PICTURE.map(([id, label]) => ({ id, label }));
  if (current && !list.some((mode) => mode.id === current)) list.unshift({ id: current, label: pictureName(current) });
  return list;
}
export function pictureName(id: string): string {
  return PICTURE.find(([key]) => key === id)?.[1] ?? id.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
}

/** Whether the Screens card shows at all: a TV set up, or a second screen on. Neither: nothing, as today. */
export function screensCardShows(tvSetUp: boolean, secondScreen: boolean): boolean { return tvSetUp || secondScreen; }

/** What Core says when a TV action didn't go through, in plain words with the one fix (board: the failure notices). */
export function tvFailure(word: string): { title: string; line: string } {
  switch (word) {
    case "unreachable": return { title: "The TV isn't answering", line: "It's off the network. Press the button under the middle of the TV; Core takes it from there." };
    case "notPaired": return { title: "The TV doesn't know Core any more", line: "Pair it again in Settings › Video." };
    case "certificateChanged": return { title: "The TV looks different", line: "Pair it again in Settings › Video to be safe." };
    case "inUse": case "otherInput": return { title: "The TV is on another input", line: "Core couldn't switch it back by itself. Say \"turn on the TV\" and Core asks it again." };
    case "noWake": return { title: "The TV stays on", line: "Core doesn't know its network address, so it couldn't turn it on again. Pair it again in Settings › Video." };
    case "refused": return { title: "The TV said no", line: "It doesn't allow that from Core. Its own remote can do it." };
    default: return { title: "The TV didn't take that", line: "Try again in a moment." };
  }
}

// ——— S1: Settings › Video's two-screen rows (board Tour32TwoScreens) ———

type ScreenLike = { id: string; name: string };
type LayoutLike = { screens: ScreenLike[]; tv: ScreenLike | null; lower: ScreenLike | null; auto: boolean; ask: boolean } | null;

/** The rows show while a second screen is on, or while he has one picked (so he can see it is off). Otherwise nothing. */
export function twoScreenRowsShow(layout: LayoutLike, picked: string): boolean {
  return !!layout && (layout.screens.length > 1 || !!picked);
}

/** The Lower screen drop-down: Core's own find (the screen under the TV), or any screen that isn't the TV. */
export function lowerChoices(layout: LayoutLike, picked: string, names: Map<string, string>):
  { selected: string; display: string; line: string; options: { id: string; label: string }[] } {
  const others = (layout?.screens ?? []).filter((screen) => screen.id !== layout?.tv?.id);
  const name = (screen: ScreenLike) => names.get(screen.id) ?? screen.name;
  const found = layout?.lower && layout.auto ? name(layout.lower) : null;
  const options = [{ id: "auto", label: found ? `Under the TV (${found})` : "Under the TV" }, ...others.map((screen) => ({ id: screen.id, label: name(screen) }))];
  const pickedScreen = picked ? others.find((screen) => screen.id === picked) : undefined;
  if (picked && !pickedScreen) return { selected: picked, display: "Off now", line: "Your pick is off or unplugged. Games use one screen until it's back", options };
  if (pickedScreen) return { selected: picked, display: name(pickedScreen), line: "DS, 3DS and Wii U put their second screen here", options };
  if (layout?.ask) return { selected: "auto", display: "Choose one", line: "Core can't tell which screen is under the TV. Pick it here", options };
  return { selected: "auto", display: found ?? "None found", line: found ? "Found under the TV" : "No screen sits under the TV", options };
}

// ——— The controller lock (tour32/causes/F-screencontrols.md, board Tour32Second, his "Lock in both") ———

/** What Rust says after Home twice moved a controller (src-tauri/src/eternal/control/screens.rs `Moved`). */
export type ControllerMoved = { player: number; screen: "tv" | "monitor"; stays: boolean; all?: boolean; unplugged?: boolean; mayHear?: boolean;
  /** Core 3.5.0 (tour 3, T34Dock): why it stays on the TV: "kind" (a guitar or a Wii Remote), "off" (the monitor didn't wake),
   *  "dockOff" (his dock is off), "twoScreens" (a game's lower screen is there). */
  why?: string | null };

/** Pure: the marker on the screen the controller lands on (the dock on the monitor, a 2 s notice on the TV). */
export function markerText(moved: ControllerMoved): string {
  if (moved.all) return "Every controller is on the TV";
  if (moved.stays && moved.why === "off") return "The monitor is off";
  if (moved.stays && moved.why === "dockOff") return "The dock is off";
  if (moved.stays && moved.why === "twoScreens") return "The monitor shows the game's second screen";
  if (moved.stays) return "This controller stays on the TV";
  return `Controller ${moved.player} is here`;
}

/** Pure: the marker's second line, when the game hears it differently while it's on the monitor. Empty: nothing to say. */
export function markerDetail(moved: ControllerMoved): string {
  // 3.5.0 (T34Dock "If the monitor can't take it, Core says why. And the controller never leaves the TV.")
  if (moved.stays && moved.why === "dockOff") return "Your controller stays on the TV. The Screens card turns the dock on";
  if (moved.stays && (moved.why === "off" || moved.why === "twoScreens")) return "Your controller stays on the TV";
  if (moved.stays && moved.why === "kind") return "Guitars and Wii Remotes play on the TV";
  if (moved.all || moved.stays || moved.screen !== "monitor") return "";
  if (moved.unplugged) return "Games see it as unplugged until it's back on the TV";
  if (moved.mayHear) return "A game reading it directly may still hear it";
  return "";
}

/** Pure: the notice on the TV for a controller that went to the monitor (the TV can't see the dock's marker). */
export function tvNoticeText(moved: ControllerMoved): string {
  return moved.screen === "monitor" && !moved.stays && !moved.all ? `Controller ${moved.player} is on the monitor` : markerText(moved);
}
