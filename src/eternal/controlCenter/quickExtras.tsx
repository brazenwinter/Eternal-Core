// Quick settings' new tiles (Core 2.3.0, his 2.2.0 tour: "lacking options"; board T22QuickSettings): power plan, sound
// output, Game Mode, Auto HDR, variable refresh, network and the controllers' batteries. Each tile shows what's set and
// A moves it to the next value (his rule for every widget button), except Network (A reads it again) and Controllers
// (A opens the Bluetooth panel, where every pad's battery is). They come into Aster's Quick settings through the doors
// Sound, Microphone and Bluetooth already use (audioMenu.tsx: the tiles' ids, `coreQuickControls` for the Display and
// System groups), so pins, Show all and reordering treat them like any other tile.
// Core 4.0.0 (board M40Night): Sleep is the one tile with its own X. A sleeps now; X sets "sleep when downloads finish", or
// cancels it (`x` on the control; the card and Start's Quick settings ask `coreTileX` before X's usual job).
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
import "./quick40.css"; // Core 4.0.0 (room slice): Night mode and Sleep after downloads
import { sleepNowFromTile, toggleNightMode, toggleSleepAfterDownloads, useSleepAfter } from "../screens/room/actions";
import { eternalSettings } from "../settings";
import { pendingDownloads } from "../screens/room/roomRules.ts";
import { downloadsNow } from "../screens/room/actions";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

export const CORE_EXTRA_PINS = {
  power: "core-power", output: "core-output", gameMode: "core-gamemode", autoHdr: "core-autohdr", vrr: "core-vrr",
  network: "core-network", pads: "core-pads",
  night: "core-night", sleepAfter: "core-sleep-after", // Core 4.0.0 (room slice, board M40Night)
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

type Control = { id: string; label: string; icon: string; kind: "action"; detail?: string; run: () => void;
  /** Core 4.0.0: X does this instead of moving or pinning the tile (only Sleep has one). */
  x?: () => void };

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
    // Core 4.0.0 (room slice, board M40Night): two small ones for late evenings.
    { id: CORE_EXTRA_PINS.night, label: t("Night mode"), icon: "audioWave", kind: "action", detail: onOff(eternalSettings().nightMode), run: () => void toggleNightMode() },
    // A sleeps now (Sleep's meaning in the Control Center); X on Sleep: sleep when downloads finish, or cancel it.
    { id: CORE_EXTRA_PINS.sleepAfter, label: t("Sleep"), icon: "gamingMode", kind: "action",
      detail: useSleepAfter.getState().armedAt ? t("After downloads") : t("Off"), run: () => void sleepNowFromTile(), x: () => toggleSleepAfterDownloads() },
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
  [CORE_EXTRA_PINS.night]: () => eternalSettings().nightMode ? t("Off by itself in the morning") : t("Loud parts sink, voices rise"),
  [CORE_EXTRA_PINS.sleepAfter]: () => sleepTileLine(!!useSleepAfter.getState().armedAt, pendingDownloads(downloadsNow.rows).length),
};

/** The Sleep tile's quiet line: what A and X do now (board M40Night: "Sleep when downloads finish: X on Sleep"). */
export function sleepTileLine(armed: boolean, pending: number): string {
  if (armed) return t("Any button cancels");
  return pending ? t("A now, X when downloads finish") : t("A sleeps now");
}

/** Core 4.0.0: X on a tile that has its own X (Sleep). Runs it and says so; false: X does its usual job (move or pin). */
export function coreTileX(id: string, quick?: Quick | null): boolean {
  if (id !== CORE_EXTRA_PINS.sleepAfter) return false;
  const x = coreQuickControls("system", quick).find((control) => control.id === id)?.x;
  if (!x) return false;
  x();
  return true;
}

export function CoreExtraTile({ id, device, focused, dashboard, onFocus, activate }: {
  id: ExtraPin; device: QuickDevice; focused?: boolean; dashboard?: boolean; onFocus?: () => void; activate: () => void;
}) {
  useWatchExtras(true);
  const state = useQuickExtras();
  useEffect(() => { if (dashboard) placeProposedOnce(); }, [dashboard]);
  useControllerBatteries(); // the Controllers tile follows the batteries
  useSleepAfter(); // Core 4.0.0: the Sleep tile follows the watch
  useStore((s) => s.settings?.aster?.eternal?.nightMode); // Core 4.0.0: the Night mode tile follows the setting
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

/** Core 4.0.0 (room slice, board M40Night "What it does", motion 84 "Night mode"): loud parts sink and quiet ones rise, one
 *  after the other. Shown under Quick settings while the Night mode tile has the focus. */
const NIGHT_BARS = [0.9, 0.25, 0.7, 0.2, 1, 0.3, 0.8, 0.22, 0.95, 0.28, 0.75, 0.24];
export function NightPicture({ on }: { on: boolean }) {
  return <div className={`core-night-picture${on ? " is-on" : ""}`} aria-label={t("What it does")}>
    <span className="core-night-label"><b>{t("Without it")}</b><b>{t("Night mode")}</b></span>
    <div className="core-night-bars">{NIGHT_BARS.map((loud, n) => {
      const calm = 0.45 + (loud - 0.6) * 0.35;
      return <i key={n} style={{ ["--loud" as string]: loud, ["--calm" as string]: calm, ["--n" as string]: n }} />;
    })}</div>
  </div>;
}
