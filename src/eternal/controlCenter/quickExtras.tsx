// Quick settings' new tiles (Core 2.3.0, his 2.2.0 tour: "lacking options"; board T22QuickSettings): power plan, sound
// output, Game Mode, Auto HDR, variable refresh, network and the controllers' batteries. Each tile shows what's set and
// A moves it to the next value (his rule for every widget button), except Network (A reads it again) and Controllers
// (A opens the Bluetooth panel, where every pad's battery is). They come into Aster's Quick settings through the doors
// Sound, Microphone and Bluetooth already use (audioMenu.tsx: the tiles' ids, `coreQuickControls` for the Display and
// System groups), so pins, Show all and reordering treat them like any other tile.
import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { patchAster } from "../../aster";
import { AsterIcon } from "../../components/AsterIcon";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { controllerBatteriesSnapshot, useControllerBatteries } from "../../controllerBatteryState";
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { useStore } from "../../store";
import type { Quick } from "../../types";
import { core } from "../coreApi";
import { shortDeviceName } from "./audioNames";
import { openBluetoothPanel, useBluetoothDevices } from "./bluetoothPanel";
import "./quick23.css";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

export const CORE_EXTRA_PINS = {
  power: "core-power", output: "core-output", gameMode: "core-gamemode", autoHdr: "core-autohdr", vrr: "core-vrr",
  network: "core-network", pads: "core-pads",
} as const;
export type ExtraPin = (typeof CORE_EXTRA_PINS)[keyof typeof CORE_EXTRA_PINS];
export const CORE_EXTRA_PIN_IDS = Object.values(CORE_EXTRA_PINS) as string[];
export const isExtraPin = (id: string): id is ExtraPin => CORE_EXTRA_PIN_IDS.includes(id);

type Extras = { gameMode: boolean | null; autoHdr: boolean | null; variableRefresh: boolean | null };
type Network = { online: boolean; latency: number | null };
type PowerStatus = { activePlan: string; plans: { id: string; name: string }[] };
type State = {
  extras: Extras | null; network: Network | null; power: PowerStatus | null;
  /** On its way: the tile shows the new value at once and the read confirms it. */
  pending: Partial<Record<ExtraPin, boolean>>;
};
export const useQuickExtras = create<State>(() => ({ extras: null, network: null, power: null, pending: {} }));

let reading = false;
async function readAll() {
  if (!isTauri || reading) return;
  reading = true;
  try {
    const [extras, power] = await Promise.all([
      core<Extras>("quick_extras").catch(() => null),
      invoke<PowerStatus>("power_settings_status").catch(() => null),
    ]);
    useQuickExtras.setState({ extras, power });
  } finally { reading = false; }
}
async function readNetwork() {
  if (!isTauri) return;
  const network = await core<Network>("quick_network").catch(() => null);
  useQuickExtras.setState({ network });
}

/** Read while a tile shows: now, then every 10 s (the network every 15 s). */
let watchers = 0;
let timers: number[] = [];
export function useWatchExtras(on = true) {
  useEffect(() => {
    if (!on) return;
    watchers += 1;
    if (watchers === 1) {
      void readAll(); void readNetwork();
      // Core 3.4.0 (code check N0340): no hidden-page check. These tiles are drawn in the Control Center, a popup over a game
      // while Core's own page is hidden; the watcher count already stops the reads when no tile is on screen.
      timers = [window.setInterval(() => void readAll(), 10000), window.setInterval(() => void readNetwork(), 15000)];
    }
    return () => {
      watchers -= 1;
      if (watchers === 0) { timers.forEach((timer) => window.clearInterval(timer)); timers = []; }
    };
  }, [on]);
}

async function setExtra(pin: ExtraPin, name: "game_mode" | "auto_hdr" | "variable_refresh", on: boolean) {
  useQuickExtras.setState((state) => ({ pending: { ...state.pending, [pin]: on } }));
  try {
    const extras = await core<Extras>("quick_extra_set", { name, on });
    useQuickExtras.setState({ extras });
  } catch (error) { notify(errorText(error), "warn"); }
  finally { useQuickExtras.setState((state) => { const pending = { ...state.pending }; delete pending[pin]; return { pending }; }); }
}

async function nextPlan() {
  const power = useQuickExtras.getState().power;
  if (!power?.plans.length) return;
  const at = power.plans.findIndex((plan) => plan.id === power.activePlan);
  const next = power.plans[(at + 1) % power.plans.length];
  try {
    const status = await invoke<PowerStatus>("power_settings_set_plan", { expectedPlan: power.activePlan, plan: next.id });
    useQuickExtras.setState({ power: status });
  } catch (error) { notify(errorText(error), "warn"); void readAll(); }
}

