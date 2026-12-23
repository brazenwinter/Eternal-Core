// Core 3.0.0: what the stick shortcuts' dial shows (boards ScStick, ScLeft), worked out from the stick, what's in front and
// the last result. Pure, so dialModel.test.mjs runs it as written; actions.ts feeds it and Dial.tsx draws what it returns.

export type DialStick = "left" | "right";
export type Dir = "up" | "right" | "down" | "left";
export type IngameActionId =
  | "emu.save" | "emu.load" | "emu.ffToggle" | "emu.rewind"
  | "pc.clip30" | "pc.gameMute" | "pc.lossless" | "pc.fps";
export type DialIcon = "save" | "load" | "ff" | "rewind" | "clip" | "mute" | "lossless" | "fps";

/** What the dial's stick does each way: the right stick for emulators, the left for PC games (signed off 22 Dec). */
export const STICK_ACTIONS: Record<DialStick, Record<Dir, IngameActionId>> = {
  right: { up: "emu.save", right: "emu.ffToggle", down: "emu.load", left: "emu.rewind" },
  left: { up: "pc.clip30", right: "pc.lossless", down: "pc.gameMute", left: "pc.fps" },
};

export const ICONS: Record<IngameActionId, DialIcon> = {
  "emu.save": "save", "emu.load": "load", "emu.ffToggle": "ff", "emu.rewind": "rewind",
  "pc.clip30": "clip", "pc.gameMute": "mute", "pc.lossless": "lossless", "pc.fps": "fps",
};

/** The name lit before anything runs. Short enough for the dial's line at 1080p. */
const NAMES: Record<IngameActionId, string> = {
  "emu.save": "Save your place", "emu.load": "Load your save", "emu.ffToggle": "Fast-forward", "emu.rewind": "Rewind",
  "pc.clip30": "Last 30 seconds", "pc.gameMute": "Game sound", "pc.lossless": "Lossless Scaling", "pc.fps": "FPS counter",
};

/** One action as Rust's ingame_context reports it. */
export type ActionState = { id: IngameActionId; available: boolean; reason?: string | null; how?: string | null };
export type IngameContext = {
  kind: "emulator" | "pc" | "none";
  title?: string | null;
  emulator?: string | null;
  console?: string | null;
  antiCheat?: string | null;
  admin?: boolean;
  actions: ActionState[];
  fastForward?: boolean;
  fastForwardAny?: boolean;
  gameMuted?: boolean;
  losslessInstalled?: boolean;
  losslessScaling?: boolean;
  clip?: { on: boolean; recording: boolean; readySeconds: number };
};
/** What Rust's ingame_action answers (the page fills in the FPS counter itself). */
export type Outcome = {
  id: string;
  state: "done" | "unavailable" | "failed" | "ignored" | "page";
  reason?: string | null;
  on?: boolean | null;
  title?: string | null;
  emulator?: string | null;
  console?: string | null;
  how?: string | null;
  /** A save or load's slot where Core picks one ("8", "1", "newest"); none for the emulator's selected slot. */
  slot?: string | null;
  message?: string | null;
};

export type Lines = { title: string; sub: string };
export type Translate = (text: string, values?: Record<string, string | number>) => string;
const plain: Translate = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values?.[key] ?? ""));

/** The way the stick points, or null inside the dead zone (a little movement lights nothing). */
export function directionOf(x: number, y: number, dead = 0.35): Dir | null {
  if (Math.hypot(x, y) < dead) return null;
  if (Math.abs(x) >= Math.abs(y)) return x > 0 ? "right" : "left";
  return y > 0 ? "down" : "up";
}

/** All the way: what runs a shortcut. */
export function isFullPush(x: number, y: number): boolean { return Math.hypot(x, y) >= 0.85; }

/** The stick that is wrong for what's in front: the right stick in a PC game, the left in an emulator. */
export function wrongStick(stick: DialStick, kind: IngameContext["kind"]): boolean {
  return (stick === "right" && kind === "pc") || (stick === "left" && kind === "emulator");
}

