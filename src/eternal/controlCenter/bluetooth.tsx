// Core 2.3.0 (board T22QuickSettings): the tile says what's connected ("2 connected", their names under it); A opens the
// Bluetooth panel (bluetoothPanel.tsx), X on the tile turns Bluetooth on or off (still asking first when a controller
// would drop).
// Core 2.2.0 (his 2.1.0 tour): the Bluetooth tile in Quick settings, beside Sound. "Bluetooth · On" / "Off"; A flips
// Windows' own radio switch (src-tauri/src/eternal/bluetooth.rs, Windows.Devices.Radios, the Action Center's button).
// When a controller is connected over Bluetooth, turning it off asks once first (a second press within a few seconds goes
// ahead), since the controller in hand would drop. A PC without a Bluetooth radio never shows the tile.
//
// The tile joins Quick settings through audioMenu.tsx (coreAudioControls and coreAudioPins), the same door Sound and
// Microphone use, so QuickSettingsControls.tsx (Aster's) needs no new line.
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api, isTauri, type ConnectedController } from "../../api";
import { patchAster } from "../../aster";
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { useStore } from "../../store";
import { Layer, useInput } from "../../input";
import { connectedNames, useBluetoothDevices } from "./bluetoothPanel";
import { core } from "../coreApi";
import { placeBeside } from "./cc22";
import "./widgets22.css";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed
import { useAfterOpen } from "./openSteps"; // Core 4.0.0 (tour 26): first reads after the open motion

declare module "../../types" {
  interface AsterSettings {
    /** Core 2.2.0: the Bluetooth tile was placed beside Sound once (after that the pins are the player's own). */
    coreBluetoothPinPlaced?: boolean;
  }
}

export const CORE_BLUETOOTH_PIN = "core-bluetooth";

type Radio = { present: boolean; on: boolean; disabled: boolean };
type State = {
  radio: Radio | null;
  /** On its way to this state. */
  switching: boolean | null;
  /** Controllers connected over Bluetooth, read with the radio. */
  pads: ConnectedController[];
  /** Until when a second press turns it off (the one ask). */
  armedUntil: number;
};

export const useBluetooth = create<State>(() => ({ radio: null, switching: null, pads: [], armedUntil: 0 }));

const ASK_MS = 6000;

async function read(pads = true) {
  if (!isTauri) return;
  try {
    const radio = await core<Radio>("bluetooth_state");
    useBluetooth.setState({ radio });
    if (!pads) return;
    if (radio.present && radio.on) {
      const list = await api.connectedControllers().catch(() => [] as ConnectedController[]);
      useBluetooth.setState({ pads: list.filter((pad) => pad.connection === "bluetooth") });
    } else useBluetooth.setState({ pads: [] });
  } catch {
    // An older Core without the command, or Windows didn't answer: the tile stays hidden.
    if (!useBluetooth.getState().radio) useBluetooth.setState({ radio: { present: false, on: false, disabled: false } });
  }
}

// Read once when Core starts (main window only), so Quick settings already knows whether to show the tile.
if (isTauri && typeof window !== "undefined" && !new URLSearchParams(location.search).get("overlay")) {
  window.setTimeout(() => void read(false), 2500);
  // 4.0.0 (code check N0334): a radio not found (not ready yet, or an adapter plugged in later) is looked for again each
  // minute, so the tile isn't missing for the rest of the session.
  window.setInterval(() => { if (useBluetooth.getState().radio?.present === false && !document.hidden) void read(false); }, 60_000);
}

/** Whether Quick settings should offer the tile: not on a PC without a radio (unknown counts as yes until read). */
export const bluetoothOffered = () => useBluetooth.getState().radio?.present !== false;

const padName = (pad: ConnectedController) => pad.name.replace(/\s*\((?:STANDARD GAMEPAD|Vendor)[^)]*\)\s*$/i, "").trim() || t("Your controller");

/** A, on the tile. */
export async function toggleBluetooth() {
  const state = useBluetooth.getState();
  if (!state.radio?.present || state.switching != null) return;
  if (state.radio.disabled) { notify(t("Bluetooth is off in Windows itself, so Core can't turn it on from here."), "info"); return; }
  const on = !state.radio.on;
  if (!on) {
    // 4.0.0 (code check N1245): whether the question was on screen is read at the press, before the wait.
    const armed = Date.now() <= state.armedUntil;
    // Fresh look at what's on it: the pad in hand would drop.
    const pads = await api.connectedControllers().then((list) => list.filter((pad) => pad.connection === "bluetooth"), () => state.pads);
    useBluetooth.setState({ pads });
    if (pads.length && !armed) {
      useBluetooth.setState({ armedUntil: Date.now() + ASK_MS });
      const who = pads.length === 1 ? padName(pads[0]) : t("{n} controllers", { n: pads.length });
      notify(t("{who} is on Bluetooth and would drop. Press Bluetooth again to turn it off anyway.", { who }), "info");
      window.setTimeout(() => { if (Date.now() >= useBluetooth.getState().armedUntil) useBluetooth.setState({ armedUntil: 0 }); }, ASK_MS + 50);
      return;
    }
  }
  useBluetooth.setState({ switching: on, armedUntil: 0 });
  try {
    const radio = await core<Radio>("bluetooth_set", { on });
    useBluetooth.setState({ radio });
  } catch (error) {
    notify(errorText(error), "warn");
  } finally {
    useBluetooth.setState({ switching: null });
    void read();
  }
}