type Control = { id: string; label: string; icon: string; kind: "action"; detail?: string; run: () => void };

const onOff = (value: boolean | null | undefined) => value == null ? "–" : t(value ? "On" : "Off");
const planName = (power: PowerStatus | null) => power?.plans.find((plan) => plan.id === power.activePlan)?.name ?? null;

/** Every pad's battery, as the card's notices read them ("80% · 45%"). */
export function padBatteries(): string {
  return controllerBatteriesSnapshot().map((item) => item.battery.kind === "percent" ? `${Math.floor(item.battery.percent)}%`
    : item.battery.kind === "charging" ? t("Charging") : item.battery.kind === "wired" ? t("Wired") : null).filter(Boolean).join(" · ");
}

/** The Display and System groups' new tiles (Sound's output tile comes with Sound, `outputControl`). */
export function coreQuickControls(group: "display" | "system", quick?: Quick | null): Control[] {
  if (!isTauri) return [];
  const { extras, network, power, pending } = useQuickExtras.getState();
  const value = (pin: ExtraPin, current: boolean | null | undefined) => pending[pin] ?? current;
  if (group === "display") return [
    { id: CORE_EXTRA_PINS.vrr, label: t("Variable refresh"), icon: "refreshRate", kind: "action", detail: onOff(value(CORE_EXTRA_PINS.vrr, extras?.variableRefresh)),
      run: () => void setExtra(CORE_EXTRA_PINS.vrr, "variable_refresh", !value(CORE_EXTRA_PINS.vrr, extras?.variableRefresh)) },
    { id: CORE_EXTRA_PINS.autoHdr, label: t("Auto HDR"), icon: "hdr", kind: "action", detail: onOff(value(CORE_EXTRA_PINS.autoHdr, extras?.autoHdr)),
      run: () => void setExtra(CORE_EXTRA_PINS.autoHdr, "auto_hdr", !value(CORE_EXTRA_PINS.autoHdr, extras?.autoHdr)) },
  ];
  return [
    { id: CORE_EXTRA_PINS.power, label: t("Power plan"), icon: "emulator", kind: "action", detail: planName(power) ?? "–", run: () => void nextPlan() },
    { id: CORE_EXTRA_PINS.gameMode, label: t("Game Mode"), icon: "gamingMode", kind: "action", detail: onOff(value(CORE_EXTRA_PINS.gameMode, extras?.gameMode)),
      run: () => void setExtra(CORE_EXTRA_PINS.gameMode, "game_mode", !value(CORE_EXTRA_PINS.gameMode, extras?.gameMode)) },
    { id: CORE_EXTRA_PINS.network, label: t("Network"), icon: "networkLink", kind: "action", detail: networkText(network, quick), run: () => void readNetwork() },
    { id: CORE_EXTRA_PINS.pads, label: t("Controllers"), icon: "gamepad", kind: "action", detail: padBatteries() || t("None on"), run: () => openBluetoothPanel() },
  ];
}

/** Sound's output as its own tile: A moves to the next output. */
export function outputControl({ audio, selectAudio }: QuickDevice): Control[] {
  const outputs = audio?.outputs ?? [];
  if (outputs.length < 2) return [];
  const at = outputs.findIndex((entry) => entry.id === audio?.currentOutput);
  return [{ id: CORE_EXTRA_PINS.output, label: t("Output"), icon: "audioOutput", kind: "action", detail: shortDeviceName(outputs[at]?.name) || "–",
    run: () => selectAudio("output", outputs[(at + 1) % outputs.length].id) }];
}

function networkText(network: Network | null, quick?: Quick | null): string {
  if (!network) return "–";
  if (!network.online) return t("Offline");
  const wifi = quick?.wifi;
  const kind = wifi?.connected ? (wifi.name ? wifi.name : t("Wi-Fi")) : t("Ethernet");
  return network.latency != null ? `${kind} · ${network.latency} ms` : kind;
}

// ---- The tile on the card: name and value on top, a quiet line under them (drawn like Sound's) ----

const LINES: Partial<Record<ExtraPin, (state: State) => string | null>> = {
  [CORE_EXTRA_PINS.power]: () => t("Windows' power plan"),
  [CORE_EXTRA_PINS.gameMode]: (state) => (state.pending[CORE_EXTRA_PINS.gameMode] ?? state.extras?.gameMode) ? t("Windows focuses on the game") : t("Windows runs as usual"),
  [CORE_EXTRA_PINS.autoHdr]: () => t("For games made without HDR"),
  [CORE_EXTRA_PINS.vrr]: () => t("Smoother windowed games"),
  [CORE_EXTRA_PINS.network]: () => t("A reads it again"),
};