/** Why one can't run, in the dial's two lines. */
export function reasonLines(reason: string | null | undefined, context: IngameContext | null, t: Translate = plain): Lines {
  const emulator = context?.emulator ?? t("This emulator");
  const console = context?.console ?? emulator;
  switch (reason) {
    case "no-rewind": return { title: t("No rewind here"), sub: t("{console} can't", { console }) };
    case "no-states": return { title: t("No save states here"), sub: t("{console} has none", { console }) };
    case "not-set": return { title: t("Not set up yet"), sub: t("Core doesn't know {emulator}'s key", { emulator }) };
    case "cannot": return { title: t("Not in this game"), sub: t("{emulator} can't", { emulator }) };
    case "anti-cheat": return { title: t("Not in this game"), sub: t("It has anti-cheat") };
    case "admin": return { title: t("Not in this game"), sub: t("It runs as administrator") };
    case "not-installed": return { title: t("Lossless Scaling"), sub: t("Not installed on this PC") };
    case "clip-off": return { title: t("Turn it on first"), sub: t("Settings › Controllers › Capture") };
    case "no-game": return { title: t("No game in front"), sub: t("Nothing to do here") };
    case "wrong-stick": return context?.kind === "pc"
      ? { title: t("Use the left stick"), sub: t("It's the one for PC games") }
      : { title: t("Use the right stick"), sub: t("It's the one for emulators") };
    default: return { title: t("Not in this game"), sub: t("Core can't do that here") };
  }
}

/** The slot line under "Saved" and "Loaded": the slot Core used where it picks one, otherwise the emulator's own. */
export function slotLine(outcome: Pick<Outcome, "slot">, t: Translate = plain): string {
  if (outcome.slot === "newest") return t("Your newest save");
  if (outcome.slot) return t("Slot {slot}", { slot: outcome.slot });
  return t("The slot you picked");
}

const capital = (text: string) => text ? text[0].toUpperCase() + text.slice(1) : text;

/** What ran, in the dial's two lines, and whether it gets the green tick. */
export function resultLines(outcome: Outcome, context: IngameContext | null, t: Translate = plain): Lines & { ok: boolean } {
  if (outcome.state === "unavailable") return { ...reasonLines(outcome.reason, context, t), ok: false };
  if (outcome.state === "failed") return { title: t("That didn't work"), sub: capital(outcome.message ?? t("Nothing changed")), ok: false };
  const on = outcome.on ?? false;
  switch (outcome.id as IngameActionId) {
    case "emu.save": return { title: t("Saved"), sub: slotLine(outcome, t), ok: true };
    case "emu.load": return { title: t("Loaded"), sub: slotLine(outcome, t), ok: true };
    case "emu.ffToggle": return on ? { title: t("Fast-forward"), sub: t("On. Push again to stop"), ok: true }
      : { title: t("Normal speed"), sub: t("Fast-forward is off"), ok: true };
    case "emu.rewind": return on ? { title: t("Rewinding"), sub: t("Let go to play on"), ok: true } : { title: t("Playing on"), sub: t("Rewind stopped"), ok: true };
    case "pc.clip30": return { title: t("Clip saved"), sub: t("The last 30 seconds"), ok: true };
    case "pc.gameMute": return on ? { title: t("Game muted"), sub: t("Push again to hear it"), ok: true }
      : { title: t("Game sound on"), sub: t("Push again to mute it"), ok: true };
    case "pc.lossless": return on ? { title: t("Lossless Scaling"), sub: t("On. Push again to stop"), ok: true }
      : { title: t("Lossless Scaling"), sub: t("Off. Push again to start it"), ok: true };
    case "pc.fps": return on ? { title: t("FPS counter on"), sub: t("Push again to hide"), ok: true }
      : { title: t("FPS counter off"), sub: t("Push again to show it"), ok: true };
    default: return { title: t("Done"), sub: "", ok: true };
  }
}

