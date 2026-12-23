// The Control Center's power button in Core (1.3.0): a press puts the PC to sleep; holding A on it powers
// off, with a crimson ring filling around the button and the line "Keep holding to power off". Core 2.4.0 (T23Holds): the
// hold is the controls map's 1 s hold to confirm, like every final hold, on the one hold rule (../hold.tsx).
// Letting go early does nothing. Restart stays its own button. Aster mode keeps Aster's Power off (press
// twice), so this only answers while Core's marks are on.
import { useEffect, useState } from "react";
import { errorText, t } from "../../i18n";
import { useInput, type Action } from "../../input";
import { requestShellPowerAction } from "../../shellPower";
import { flushSettings, toast } from "../../store";
import { core } from "../coreApi";
import { HoldRing, usePressHold } from "../hold";
import { CONFIRM_MS } from "../controls/map";
import { useCoreMarks } from "../shell/marks";
import { coreAfterSleep, coreBeforeSleep } from "../motion/power";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

/** How long A is held to power off: the map's CONFIRM_MS. */
export const POWER_OFF_MS = CONFIRM_MS;
export const CORE_POWER_ID = "shutdown";

/** Saves settings, then sleeps. Pauses nothing else: Windows does that, and the session wakes as it was. */
export async function sleepPc() {
  await flushSettings();
  await import("../system/homeAssistant").then(({ haGoingToSleep }) => haGoingToSleep()).catch(quiet("ha", "Home Assistant didn't hear that the PC is going to sleep")); // 1.4.0: Home Assistant hears it first
  await coreBeforeSleep(); // 1.4.0: the sleep animation, then the LG TV turns off (src/eternal/motion)
  try { await core("power_sleep"); } finally { coreAfterSleep(); }
}

/**
 * Wires the power button. `selected`: the button has the focus in the Control Center's footer.
 * `leave(run)` closes the Control Center and then runs the action (QuickMenu's leave).
 */
export function useCorePowerButton(selected: boolean, priority: number, leave: (run: () => void) => void) {
  const on = useCoreMarks();
  const hold = usePressHold({
    action: "a", ms: POWER_OFF_MS, where: "Sleep (Control Center)",
    onTap: () => leave(() => void sleepPc().catch((error) => toast(errorText(error), "warn"))),
    onDone: () => leave(() => requestShellPowerAction("shutdown")),
  });
  useInput((action: Action, repeat, phase, origin, key) => action === "a" ? hold.handle(repeat, phase, origin, key) : false,
    priority, on && selected, hold.holdRepeat);
  return {
    on,
    holding: hold.holding,
    /** The button's tooltip: what a press does, and what holding is doing. */
    tooltip: hold.holding ? t("Keep holding to power off") : t("Sleep · hold to power off"),
    label: t("Sleep"),
    /** Spread on the button: a mouse or touch can hold it too. */
    pointer: hold.pointer,
    /** The button's click (QuickMenu's activate): a click with no pointer press before it sleeps. */
    click: hold.click,
    ring: <HoldRing state={hold} className="core-power-ring" />,
  };
}

/**
 * Core 2.4.0 (T23Holds: "Restart: a tap shows the ring, hold 1 s restarts the PC"): the Control Center's Restart button
 * in Core. A tap does nothing but show the ring's empty track and say to hold; holding A for the map's 1 s (the ring fills)
 * restarts. Aster mode keeps Aster's press twice.
 */
export function useCoreRestartButton(selected: boolean, priority: number, leave: (run: () => void) => void) {
  const on = useCoreMarks();
  const [nudge, setNudge] = useState(false);
  useEffect(() => {
    if (!nudge) return;
    const timer = window.setTimeout(() => setNudge(false), 1400);
    return () => window.clearTimeout(timer);
  }, [nudge]);
  useEffect(() => { if (!selected) setNudge(false); }, [selected]);
  const hold = usePressHold({
    action: "a", ms: CONFIRM_MS, where: "Restart (Control Center)",
    onTap: () => setNudge(true),
    onDone: () => leave(() => requestShellPowerAction("restart")),
  });
  useInput((action: Action, repeat, phase, origin, key) => action === "a" ? hold.handle(repeat, phase, origin, key) : false,
    priority, on && selected, hold.holdRepeat);
  return {
    on,
    holding: hold.holding || nudge,
    tooltip: hold.holding ? t("Keep holding to restart") : nudge ? t("Hold A to restart") : t("Restart · hold"),
    pointer: hold.pointer,
    /** The button's click (QuickMenu's activate): it only says to hold. */
    click: () => setNudge(true),
    ring: hold.holding ? <HoldRing state={hold} className="core-power-ring" />
      : nudge ? <svg className="core-hold-ring core-power-ring is-nudge" viewBox="0 0 32 32" aria-hidden="true"><circle className="core-hold-track" cx="16" cy="16" r="14" /></svg>
      : null,
  };
}