export function CoreExtraTile({ id, device, focused, dashboard, onFocus, activate }: {
  id: ExtraPin; device: QuickDevice; focused?: boolean; dashboard?: boolean; onFocus?: () => void; activate: () => void;
}) {
  useWatchExtras(true);
  const state = useQuickExtras();
  useEffect(() => { if (dashboard) placeProposedOnce(); }, [dashboard]);
  useControllerBatteries(); // the Controllers tile follows the batteries
  const bluetooth = useBluetoothDevices(id === CORE_EXTRA_PINS.pads);
  const control = [...coreQuickControls("display", device.quick), ...coreQuickControls("system", device.quick), ...outputControl(device)].find((entry) => entry.id === id);
  if (!control) return null;
  const pads = id === CORE_EXTRA_PINS.pads ? controllerBatteriesSnapshot() : [];
  const line = id === CORE_EXTRA_PINS.pads
    ? (pads.length ? pads.map((pad) => pad.name ? shortPad(pad.name) : t("Controller")).join(" · ") : bluetooth.length ? t("{n} paired", { n: bluetooth.length }) : t("Switch one on"))
    : id === CORE_EXTRA_PINS.output ? t("A moves to the next") : LINES[id]?.(state) ?? null;
  return <div className="cc-quick-tile core-audio-tile core-extra-tile">
    <button type="button" className={`cc-quick-control${focused ? " is-focused" : ""}`}
      data-cc-widget-control={dashboard ? `quick:${id}` : undefined} data-quick-option={id}
      aria-label={`${control.label} ${control.detail ?? ""}${line ? `. ${line}` : ""}`} onFocus={onFocus} onClick={activate}>
      <AsterIcon name={control.icon} />
      <strong>{control.label}</strong>
      <output>{id === CORE_EXTRA_PINS.pads ? <PadLevels /> : control.detail}</output>
      {line && <span className="core-audio-tile-name"><span>{line}</span></span>}
    </button>
  </div>;
}

const shortPad = (name: string) => name.replace(/\s*\((?:STANDARD GAMEPAD|Vendor)[^)]*\)\s*$/i, "").replace(/\bWireless Controller\b/i, "").trim() || name;

/** The batteries on the Controllers tile, each with its little gauge. */
function PadLevels() {
  const pads = controllerBatteriesSnapshot().filter((item) => item.battery.kind === "percent");
  if (!pads.length) return <>{padBatteries() || "–"}</>;
  return <span className="core-pad-levels">{pads.slice(0, 3).map((item) => {
    const percent = item.battery.kind === "percent" ? Math.floor(item.battery.percent) : 0;
    return <span key={item.id}><i aria-hidden="true"><b style={{ width: `${Math.max(6, percent)}%` }} /></i>{percent}%</span>;
  })}</span>;
}

// ---- His card, once: what he'd reach for in a game (the board's six) ----

declare module "../../types" {
  interface AsterSettings {
    /** Core 2.3.0: the card's six pins were set to the board's once (after that the pins are his own). */
    coreQuickPins23?: boolean;
  }
}
export const PROPOSED_PINS = ["core-sound", "core-bluetooth", CORE_EXTRA_PINS.power, CORE_EXTRA_PINS.gameMode, "refresh", CORE_EXTRA_PINS.pads];

/** The pins as the card shows them: the board's six, until the first time they are written down; then his own. */
export function withProposedPins(ids: string[]): string[] {
  if (useStore.getState().settings?.aster?.coreQuickPins23) return ids;
  return [...PROPOSED_PINS, ...ids.filter((id) => !PROPOSED_PINS.includes(id))];
}

let lastPins: string[] | null = null;
/** audioMenu.tsx's coreAudioPins tells this file the pins it showed, so writing them down keeps them as shown. */
export const rememberQuickPins = (ids: string[]) => { lastPins = ids; };

/** Writes the board's six down once, the first time the card shows them, so his later changes stick. */
export function placeProposedOnce() {
  const settings = useStore.getState().settings;
  if (!settings || settings.aster?.coreQuickPins23 || !lastPins) return;
  void patchAster({ quickPins: lastPins, coreQuickPins23: true }).catch(quiet("settings", "the quick settings' pins weren't saved"));
}