/** The pins with the tile beside Sound, until the player has seen it there once (then their own order stands). */
export function withBluetoothPin(ids: string[], sound: string): string[] {
  if (ids.includes(CORE_BLUETOOTH_PIN) || !useBluetooth.getState().radio?.present) return ids;
  if (useStore.getState().settings?.aster?.coreBluetoothPinPlaced) return ids;
  return placeBeside(ids, sound, CORE_BLUETOOTH_PIN);
}

let lastPins: string[] | null = null;
/** audioMenu.tsx's coreAudioPins tells this file the pins it showed, so placing the tile can keep them. */
export const rememberPins = (ids: string[]) => { lastPins = ids; };

/** Writes the tile's place once (with the rest of the pins as shown), so removing it later (Y) sticks. */
function placeOnce() {
  const settings = useStore.getState().settings;
  if (!settings || settings.aster?.coreBluetoothPinPlaced || !lastPins?.includes(CORE_BLUETOOTH_PIN)) return;
  void patchAster({ quickPins: lastPins, coreBluetoothPinPlaced: true }).catch(quiet("settings", "the Bluetooth tile's pin wasn't saved"));
}

const ICON = <svg className="aster-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
  strokeLinecap="round" strokeLinejoin="round"><path d="M7 7.5 17 16.5 12 21V3l5 4.5L7 16.5" /></svg>;

/** The tile, drawn like Sound's: name and state on top, a quiet line under them. */
export function BluetoothTile({ focused, dashboard, onFocus, activate }: {
  focused?: boolean; dashboard?: boolean; onFocus?: () => void; activate: () => void;
}) {
  const { radio, switching, pads, armedUntil } = useBluetooth();
  const button = useRef<HTMLButtonElement>(null);
  const paired = useBluetoothDevices(!!radio?.on);
  // Core 2.4.0: whether the tile's button has the focus (in the Control Center `focused` only marks a tile being moved).
  const [hasFocus, setHasFocus] = useState(false);
  useEffect(() => { setHasFocus(!!button.current && button.current.ownerDocument.activeElement === button.current); }, []);
  // meaning: options (X on the tile turns it on or off; the Control Center's Quick settings answer at Layer.update + 11).
  // Core 2.4.0 (2.3.0 tour: Sleep and Close game stopped halfway): the layer is there only while the tile has the focus.
  // Always there, it ranked above the Control Center's bottom row (Layer.update + 11) and made Core think it owned every
  // held A. A test keeps every tile's layer focus-only (src/eternal/controls/holds.test.mjs).
  useInput((action, repeat) => {
    if (action !== "x" || !button.current || button.current.ownerDocument.activeElement !== button.current) return false;
    if (!repeat) void toggleBluetooth();
    return "silent";
  }, Layer.update + 12, !!dashboard && !!radio?.present && (hasFocus || !!focused));
  const settled = useAfterOpen(); // 4.0.0 (tour 26): the last state shows at once, the first read waits for the rise
  useEffect(() => {
    if (!settled) return;
    void read();
    const timer = window.setInterval(() => void read(), 5000);
    return () => window.clearInterval(timer);
  }, [settled]);
  useEffect(() => { if (dashboard && radio?.present) placeOnce(); }, [dashboard, radio?.present]);
  if (radio && !radio.present) return null;
  const on = switching ?? !!radio?.on;
  const connected = paired.filter((device) => device.connected);
  const value = !radio ? "–" : !on ? t("Off") : connected.length ? t("{n} connected", { n: connected.length }) : t("On");
  const armed = armedUntil > Date.now();
  const line = !radio ? t("Reading…")
    : switching != null ? t(switching ? "Turning on…" : "Turning off…")
    : armed ? t("Press again: {who} drops", { who: pads.length === 1 ? padName(pads[0]) : t("your controllers") })
    : radio.disabled ? t("Off in Windows itself")
    : !radio.on ? t("X turns it on")
    : connected.length ? connectedNames(paired)
    : pads.length === 1 ? padName(pads[0])
    : pads.length > 1 ? t("{n} controllers on it", { n: pads.length })
    : t("Nothing connected");
  return <div className="cc-quick-tile core-audio-tile core-bt-tile">
    <button ref={button} type="button" className={`cc-quick-control${focused ? " is-focused" : ""}${armed ? " is-asking" : ""}`}
      data-cc-widget-control={dashboard ? `quick:${CORE_BLUETOOTH_PIN}` : undefined} data-quick-option={CORE_BLUETOOTH_PIN}
      aria-haspopup="dialog" aria-label={`${t("Bluetooth")} ${value}. ${line}`}
      onFocus={() => { setHasFocus(true); onFocus?.(); }} onBlur={() => setHasFocus(false)} onClick={activate}>
      {ICON}
      <strong>{t("Bluetooth")}</strong>
      <output>{value}</output>
      <span className="core-audio-tile-name"><span>{line}</span></span>
    </button>
  </div>;
}