export type DialCell = { dir: Dir; id: IngameActionId; icon: DialIcon; dim: boolean };
/** What the overlay page draws. `tone`: lit (blue), done (green tick), dim (grey, with why), plain (no direction yet). */
export type DialState = {
  panel: boolean;
  stick: DialStick;
  cells: DialCell[];
  lit: Dir | null;
  tone: "plain" | "lit" | "done" | "dim";
  title: string;
  sub: string;
  check: boolean;
  /** The load ring, from this time (ms), while down is held all the way. */
  ring: number | null;
  /** The stick's knob, in the dial's own pixels from its middle. */
  knob: [number, number];
  /** The small fast-forward sign that stays while it's on. */
  sign: "ff" | null;
  /** When the result line goes (ms since 1970): the overlay fades it out itself then, even if no newer state comes. */
  expires: number | null;
};

export type DialInput = {
  shown: boolean;
  stick: DialStick;
  context: IngameContext | null;
  x: number;
  y: number;
  /** The last result, kept two seconds (`until`), or for as long as it's held (rewinding: until null). */
  result: (Lines & { ok: boolean; until: number | null }) | null;
  ring: number | null;
  /** The fast-forward sign shows (it's on, and its emulator is the game in front). */
  sign: boolean;
};

/** How far the knob moves at a full push, in the dial's pixels at 1080p (the boards show 7 at a light push). */
const KNOB_TRAVEL = 12;

/** The dial for this moment. */
export function buildDial(input: DialInput, t: Translate = plain): DialState {
  const { stick, context } = input;
  const actions = STICK_ACTIONS[stick];
  const wrong = !!context && wrongStick(stick, context.kind);
  const state = (id: IngameActionId) => context?.actions.find((action) => action.id === id);
  const cells: DialCell[] = (["up", "right", "down", "left"] as Dir[]).map((dir) => {
    const id = actions[dir];
    const known = state(id);
    return { dir, id, icon: ICONS[id], dim: wrong || (known ? !known.available : false) };
  });
  const dir = directionOf(input.x, input.y);
  const magnitude = Math.min(1, Math.hypot(input.x, input.y));
  const angle = Math.atan2(input.y, input.x);
  // Whole pixels only, so a stick resting still sends nothing new.
  const knob: [number, number] = magnitude < 0.05 ? [0, 0]
    : [Math.round(Math.cos(angle) * magnitude * KNOB_TRAVEL), Math.round(Math.sin(angle) * magnitude * KNOB_TRAVEL)];
  const base = { panel: input.shown || !!input.result, stick, cells, knob, sign: input.sign ? "ff" as const : null, expires: null };
  if (input.result) {
    return { ...base, lit: dir, tone: input.result.ok ? "done" : "dim", title: input.result.title, sub: input.result.sub, check: input.result.ok,
      ring: null, expires: input.result.until };
  }
  if (wrong) return { ...base, lit: dir, tone: "dim", ...reasonLines("wrong-stick", context, t), check: false, ring: null };
  if (context?.kind === "none") return { ...base, lit: dir, tone: "dim", ...reasonLines("no-game", context, t), check: false, ring: null };
  if (!dir) return { ...base, lit: null, tone: "plain", title: stick === "right" ? t("Emulator shortcuts") : t("Game shortcuts"),
    sub: t("Push the stick to pick one"), check: false, ring: null };
  const id = actions[dir];
  const known = state(id);
  if (known && !known.available) return { ...base, lit: dir, tone: "dim", ...reasonLines(known.reason, context, t), check: false, ring: null };
  if (id === "emu.load" && input.ring !== null) return { ...base, lit: dir, tone: "lit", title: t("Load your save"), sub: t("Keep holding"), check: false, ring: input.ring };
  const sub = id === "emu.load" ? t("Push and hold") : id === "emu.rewind" ? t("Push and hold") : t("Push all the way");
  return { ...base, lit: dir, tone: "lit", title: t(NAMES[id]), sub, check: false, ring: null };
}

/** Whether a new state is worth sending to the overlay (the stick moves at 60 a second; most moves change nothing drawn). */
export function sameDial(a: DialState | null, b: DialState): boolean {
  return !!a && JSON.stringify(a) === JSON.stringify(b);
}
