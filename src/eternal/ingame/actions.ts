// Core 3.0.0: the in-game shortcut actions (Home + right stick in emulators, Home + left stick in PC games) and the
// small dial over the game (boards ScStick, ScLeft). The controls worker reads Home and the sticks (Rust's StickReader,
// src/eternal/controls/shortcuts.ts) and calls these; nothing here reads the pad.
//
// Contract (common.md, "In-game shortcut actions"):
//   runIngameAction(id, phase)  phase "press" | "hold" | "release"
//   showDial(stick, game)       stick "left" | "right"
//   moveDial(x, y)              the stick while the dial shows (-1..1, y down), so the dial lights the way it points
//   hideDial()
//
// This runs in Core's main window, which sits behind the game: the dial itself is drawn in its own overlay window
// (src-tauri/src/eternal/ingame/dial.rs, Dial.tsx), so this side only works out what it shows and sends it there.
// Rust runs the actions (src-tauri/src/eternal/ingame/mod.rs) and logs each one as [core:ingame]; the page logs the two
// it handles itself (the FPS counter, and a load let go before its ring filled).

import { isTauri } from "../../api";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { buildDial, resultLines, sameDial, type DialState, type IngameContext, type Lines, type Outcome } from "./dialModel";

export type IngameActionId =
  | "emu.save" | "emu.load" | "emu.ffToggle" | "emu.rewind"
  | "pc.clip30" | "pc.gameMute" | "pc.lossless" | "pc.fps";
export type IngamePhase = "press" | "hold" | "release";
export type DialStick = "left" | "right";
/** What the caller knows about the game in front. Every field is optional: Core works out the rest itself. */
export type IngameGame = { id?: string; title?: string; name?: string; emulated?: boolean } | null | undefined;

export type IngameResult = { ok: boolean; title: string; sub?: string };

export const INGAME_ACTIONS: readonly IngameActionId[] = [
  "emu.save", "emu.load", "emu.ffToggle", "emu.rewind", "pc.clip30", "pc.gameMute", "pc.lossless", "pc.fps",
];

/** How long a result stays on the dial (the boards: "It stays 2 seconds"). */
export const RESULT_MS = 2000;

type Result = Lines & { ok: boolean; until: number | null };
type Session = {
  shown: boolean;
  stick: DialStick;
  /** The page's word on the game (controls' frontGame): Rust follows it, so the dial and the stick always agree. */
  emulated: boolean | undefined;
  context: IngameContext | null;
  x: number;
  y: number;
  result: Result | null;
  ring: number | null;
  fastForward: boolean;
  /** Each showDial starts a new one; an answer for an older one is dropped. */
  serial: number;
};

const session: Session = { shown: false, stick: "right", emulated: undefined, context: null, x: 0, y: 0, result: null, ring: null,
  fastForward: false, serial: 0 };
let sent: { state: DialState; visible: boolean } | null = null;

function log(line: string) {
  if (isTauri) void core("ingame_log", { line }).catch(() => undefined);
}

/** What the dial shows now, and whether its window stays up (the panel, or only the fast-forward sign). */
export function dialNow(now = Date.now()): { state: DialState; visible: boolean } {
  if (session.result && session.result.until !== null && session.result.until <= now) session.result = null;
  // The sign shows over its own emulator only: never over Core's screens or another program.
  // 3.4.0 (N1440): and only while the program in front is the emulator that has it on (context.fastForward).
  const sign = session.fastForward && session.context?.kind === "emulator" && session.context.fastForward === true;
  const state = buildDial({ shown: session.shown, stick: session.stick, context: session.context, x: session.x, y: session.y,
    result: session.result, ring: session.ring, sign }, t);
  return { state, visible: state.panel || sign };
}

function push() {
  const next = dialNow();
  if (sent && sent.visible === next.visible && sameDial(sent.state, next.state)) return;
  if (!next.visible && !sent?.visible) { sent = next; return; } // already down: nothing to send
  sent = next;
  if (isTauri) void core("ingame_dial", { state: next.state, visible: next.visible }).catch(() => undefined);
}

let resultTimer: number | undefined;
function keepResult(result: Result) {
  session.result = result;
  window.clearTimeout(resultTimer);
  // The overlay fades the result by itself at `expires`; this only takes the window down after it (a page behind the
  // game may have its timers slowed, which then only delays the hide of a panel already faded).
  if (result.until !== null) resultTimer = window.setTimeout(push, result.until - Date.now() + 40);
}

/** Context from Rust for the game in front: what each direction can do here, and why not. */
async function refreshContext(serial: number, background = false) {
  if (!isTauri) return;
  // 3.4.0 (N1440): the look every few seconds sends no hint, so a program switched to since isn't taken for the emulator.
  const context = await core<IngameContext>("ingame_context", { emulated: background ? null : session.emulated ?? null }).catch(() => null);
  if (!context || serial !== session.serial) return;
  session.context = context;
  if (!context.fastForwardAny) session.fastForward = false;
  else if (context.kind === "emulator" && context.fastForward) session.fastForward = true;
  push();
}

/** While fast-forward is on, a look every few seconds: its sign goes once its emulator has it off or has closed. */
let signTimer: number | undefined;
function watchSign() {
  window.clearInterval(signTimer);
  if (!session.fastForward) return;
  signTimer = window.setInterval(() => {
    if (!session.fastForward) { window.clearInterval(signTimer); return; }
    if (!session.shown) void refreshContext(session.serial, true);
  }, 3000);
}

