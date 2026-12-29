// Press and hold, for a button that does one thing when tapped and another when held: the Control Center's power button
// (tap sleeps, hold turns off), every Close button (tap suspends, hold 1 s closes fully), Start on a widget (tap the
// extended view, hold the full page), hold A to move widgets, hold B to close a video. A ring fills while the button is
// held; letting go after the tap window but before the ring is full does nothing.
//
// Core 2.4.0: this is one of the two faces of the one hold rule (./controls/holdEngine.ts; the other is ./controls/hold.ts's
// pressOrHold for the shell's pass-through holds). A pad hold lasts while the button is really down, read from the
// controller itself (input.ts's corePadState), not from the repeats input.ts sends to the screen in front: in 2.3.0 a
// hidden layer ranked above the Control Center's bottom row stopped those repeats, and the hold gave up at about 55 %.
// A keyboard key ends with its keyup; a pointer with its up; a press with nothing to wait for (a click on a hint) taps.
// Each hold writes one line to the log: finished, tapped, or cancelled and why ([core:hold]).
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import "./hold.css";
import { corePadState, onHoldOwnerLost, type Action, type Handler, type Result } from "../input";
import { browserClock, holdLogLine, RING_SHOWS_MS, runHold, type CancelReason, type HoldOutcome, type HoldRun } from "./controls/holdEngine";

/** When the ring shows (T23Holds); a release before the map's TAP_LIMIT_MS is still a tap. */
export const TAP_MS = RING_SHOWS_MS;

type Origin = Parameters<Handler>[3];
type Device = "pad" | "keys" | "pointer";

export type HoldState = { holding: boolean; ms: number };

/** Writes the hold's one log line. */
export function logHold(where: string, action: Action | string, outcome: HoldOutcome, heldMs: number, ms: number) {
  void import("../api").then(({ api }) => api.log("info", holdLogLine(where, action, outcome, heldMs, ms)), () => {});
}

export function usePressHold({ action, ms, onTap, onDone, where }: {
  action: Action; ms: number; onTap: () => void; onDone: () => void;
  /** Names the button in the log ("Close game (the Control Center)"). */
  where?: string;
}) {
  const run = useRef<{ hold: HoldRun; device: Device; key?: string; stopOwner: () => void } | undefined>(undefined);
  const ringTimer = useRef<number | undefined>(undefined);
  const [holding, setHolding] = useState(false);
  const [pressed, setPressed] = useState(false);
  const latest = useRef({ onTap, onDone, where });
  latest.current = { onTap, onDone, where };

  const settle = useCallback(() => {
    window.clearTimeout(ringTimer.current);
    ringTimer.current = undefined;
    const current = run.current;
    run.current = undefined;
    current?.stopOwner();
    setHolding(false);
    setPressed(false);
  }, []);
  const cancelWith = useCallback((reason: CancelReason) => { run.current?.hold.cancel(reason); }, []);
  const cancel = useCallback(() => cancelWith("stopped"), [cancelWith]);
  useEffect(() => () => cancelWith("gone"), [cancelWith]);

  const begin = (device: Device, key?: string) => {
    if (run.current) return;
    const hold = runHold({
      ms, clock: browserClock,
      read: device === "pad" ? () => corePadState(action) : undefined,
      onEnd: (outcome, heldMs) => {
        settle();
        logHold(latest.current.where ?? `${action} hold`, action, outcome, heldMs, ms);
        if (outcome.result === "done") latest.current.onDone();
        else if (outcome.result === "tap") latest.current.onTap();
      },
    });
    // The screen that took the press goes away, or a dialog opens over it: the hold ends with nothing done.
    const stopOwner = onHoldOwnerLost(() => hold.cancel("owner"));
    run.current = { hold, device, key, stopOwner };
    setPressed(true);
    ringTimer.current = window.setTimeout(() => { if (run.current?.hold === hold) setHolding(true); }, RING_SHOWS_MS);
  };
  const release = (device: Device) => {
    const current = run.current;
    if (!current || current.device !== device) return;
    current.hold.release();
  };

  // A key's own keyup ends its press. Losing the window or hiding it ends any press with nothing done.
  useEffect(() => {
    if (!pressed) return;
    const up = (event: KeyboardEvent) => {
      if (run.current?.device === "keys" && event.key === run.current.key) release("keys");
    };
    const blur = () => cancelWith("blur");
    const hidden = () => { if (document.hidden) cancelWith("hidden"); };
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [pressed]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Call from the screen's useInput for `action`. */
  const handle = (repeat: boolean, phase: "press" | "release" | undefined, origin: Origin, key?: string): Result => {
    if (phase === "release") { release("pad"); return "silent"; }
    if (repeat) return "silent"; // repeats don't keep a hold alive: the button's own state does
    if (origin === "browserPad" || origin === "nativePad") { begin("pad"); return "silent"; }
    if (key) { begin("keys", key); return "silent"; }
    latest.current.onTap();
    return "silent";
  };
  const lastPointer = useRef(0);
  /** Spread on the button so a mouse or touch can hold it too; its click then does nothing more. */
  const pointer = {
    onPointerDown: (event: ReactPointerEvent) => { if (event.button === 0) { lastPointer.current = Date.now(); begin("pointer"); } },
    // Core 3.4.0 (code check N0408): the click after a long press comes right after this, so it isn't read as a tap.
    onPointerUp: () => { lastPointer.current = Date.now(); release("pointer"); },
    onPointerLeave: () => { if (run.current?.device === "pointer") cancelWith("pointer"); },
    onPointerCancel: () => { if (run.current?.device === "pointer") cancelWith("pointer"); },
  };
  /** A click that no pointer press came before (assistive tools): a tap. */
  const click = () => { if (Date.now() - lastPointer.current > 1500) latest.current.onTap(); };
  /** The screen's padRepeat: the held button's release comes back to it quickly (the hold reads the button either way). */
  const holdRepeat = (pressedAction: Action) => pressedAction === action;
  return { holding, ms, handle, pointer, click, holdRepeat, cancel };
}

/** The ring that fills while held (drawn from RING_SHOWS_MS, when it shows, to the end). */
export function HoldRing({ state, className }: { state: HoldState; className?: string }) {
  if (!state.holding) return null;
  const from = Math.min(.9, RING_SHOWS_MS / state.ms);
  return <svg className={`core-hold-ring${className ? " " + className : ""}`} viewBox="0 0 32 32" aria-hidden="true"
    style={{ "--core-hold-ms": `${state.ms - RING_SHOWS_MS}ms`, "--core-hold-from": `${(1 - from) * 88}` } as CSSProperties}>
    <circle className="core-hold-track" cx="16" cy="16" r="14" />
    <circle className="core-hold-fill" cx="16" cy="16" r="14" />
  </svg>;
}