/** Home is held and a stick moved: the dial comes up in the bottom right of the game's screen. */
export function showDial(stick: DialStick, game?: IngameGame): void {
  session.serial += 1;
  session.shown = true;
  session.stick = stick;
  session.x = 0;
  session.y = 0;
  session.ring = null;
  session.emulated = game?.emulated;
  // Until Rust answers, the page's own word on the game, so the wrong stick is dimmed from the first frame.
  if (game?.emulated !== undefined) {
    const kind = game.emulated ? "emulator" : "pc";
    if (session.context?.kind !== kind) session.context = { kind, actions: [] };
  }
  push();
  void refreshContext(session.serial);
}

/** The stick's position, -1..1 on each axis, y down positive (SDL's and the gamepad API's convention). */
export function moveDial(x: number, y: number): void {
  if (!session.shown) return;
  session.x = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
  session.y = Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0;
  push();
}

/** Home let go (or the stick's shortcut ended): the dial goes, after any result has had its two seconds. */
export function hideDial(): void {
  session.shown = false;
  session.x = 0;
  session.y = 0;
  session.ring = null;
  if (session.result?.until === null) session.result = null; // "Rewinding" ends with the stick
  push();
}

const available = (id: IngameActionId) => session.context?.actions.find((action) => action.id === id)?.available !== false;

/** The FPS counter is the page's own (perf/state.ts): one press shows or hides it, in any PC game, anti-cheat or not. */
async function toggleFps(outcome: Outcome): Promise<Outcome> {
  const { overlayShown } = await import("../perf/overlayRules");
  const { togglePerformancePin } = await import("../controlCenter/performance");
  const state = useStore.getState();
  const aster = state.settings?.aster;
  const front = state.running.find((entry) => entry.detected)?.id ?? null;
  const before = overlayShown(aster?.corePerfOverlay, !!aster?.corePerformancePinned, front).on;
  togglePerformancePin();
  const on = !before;
  log(`pc.fps press in ${outcome.title ?? "the game"} via Core's FPS counter: done, now ${on ? "on" : "off"}`);
  return { ...outcome, state: "done", on };
}

/** One step of a stick shortcut (the controls worker's call). Load waits for its hold: its press starts the ring and
 *  its release, before the ring fills, cancels it. Rewind runs from press to release. The rest run on press. */
/** 3.4.0 (code check 21, N1433): the rewind press still on its way to Rust; its release waits for it, so a quick flick
 *  can't let go before the press has started (3.3.0: the emulator rewound for up to 60 s with the stick let go). */
let rewindPress: Promise<unknown> | null = null;

export async function runIngameAction(id: IngameActionId, phase: IngamePhase): Promise<IngameResult> {
  if (!INGAME_ACTIONS.includes(id)) return { ok: false, title: t("Core can't do that here") };
  if (id === "emu.load" && phase === "press") {
    if (!available(id)) return { ok: false, title: t("Not in this game") };
    session.ring = Date.now();
    push();
    return { ok: true, title: t("Keep holding") };
  }
  if (id === "emu.load" && phase === "release") {
    if (session.ring !== null) log("emu.load release: let go before the ring filled, nothing loaded");
    session.ring = null;
    push();
    return { ok: true, title: t("Nothing loaded") };
  }
  if (phase === "hold" && id !== "emu.load") return { ok: true, title: "" };
  if (phase === "release" && id !== "emu.rewind") return { ok: true, title: "" };

  const fallback: Outcome = { id, state: "failed", message: t("Core couldn't run it") };
  if (id === "emu.rewind" && phase === "release" && rewindPress) await rewindPress.catch(() => undefined);
  const asked: Promise<Outcome> = isTauri
    ? core<Outcome>("ingame_action", { id, phase, emulated: session.emulated ?? null }).catch((error: unknown) =>
      ({ ...fallback, message: error instanceof Error ? error.message : String(error) }))
    : Promise.resolve({ ...fallback, message: t("Core's own features need the app") });
  if (id === "emu.rewind" && phase === "press") {
    rewindPress = asked;
    void asked.finally(() => { if (rewindPress === asked) rewindPress = null; });
  }
  let outcome: Outcome = await asked;
  if (id === "emu.load") session.ring = null;
  // 3.4.0 (N1433): every rewind release clears a "Rewinding" left up, even when Rust had nothing to let go.
  if (id === "emu.rewind" && phase === "release" && session.result?.until === null) session.result = null;
  if (outcome.state === "ignored") { push(); return { ok: true, title: "" }; }
  if (outcome.state === "page" && id === "pc.fps") outcome = await toggleFps(outcome);

  if (id === "emu.rewind" && phase === "release") {
    if (session.result?.until === null) session.result = null;
    push();
    return { ok: outcome.state === "done", title: t("Playing on") };
  }
  if (id === "emu.ffToggle" && outcome.state === "done") {
    session.fastForward = !!outcome.on;
    // 3.4.0 (N1440): the sign shows at once (the context's own word comes with the next look).
    if (session.context) session.context = { ...session.context, fastForward: !!outcome.on };
    watchSign();
  }
  const lines = resultLines(outcome, session.context, t);
  const held = id === "emu.rewind" && outcome.state === "done";
  keepResult({ ...lines, until: held ? null : Date.now() + RESULT_MS });
  push();
  return { ok: lines.ok, title: lines.title, sub: lines.sub };
}

/** Called once from src/eternal/index.ts (Core's main window only): the last 30 seconds' switch reaches Rust at start and
 *  on every change, so its rolling recording starts and stops with it. Off by default. */
export function watchIngame(): void {
  if (!isTauri) return;
  let last: boolean | undefined;
  const send = () => {
    const settings = useStore.getState().settings;
    if (!settings) return; // never before settings load: a default isn't his choice
    const on = settings.aster?.eternal?.clipLast30 === true;
    if (on === last) return;
    last = on;
    void core("ingame_clip_set", { on }).catch(() => undefined);
  };
  send();
  useStore.subscribe(send);
}
