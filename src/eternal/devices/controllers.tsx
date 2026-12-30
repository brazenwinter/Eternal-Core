// Settings › Controllers (Core 1.2.0, approved preview 19 Dec 2026): a category right after Gaming Mode,
// built from Aster's own controller code. The controllers connected now (each opens a page with a live
// button test), pairing, the button prompts, A/B on Nintendo pads, vibration, the DualSense light bar,
// starting Steam for the Steam Controller, the button test, and the Wii Remote on a DolphinBar. Beside
// the rows, the list of Vonn's controllers and how Core treats each.
//
// Core 1.3.0: related choices share one drop-down (the light bar's colour and brightness; the button prompts
// and A/B on Nintendo pads), Aster's controller rows moved here from System (the controller as a mouse in
// launchers; unpairing is on each controller's page), the Radeon driver moved to System, and each controller's
// page can remap its buttons for moving around Core (remap.ts).
//
// Only what Core can really apply is here. Left out of the preview, because neither Windows nor
// Aster's input lets Core set them: the microphone light, idle switch-off and player lights.
// Core 2.0.0: the player order, vibration strength and the DualSense's trigger resistance in games come with
// Core Control (src/eternal/control): its rows here, the rest on its page.
import { AnimatePresence } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { create } from "zustand";
import { api, isTauri, type ConnectedController } from "../../api";
import { patchAster, saveSetupPad } from "../../aster";
import { controllerBatteriesSnapshot, useControllerBatteries, type ControllerBatteryItem } from "../../controllerBatteryState";
import { errorText, t } from "../../i18n";
import { Layer, useInput, usePadFamily } from "../../input";
import { browserPadProfile, padButtonLabel, type PadFamily } from "../../padProfiles";
import { toast, useStore } from "../../store";
import { BluetoothMark, ControllerMark, UnpairConfirmation, connectionLabel } from "../../components/DevicesPanel";
import { useHints } from "../../components/Hints";
import { PopupCard, SettingsPopup } from "../../components/SettingsPopup";
import { eternalSettings, setEternal, useEternal, type EternalSettings } from "../settings";
import { setSteamIgnoresWiimote, setSteamRemoteControl, refreshSteamTools, useSteamTools } from "./steam";
import { useWiimote, type WiimoteRemote } from "./wiimote";
import { identify } from "../pads/identify.ts"; // Core 2.4.0: the one list of which controller is which
import { PadIcon } from "../pads/PadIcon"; // Core 3.1.0: his small controller icons
import { useCoreMarks } from "../shell/marks";
import { useEmulationSettings } from "../emulation/emulators";
import { useReadiness } from "../emulation/readiness";
import { useSources } from "../emulation/sources";
import { Switch } from "./Overlay";
import { amdRows, refreshAmdDriver, useAmdDriver } from "./amd";
import { REMAPPABLE, REMAP_ACTIONS, buttonMap, changedButtons, remapKey, resetButtons, setButton } from "./remap";
import "./devices.css";
import { useMotionSettings } from "../motion/settingsRows";
import { useForgeLegacySettings } from "../forge/legacyImport"; // Core 3.0.0 (R3)
import { controlShowAll, driversReady, useControl, watchControl } from "../control/api"; // Core 2.0.0: Core Control
import { padFor } from "../control/controls";
import { openControlPage } from "../control/open";
import { loadPictures, pickPictures, usePictureStore } from "../control/photos/photos"; // Core 3.0.0
import { ShortcutsPage } from "../controls/ShortcutsPage"; // Core 2.3.0
import { shortcutTable } from "../controls/shortcuts";
import { CONFIRM_MS } from "../controls/map";
import { openDownloadsCheck } from "../downloads/check"; // Core 2.4.0
import { quiet, reportProblem } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed
import { refreshSteamDesktop, useSteamDesktop } from "../controls/steamDesktop"; // Core 3.1.0 (A6); 3.2.0: restarts via steamQuiet
import { steamDesktopRow } from "../controls/steamDesktopWords.ts";
import { DriverFlow, refreshCoreDrivers, useCoreDrivers } from "./drivers"; // Core 3.3.0
import { useXboxAgain } from "../accounts/xboxAgain"; // Core 3.3.0
import { useDirectStores } from "./directStores"; // Core 3.3.0
import { refreshSteamQuiet, restartSteamQuietly, setSteamOverlay, useSteamQuiet } from "./steamQuiet"; // Core 3.2.0 (P3, P4)
import { overlayRowDetail, steamQuietRow } from "./steamQuietWords.ts";
import { useSaves } from "../saves/api"; // Core 3.1.0: Settings › Emulation's save, pairing and version rows


// ——— What Core knows about a controller ———

type Kind = "dualsense" | "xbox" | "steam" | "steam2026" | "nintendo" | "8bitdo-nintendo" | "8bitdo-arcade" | "8bitdo" | "wiimote" | "guitar" | "other";

/** Core 2.4.0: from the one shared list (../pads/kinds.json, which Rust and Core Control read too), mapped to how this
 *  screen groups pads. */
function kindOf(c: Pick<ConnectedController, "vendorId" | "productId" | "name">): Kind {
  const who = identify(c.vendorId, c.productId, c.name);
  switch (who.kind) {
    case "dualsense": case "xbox": case "steam": case "steam2026": case "wiimote": case "guitar": return who.kind;
    case "n64": case "gamecube": return "8bitdo-nintendo";
    case "arcade": return "8bitdo-arcade";
    case "pro3": return "8bitdo";
    case "generic": return who.family === "nintendo" ? "nintendo" : c.vendorId === 0x2dc8 ? "8bitdo" : "other";
    default: return "other";
  }
}

const FRIENDLY: Partial<Record<Kind, string>> = {
  dualsense: "DualSense", steam: "Steam Controller", steam2026: "Steam Controller", wiimote: "Wii Remote", guitar: "CRKD Gibson guitar",
};

const TREATMENT: Record<Kind, string> = {
  dualsense: "PlayStation buttons, light bar and vibration.",
  xbox: "Xbox buttons and vibration.",
  steam: "Core reads it directly, with Steam open or closed. Its … button opens Activities.",
  steam2026: "Core reads it directly, with Steam open or closed. Its … button opens Activities.",
  nintendo: "Nintendo layout. A and B can swap below.",
  "8bitdo-nintendo": "Nintendo layout, best in Emulation.",
  "8bitdo-arcade": "Works like an Xbox pad; best for fighting games.",
  "8bitdo": "Works like an Xbox pad.",
  wiimote: "Through the DolphinBar in mode 4, one row per remote that's on: Core uses them to move around and hands them to Dolphin while Dolphin runs.",
  guitar: "Strum and frets move around Core. Guitar Hero II, Clone Hero and YARG play it as a guitar. Slider on PC, dial on 1.",
  other: "Works like an Xbox pad.",
};

/** Vonn's controllers (19 Dec 2026), for the list beside the rows. */
const YOURS: [string, string][] = [
  ["DualSense · Spider-Man 2", "PlayStation buttons, light bar, vibration"],
  ["Xbox Series · Starfield", "Xbox buttons, vibration"],
  ["Steam Controller", "Read by Core directly, Steam open or closed"],
  ["8BitDo Pro 3", "Xbox-style pad"],
  ["8BitDo Leverless Arcade", "Xbox-style, for fighting games"],
  ["8BitDo N64", "Nintendo layout, best in Emulation"],
  ["8BitDo GameCube · Spice Orange", "Nintendo layout, best in Emulation"],
  ["LEGO Wii Remote", "DolphinBar mode 4: moves around Core, Dolphin's while Dolphin runs"],
  ["Red Wii Remote + Nunchuk", "DolphinBar mode 4, beside the LEGO remote"],
  ["CRKD Gibson guitar · Black Tribal", "A guitar in Guitar Hero II, Clone Hero and YARG"],
];

const nameOf = (c: ConnectedController) => FRIENDLY[kindOf(c)] ?? (c.name || t("Controller"));

function batteryOf(c: ConnectedController, batteries: readonly ControllerBatteryItem[], count: number) {
  const name = (c.name ?? "").toLowerCase();
  const item = batteries.find((b) => b.name && (b.name.toLowerCase().includes(name) || name.includes(b.name.toLowerCase())))
    ?? (batteries.length === 1 && count === 1 ? batteries[0] : undefined);
  const battery = item?.battery;
  if (battery?.kind === "percent") return t("battery {n}%", { n: Math.floor(battery.percent) });
  if (battery?.kind === "level") return t(`battery ${battery.level}`);
  if (battery?.kind === "charging") return t("charging");
  return undefined;
}

// ——— State the rows read (Settings re-renders through useCoreDevices) ———

export const useControllers = create<{ list: ConnectedController[] | null; open: string | null }>(() => ({ list: null, open: null }));

/** Called once in Settings.tsx: polls what the Controllers, Gaming Mode and Video rows show while
 *  their category is open, and re-renders Settings when it changes. Returns the side list for the
 *  Controllers category's explanation panel. */
export function useCoreDevices(active: boolean, category: string): { context?: ReactNode } {
  const controllers = active && category === "controllers";
  useEffect(() => {
    if (!controllers || !isTauri) return;
    let live = true;
    let timer = 0;
    const read = () => api.connectedControllers()
      .then((list) => { if (live) useControllers.setState({ list }); })
      .catch(() => { if (live && !useControllers.getState().list) useControllers.setState({ list: [] }); })
      .finally(() => { if (live) timer = window.setTimeout(read, 5000); });
    void read();
    void refreshSteamTools();
    void refreshSteamDesktop(); // Core 3.1.0 (A6)
    void refreshCoreDrivers(); // Core 3.3.0
    return () => { live = false; window.clearTimeout(timer); };
  }, [controllers]);
  useEffect(() => { if (active && (category === "gaming" || category === "library")) { /* 3.3.0: in Core these rows are in Library */ void refreshSteamTools(); void refreshSteamQuiet(); } }, [active, category]);
  useEffect(() => controllers ? watchControl() : undefined, [controllers]); // Core 2.0.0: Core Control's players and drivers
  useEffect(() => { if (active && category === "system") void refreshAmdDriver(); }, [active, category]); // 1.3.0: in System
  // Subscriptions only: a change re-renders Settings, whose rows read these stores.
  useControllers((s) => s.list);
  useControllerBatteries();
  useWiimote((s) => s.status);
  useWiimote((s) => s.remotes);
  useSteamTools((s) => s.state);
  useSteamDesktop((s) => s.status); // Core 3.1.0 (A6)
  useSteamQuiet((s) => s.status); // Core 3.2.0 (P3, P4)
  useAmdDriver((s) => s.driver);
  useAmdDriver((s) => s.newest); useAmdDriver((s) => s.checking); // Core 3.5.0 (item 31): the newest driver row follows
  useAmdDriver((s) => s.watch); // Core 4.0.0 (tour 22): the row follows AMD Software
  useCoreDrivers((s) => s.own); useCoreDrivers((s) => s.removing); // Core 3.3.0: Controller drivers
  useStore((s) => s.settings?.aster?.eternal);
  useXboxAgain((s) => s.busy); // Core 3.3.0: Settings › Accounts
  useDirectStores(); // Core 3.3.0: Settings › Library's two direct download switches
  useMotionSettings(active, category); // 1.4.0: the LG TV's rows (motion/settingsRows.ts)
  useForgeLegacySettings(active, category); // 3.0.0: "Bring over Forge Legacy's mods again" (forge/legacyImport.ts)
  useEmulationSettings((s) => s.found); // Core 1.4.0: Settings › Emulation's found emulators and shortcuts
  useEmulationSettings((s) => s.statuses);
  useSources((s) => s.list);
  useReadiness((s) => s.list); // Core 3.1.0 (emulation item 4): Settings › Emulation › Consoles
  useReadiness((s) => s.busy);
  useControl((s) => s.state);
  usePictureStore((s) => s.pictures); // Core 3.0.0: Controller pictures row
  usePictureStore((s) => s.problem);
  useSaves((s) => s.status); useSaves((s) => s.pair); useSaves((s) => s.versions); useSaves((s) => s.ps2); useSaves((s) => s.busy); // Core 3.1.0 (saves/rows.tsx)
  return { context: controllers ? <YourControllers /> : undefined };
}

function YourControllers() {
  return <div className="core-your-controllers">
    <h3>{t("Your controllers")}</h3>
    <ul>{YOURS.map(([name, how]) => <li key={name}><strong>{name}</strong><small>{t(how)}</small></li>)}</ul>
  </div>;
}

// ——— Rows ———

type Choices = { selected: string; options: { id: string; label: string; disabled?: boolean }[]; choose: (value: string) => void;
  selectedOptions?: string[]; display?: string; keepOpen?: boolean };
export type DeviceRow =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; leading?: ReactNode; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; description?: string; value?: string; leading?: ReactNode; run: () => void; choices?: Choices }
  | { kind: "group"; label: string };

const PROMPTS = [["auto", "Match each controller"], ["xbox", "Xbox"], ["playstation", "PlayStation"], ["nintendo", "Nintendo"]] as const;
const LIGHTS = [["accent", "Core crimson"], ["cyan", "Jarvis cyan"], ["purple", "Purple"], ["white", "White"], ["off", "Off"]] as const;
const BRIGHTNESS = [["low", "Low"], ["medium", "Medium"], ["high", "High"]] as const;
const WIIMOTE_STATUS = {
  off: "Off", searching: "Looking for it on the DolphinBar (mode 4)", connected: "Connected through the DolphinBar", dolphin: "With Dolphin while it runs",
} as const;

/** A heading inside a drop-down: shown, never chosen. */
const heading = (id: string, label: string) => ({ id: "heading:" + id, label: "— " + label + " —", disabled: true });

/** Core 1.3.0: the light bar's colour and its brightness in one drop-down (one tick each). */
function lightRows(prefs: Required<EternalSettings>): DeviceRow[] {
  const colour = LIGHTS.find(([id]) => id === prefs.lightBar)?.[1] ?? "Off";
  const level = BRIGHTNESS.find(([id]) => id === prefs.lightBrightness)?.[1] ?? "High";
  return [{ kind: "button", id: "core-light-bar", label: t("DualSense light bar"), run: () => {},
    description: t("The colour and how bright it is. Core crimson follows the accent colour you choose in General."),
    choices: {
      selected: prefs.lightBar,
      options: [...LIGHTS.map(([id, label]) => ({ id, label: t(label) })), heading("brightness", t("Brightness")),
        ...BRIGHTNESS.map(([id, label]) => ({ id: "brightness:" + id, label: t(label), disabled: prefs.lightBar === "off" }))],
      selectedOptions: [prefs.lightBar, ...(prefs.lightBar === "off" ? [] : ["brightness:" + prefs.lightBrightness])],
      display: prefs.lightBar === "off" ? t("Off") : `${t(colour)} · ${t(level)}`,
      keepOpen: true,
      choose: (value) => {
        const bright = BRIGHTNESS.find(([id]) => "brightness:" + id === value);
        if (bright) return void setEternal({ lightBrightness: bright[0] });
        const light = LIGHTS.find(([id]) => id === value);
        if (light) void setEternal({ lightBar: light[0] });
      },
    } }];
}

/** Core 1.3.0: which prompts Core shows, and A/B on Nintendo-style pads, in one drop-down. */
function buttonsRow(prefs: Required<EternalSettings>): DeviceRow {
  const prompts = PROMPTS.find(([id]) => id === prefs.buttonPrompts)?.[1] ?? "Match each controller";
  return { kind: "button", id: "core-button-prompts", label: t("Button prompts"), run: () => {},
    description: t("Shows PlayStation, Xbox or Nintendo buttons for the controller in your hand, or always one kind. On Nintendo-style pads (the 8BitDo N64 and GameCube in Switch mode), A can confirm as on a Nintendo console."),
    choices: {
      selected: prefs.buttonPrompts,
      options: [...PROMPTS.map(([id, label]) => ({ id, label: t(label) })), heading("nintendo", t("Nintendo-style pads")),
        { id: "swap", label: t("Swap A and B") }],
      selectedOptions: [prefs.buttonPrompts, ...(prefs.nintendoSwap ? ["swap"] : [])],
      display: prefs.nintendoSwap ? `${t(prompts)} · ${t("A and B swapped")}` : t(prompts),
      keepOpen: true,
      choose: (value) => {
        if (value === "swap") return void setEternal({ nintendoSwap: !prefs.nintendoSwap });
        const found = PROMPTS.find(([id]) => id === value);
        if (found) void setEternal({ buttonPrompts: found[0] });
      },
    } };
}

/** Aster's own row, moved from System in 1.3.0: launchers (Steam's, Epic's…) are worked with the pad as a mouse. */
function mouseRow(): DeviceRow {
  const on = useStore.getState().settings?.aster?.setupPad !== false;
  return { kind: "toggle", id: "setup-pad", label: t("Use the controller as a mouse in launchers"), value: on,
    set: (enabled) => void saveSetupPad(enabled).catch((error) => toast(errorText(error), "warn")) };
}

function vibrationRow(): DeviceRow {
  const on = useStore.getState().settings?.aster?.padHaptics !== false;
  return { kind: "toggle", id: "core-vibration", label: t("Vibration when moving around"),
    detail: t("A light tap on a DualSense as you move through Core"), value: on, set: (padHaptics) => void patchAster({ padHaptics }) };
}

/** Core 2.4.0: a Wii Remote on the DolphinBar, by slot, with its battery and Nunchuk. */
function remoteDetail(remote: WiimoteRemote): string {
  return [t("DolphinBar slot {n}", { n: remote.slot }), remote.nunchuk ? t("with Nunchuk") : "",
    remote.battery != null ? t("battery {n}%", { n: remote.battery }) : ""].filter(Boolean).join(" · ");
}

function wiimoteRows(prefs: Required<EternalSettings>): DeviceRow[] {
  const { status, remotes } = useWiimote.getState();
  const blacklisted = useSteamTools.getState().state?.blacklisted.length ?? 0;
  return [
    // Core 1.4.0: off means off. Core's reader is the remote's only owner in Core (SDL leaves it alone), so with
    // this switch off nothing in Core reads the remote.
    { kind: "toggle", id: "core-wiimote", label: t("Use the Wii Remote in Core"),
      detail: !prefs.wiimote ? t("Off: Core doesn't read the remote at all")
        : status === "connected" && remotes.length > 1 ? t("{n} remotes on the DolphinBar", { n: remotes.length }) : t(WIIMOTE_STATUS[status]),
      value: prefs.wiimote, set: (wiimote) => void setEternal({ wiimote }) },
    ...(prefs.wiimote ? [{ kind: "toggle" as const, id: "core-wiimote-pointer", label: t("Point with the Wii Remote"),
      detail: t("Aim at the screen to move a pointer and press A where it points. Needs a sensor bar or the DolphinBar's lights."),
      value: prefs.wiimotePointer, set: (wiimotePointer: boolean) => void setEternal({ wiimotePointer }) }] : []),
    { kind: "toggle", id: "core-steam-wiimote", label: t("Keep Steam away from the Wii Remote"),
      detail: prefs.steamIgnoresWiimote && blacklisted < 2 ? t("Waiting for Steam to close to make the change")
        : t("So Dolphin gets the remote while Steam runs. Steam restarts to take the change."),
      value: prefs.steamIgnoresWiimote, set: (on) => void setSteamIgnoresWiimote(on) },
  ];
}

/** Core 3.1.0 (his small controller icons, signed off 23 Dec): a row's mark is that pad's own small drawing; Aster mode
 *  keeps Aster's Home-button glyph (components/DevicesPanel.tsx). */
function PadMark({ controller, nunchuk }: { controller: ConnectedController; nunchuk?: boolean }) {
  const core = useCoreMarks();
  if (!core) return <ControllerMark controller={controller} />;
  return <span className="devices-mark"><PadIcon kind={identify(controller.vendorId, controller.productId, controller.name).kind} nunchuk={nunchuk} /></span>;
}

function controllerRows(setFlow: (flow: string) => void): DeviceRow[] {
  const prefs = eternalSettings();
  const list = useControllers.getState().list ?? [];
  const batteries = controllerBatteriesSnapshot();
  const wiimote = useWiimote.getState().status;
  const rows: DeviceRow[] = [];
  for (const controller of list) {
    const kind = kindOf(controller);
    const battery = batteryOf(controller, batteries, list.length);
    rows.push({ kind: "button", id: `core-pad-${controller.id}`, label: nameOf(controller),
      detail: [kind === "steam2026" && controller.connection === "wireless" ? t("On the puck") : connectionLabel(controller), battery].filter(Boolean).join(" · "),
      description: t(TREATMENT[kind]), leading: <PadMark controller={controller} />,
      run: () => { useControllers.setState({ open: controller.id }); setFlow("core:devices:controller"); } });
  }
  // Core 2.4.0: one row per remote that's on (the bar's empty slots never show); with Dolphin running, one row says so.
  const remotes = useWiimote.getState().remotes;
  const remoteCard: ConnectedController = { id: "wiimote", name: "Nintendo Wii Remote", vendorId: 0x057e, productId: 0x0306, kind: "gamepad", connection: "wireless", bluetoothId: null };
  const mark = <PadMark controller={remoteCard} />;
  for (const remote of remotes) rows.push({ kind: "button", id: `core-pad-wiimote-${remote.slot}`, label: t("Wii Remote"),
    detail: remoteDetail(remote), description: t(TREATMENT.wiimote), leading: <PadMark controller={remoteCard} nunchuk={remote.nunchuk} />,
    run: () => { useControllers.setState({ open: "wiimote" }); setFlow("core:devices:controller"); } });
  if (!remotes.length && wiimote === "dolphin") rows.push({ kind: "button", id: "core-pad-wiimote", label: t("Wii Remote"),
    detail: t(WIIMOTE_STATUS.dolphin), description: t(TREATMENT.wiimote), leading: mark,
    run: () => { useControllers.setState({ open: "wiimote" }); setFlow("core:devices:controller"); } });
  if (!list.length && !remotes.length && wiimote !== "dolphin") rows.push({ kind: "button", id: "core-pad-none", label: t("No controller connected"),
    detail: t("Switch a controller on, or plug it in: it appears here."), run: () => setFlow("bluetooth") });
  rows.push({ kind: "button", id: "core-pad-pair", label: t("Pair a controller"), detail: t("Opens Bluetooth pairing"),
    leading: <BluetoothMark />, run: () => setFlow("bluetooth") });
  rows.push(...coreControlRows());
  // Core 3.0.0: Home + a button (src/eternal/controls/ShortcutsPage.tsx).
  rows.push({ kind: "group", label: t("Shortcuts") },
    { kind: "button", id: "core-shortcuts", label: t("Shortcuts"), detail: t("{n} set · Home plus a button", { n: Object.keys(shortcutTable()).length }),
      description: t("Home is the shortcut key: hold it and press another button. Picture in picture, a screenshot, mute, the next track and more. Select is Jarvis."),
      run: () => setFlow("core:devices:shortcuts") });
  // Core 3.1.0 (review A6): the Steam Controller's X opened Steam's keyboard outside games (Steam's Desktop layout).
  const desktop = steamDesktopRow(useSteamDesktop.getState().status);
  if (desktop) rows.push({ kind: "button", id: "core-steam-desktop", label: t("Steam Controller outside games"),
    detail: t(desktop.detail), description: t(desktop.description), value: t(desktop.value),
    run: () => { void (desktop.restart ? restartSteamQuietly() : refreshSteamDesktop()); } });
  rows.push(
    { kind: "group", label: t("Buttons and feel") },
    buttonsRow(prefs),
    vibrationRow(),
    ...lightRows(prefs),
    mouseRow(),
    // Core 3.0.0: the old Button test row is gone; Check a controller (Core Control rows above) takes its place.
    { kind: "group", label: t("Wii Remote") },
    ...wiimoteRows(prefs),
  );
  return rows;
}

/** Core 2.0.0, Core Control: its page, players P1 to P4 in the order you choose, and the switch that shows your
 *  controllers to every program (Mark II spec › Players and profiles, Drivers and safety). */
function coreControlRows(): DeviceRow[] {
  const prefs = eternalSettings();
  const state = useControl.getState().state;
  const ready = driversReady(state);
  const drivers = !state ? t("Checking…") : ready ? t("Ready · {drivers}", { drivers: ["HidHide", state.driver === "vibeshine" ? "Vibeshine's virtual pad" : "ViGEmBus"].join(" and ") })
    : !state.hidhide && !state.driver ? t("Its drivers aren't installed yet: run Core setup again") : !state.hidhide ? t("HidHide isn't installed: run Core setup again") : t("The virtual pad driver isn't installed: run Core setup again");
  const rows: DeviceRow[] = [
    { kind: "group", label: t("Core Control") },
    { kind: "button", id: "core-control-open", label: t("Core Control"), detail: drivers,
      // Core 3.1.0 (X1): Steam's Xbox controller support was a row whose A did nothing; it's this plain line now.
      description: t("Remap buttons, tune sticks and triggers, set rumble and turbo, per game and per controller. Games get one Xbox pad per player while your real controllers stay hidden. Steam's Xbox controller support goes off only while a Core Control game runs, then back on by itself."),
      run: () => openControlPage() },
  ];
  // Core 2.4.0: the Steam Controller is a player like any other pad now that Core reads it itself.
  const pads = (state?.pads ?? []).filter((pad) => pad.kind !== "wiimote").sort((a, b) => (a.player || 99) - (b.player || 99));
  pads.slice(0, 6).forEach((pad) => {
    rows.push({ kind: "button", id: `core-control-player-${pad.key}`, label: pad.player ? t("P{n} · {name}", { n: pad.player, name: t(padFor(pad.kind).label) }) : t(padFor(pad.kind).label),
      detail: pad.player ? t("Player {n} in games", { n: pad.player }) : t("Waits for a free player"), run: () => {},
      description: t("Choose which player this controller is. The others move along."),
      choices: {
        selected: String(pad.player || ""),
        options: [1, 2, 3, 4].map((n) => ({ id: String(n), label: t("Player {n}", { n }) })),
        display: pad.player ? t("P{n}", { n: pad.player }) : t("None"),
        choose: (value) => {
          const order = pads.map((item) => item.key).filter((key) => key !== pad.key);
          order.splice(Math.max(0, Number(value) - 1), 0, pad.key);
          void setEternal({ controlPlayers: order });
        },
      } });
  });
  // Core 2.1.0 (board T20Control): profiles in the menus, the tester, and Steam's Xbox support handled for you.
  rows.push({ kind: "toggle", id: "core-control-menus", label: t("Profiles work in Core's menus"),
    detail: prefs.controlMenus ? t("Your button changes and deadzones move you around Core too") : t("Core's menus read your controllers as they are"),
    value: prefs.controlMenus, set: (on) => { void setEternal({ controlMenus: on }); } });
  // Core 3.0.0 (board M3Check): the tester became "Check a controller", a list that ticks itself off as you press.
  rows.push({ kind: "button", id: "core-control-tester", label: t("Check a controller"), value: t("Start"),
    detail: t("Every button, stick, trigger, rumble and battery, ticked off as you go"), run: () => openControlPage({ tester: true }) });
  rows.push(...pictureRows(prefs));
  rows.push({ kind: "toggle", id: "core-control-show-all", label: t("Show my controllers to every program"),
    detail: prefs.controlShowAll ? t("Nothing is hidden, so Core Control games see your controllers as they are") : t("Core hides them only while a Core Control game runs"),
    value: prefs.controlShowAll, set: (on) => { void setEternal({ controlShowAll: on }); void controlShowAll(on).catch(quiet("control", "Core Control's show-all choice didn't reach Rust")); } });
  return rows;
}

/** Core 3.0.0 (Mark III plan, "Pictures of the ones you own"): his controller pictures come from one packed file he picks
 *  here once (src-tauri/src/eternal/pad_pictures.rs). Nothing ships with Core: without it Core shows its drawings. */
function pictureRows(prefs: Required<EternalSettings>): DeviceRow[] {
  const pictures = usePictureStore.getState();
  if (!pictures.loaded) void loadPictures(); // reads once; the store change re-renders Settings
  const count = pictures.pictures.length;
  const rows: DeviceRow[] = [{ kind: "button", id: "core-control-pictures", label: t("Controller pictures"),
    value: count ? t("Change") : t("Choose file"),
    detail: pictures.problem ? t(pictures.problem) : count ? t("{n} pictures kept on this PC", { n: count }) : t("Core draws your controllers until you pick your pictures file"),
    description: t("Pick the packed pictures file once. Core keeps a copy and backs it up, so you won't need it again."),
    run: () => {
      const pick = () => pickPictures().then((n) => { if (n != null) toast(t("{n} controller pictures kept", { n }), "info"); });
      pick().catch((error) => reportProblem({ area: "pads", what: t("Your controller pictures weren't kept"), why: errorText(error),
        action: { label: t("Try again"), run: pick }, error }));
    } }];
  if (count) rows.push({ kind: "toggle", id: "core-control-pictures-on", label: t("Use my pictures"),
    detail: prefs.padPictures ? t("Core Control shows your own controllers") : t("Core Control shows its drawings"),
    value: prefs.padPictures !== false, set: (on) => { void setEternal({ padPictures: on }); } });
  return rows;
}

function steamRows(): DeviceRow[] {
  const state = useSteamTools.getState().state;
  if (!state?.installed) return [];
  return [
    { kind: "group", label: "Steam" },
    { kind: "toggle", id: "core-steam-remote", label: t("Let Core run Steam updates"),
      detail: t("While this is on, other programs on this PC can operate your signed-in Steam."),
      value: state.remoteControl, set: (on) => void setSteamRemoteControl(on) },
    // Core 2.4.0 (2.3.0 tour, plan item 1): every step from this PC to Steam, read only until a Try.
    { kind: "button", id: "core-steam-downloads-check", label: t("Check downloads"), value: t("Check"),
      detail: t("Every step from this PC to Steam, each with a tick or a cross"), run: () => openDownloadsCheck() },
    ...steamQuietRows(),
  ];
}

/** Core 3.2.0 (3.1.0 tour P3, P4, board Tour31Steam): Steam stays quiet (X, Home, overlay, pop-ups), and the overlay switch
 *  (his default: fully off). Changes reach Steam only while it's closed: before it starts, or in a quiet restart with nothing
 *  running, after his yes once (src-tauri/src/eternal/steam_quiet.rs). */
function steamQuietRows(): DeviceRow[] {
  const status = useSteamQuiet.getState().status;
  const quietRow = steamQuietRow(status);
  if (!quietRow) return [];
  const overlay = eternalSettings().steamOverlay === true;
  return [
    { kind: "button", id: "core-steam-quiet", label: t("Steam stays quiet"), detail: t(quietRow.detail), description: t(quietRow.description),
      value: t(quietRow.value), run: () => { void (quietRow.restart ? restartSteamQuietly() : refreshSteamQuiet()); } },
    { kind: "toggle", id: "core-steam-overlay", label: t("Steam's overlay"), detail: t(overlayRowDetail(overlay)),
      value: overlay, set: (on) => { void setSteamOverlay(on); } },
  ];
}

/** Core's rows for its device categories (settingsRows.ts appends them). */
export function coreDeviceRows(category: string, setFlow: (flow: string) => void): DeviceRow[] {
  if (category === "controllers") return controllerRows(setFlow);
  if (category === "gaming") return steamRows();
  if (category === "system") return amdRows(); // 1.3.0: moved from Video
  return [];
}

// ——— Pop-ups: a controller's page and the button test ———

export function CoreDeviceFlow({ flow, onClose }: { flow: string; onClose: () => void }) {
  return <>
    <AnimatePresence>{flow === "core:devices:controller" && <ControllerPage key="controller" onClose={onClose} />}</AnimatePresence>
    <AnimatePresence>{flow === "core:devices:test" && <ButtonTestPage key="test" onClose={onClose} />}</AnimatePresence>
    <AnimatePresence>{flow === "core:devices:shortcuts" && <ShortcutsPage key="shortcuts" onClose={onClose} />}</AnimatePresence>
    <DriverFlow flow={flow} onClose={onClose} />
  </>;
}

function ControllerPage({ onClose }: { onClose: () => void }) {
  const open = useControllers((s) => s.open);
  const list = useControllers((s) => s.list) ?? [];
  const batteries = useControllerBatteries();
  const prefs = { ...eternalSettings(), lightBar: useEternal("lightBar"), lightBrightness: useEternal("lightBrightness"),
    steamControllerStartsSteam: useEternal("steamControllerStartsSteam"), wiimote: useEternal("wiimote"),
    steamIgnoresWiimote: useEternal("steamIgnoresWiimote"), nintendoSwap: useEternal("nintendoSwap") };
  const haptics = useStore((s) => s.settings?.aster?.padHaptics !== false);
  const wiimoteStatus = useWiimote((s) => s.status);
  useEternal("buttonMaps"); // redraws the remap rows when a button changes
  const [unpairing, setUnpairing] = useState<ConnectedController | null>(null);
  const controller = open === "wiimote" ? null : list.find((c) => c.id === open);
  // Core 3.4.0 (code check N0358, N1372): a controller that switched off or was unpaired closes its page properly, so
  // Settings isn't left holding a flow with nothing on screen.
  const listLoaded = useControllers((s) => s.list) != null;
  const gone = listLoaded && open !== "wiimote" && !controller;
  useEffect(() => { if (gone) onClose(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  const kind: Kind = open === "wiimote" ? "wiimote" : controller ? kindOf(controller) : "other";
  const name = controller ? nameOf(controller) : t("Wii Remote");
  const intro = controller ? [connectionLabel(controller), batteryOf(controller, batteries, list.length)].filter(Boolean).join(" · ")
    : t(WIIMOTE_STATUS[wiimoteStatus]);
  type Row = Parameters<typeof SettingsPopup>[0]["rows"][number];
  const fromDevice = (row: DeviceRow): Row | null => row.kind === "group" ? null
    : row.kind === "toggle" ? { id: row.id, label: row.label, detail: row.detail, value: <Switch on={row.value} />, run: () => row.set(!row.value) }
    : { id: row.id, label: row.label, detail: row.detail, run: row.run,
      choice: row.choices && { value: row.choices.selected, options: row.choices.options, onSelect: row.choices.choose,
        selectedOptions: row.choices.selectedOptions, display: row.choices.display, keepOpen: row.choices.keepOpen } };
  // Core 1.3.0: what each button does while moving around Core, for this controller's model.
  const family = kind === "dualsense" ? "playstation" : kind === "nintendo" || kind === "8bitdo-nintendo" ? "nintendo" : "xbox";
  const key = controller ? remapKey(controller.vendorId, controller.productId, controller.name) : null;
  const map = buttonMap(key);
  const changed = changedButtons(key);
  const remapRows: Row[] = key ? [
    ...REMAPPABLE.map(([button, standard], index): Row => ({
      id: `core-remap-${button}`, label: t("{button} button", { button: padButtonLabel(family, standard as Parameters<typeof padButtonLabel>[1]) }),
      sectionTitle: index === 0 ? t("Buttons in Core") : undefined,
      choice: { value: map[button], options: REMAP_ACTIONS.map(([action, label]) => ({ id: action, label: t(label) })),
        onSelect: (action) => void setButton(key, button, action as Parameters<typeof setButton>[2]).then((done) => {
          // Core 3.4.0 (code check 55): a change that would leave no Select or Back button isn't made.
          if (done === false) toast(t("Another button needs to do Select (A) and Back (B) first."), "warn");
        }) },
    })),
    ...(changed ? [{ id: "core-remap-reset", label: t("Put every button back"), detail: t("{n} changed", { n: changed }),
      run: () => void resetButtons(key) } satisfies Row] : []),
  ] : [];
  const rows: Row[] = [
    { id: "core-pad-about", label: t("How Core treats it"), detail: t(TREATMENT[kind]), readOnly: true },
    ...(kind === "dualsense" ? [...lightRows(prefs), { ...vibrationRow(), value: haptics } as DeviceRow] : []),
    ...(kind === "nintendo" || kind === "8bitdo-nintendo" ? [{ kind: "toggle", id: "core-nintendo-swap", label: t("Swap A and B on Nintendo-style pads"),
      value: prefs.nintendoSwap, set: (nintendoSwap: boolean) => void setEternal({ nintendoSwap }) } satisfies DeviceRow] : []),
    ...(kind === "wiimote" ? wiimoteRows(prefs) : []),
  ].map((row) => "kind" in row ? fromDevice(row as DeviceRow) : row as Row).filter((row): row is Row => !!row);
  rows.push(...remapRows);
  // Unpairing, from System's old controller list (1.3.0): only for a controller paired over Bluetooth.
  if (controller?.bluetoothId) rows.push({ id: "core-pad-unpair", label: t("Unpair"), detail: t("Disconnects it from this PC"),
    run: () => setUnpairing(controller) });
  if (!controller && open !== "wiimote") return null;
  return <>
    <SettingsPopup label={name} heading={name} intro={intro} rows={rows} onClose={onClose} className="core-controller-page" active={!unpairing}>
      <ButtonTest compact family={kind === "dualsense" ? "playstation" : kind === "nintendo" || kind === "8bitdo-nintendo" ? "nintendo" : undefined} />
    </SettingsPopup>
    <AnimatePresence>{unpairing && <UnpairConfirmation key="unpair" controller={unpairing} close={() => setUnpairing(null)}
      done={() => { setUnpairing(null); onClose(); }} />}</AnimatePresence>
  </>;
}

function ButtonTestPage({ onClose }: { onClose: () => void }) {
  const [held, setHeld] = useState(0);
  useNativePads(); // Core 2.4.0: B and Start on a pad only Core's reader sees leave too
  // Every press belongs to the test; only Esc on a keyboard, or holding B and Start, leaves.
  useInput((_action, _repeat, _phase, _origin, key) => {
    if (key === "Escape") onClose();
    return "silent";
  }, Layer.modal + 1);
  useHints([[["b", "menu"], t("Hold to leave")]], Layer.modal + 1);
  useEffect(() => {
    let frame = 0;
    let since = 0;
    const tick = (now: number) => {
      const both = nativeLeaveHeld() || [...(navigator.getGamepads?.() ?? [])].some((pad) => pad?.connected && pad.buttons[1]?.pressed && pad.buttons[9]?.pressed);
      since = both ? since || now : 0;
      setHeld(since ? Math.min(1, (now - since) / CONFIRM_MS) : 0); // 2.3.0: the map's hold with a ring, 1 s
      if (since && now - since > CONFIRM_MS) { onClose(); return; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [onClose]);
  return <PopupCard label={t("Button test")} heading={t("Button test")} intro={t("Hold B and Start to leave")} onClose={onClose} className="core-button-test-page">
    <ButtonTest />
    {held > 0 && <div className="core-test-leave" style={{ "--core-leave": held } as React.CSSProperties} aria-hidden="true" />}
  </PopupCard>;
}

// ——— The live button test ———
// Core 2.4.0: from Core's own reader (SDL, the "aster-navigation-pads" samples) whenever it reads a pad, so the Steam
// Controller and an Xbox pad's Share button show (the browser's Gamepad API sees neither); the browser's pads otherwise.

type Snapshot = { id: string; buttons: number[]; axes: number[]; native?: boolean } | null;
type NativeSample = { id: number; buttons: number; axes: readonly number[] };
/** Standard index → SDL bit, as input.ts maps them; 18 is Share or Capture (MISC1), 19 the Steam Controller's "…" (bit 26). */
const SDL_TO_STANDARD = [0, 1, 2, 3, 9, 10, -1, -1, 4, 6, 7, 8, 11, 12, 13, 14, 5, 20, 15, 26] as const;

function fromNative(sample: NativeSample) {
  const buttons = SDL_TO_STANDARD.map((bit, index) => index === 6 || index === 7 ? Math.max(0, (sample.axes[index - 2] ?? 0) / 32767)
    : bit >= 0 && (sample.buttons & (2 ** bit)) !== 0 ? 1 : 0);
  return { id: `sdl:${sample.id}`, buttons: buttons.map((b) => Math.round(b * 100) / 100), axes: sample.axes.slice(0, 4).map((a) => Math.round(a / (a < 0 ? 32768 : 32767) * 20) / 20), native: true };
}

/** The latest SDL samples while the button test is open (one listener, shared by the test and its leave check). */
const nativePads: { samples: NativeSample[]; users: number; stop?: () => void } = { samples: [], users: 0 };
function useNativePads() {
  useEffect(() => {
    if (!isTauri) return;
    if (nativePads.users++ === 0) void import("@tauri-apps/api/event").then(({ listen }) => listen<NativeSample[]>("aster-navigation-pads",
      ({ payload }) => { nativePads.samples = payload; })).then((unlisten) => { if (nativePads.users) nativePads.stop = unlisten; else unlisten(); }).catch(() => {});
    return () => { if (--nativePads.users === 0) { nativePads.stop?.(); nativePads.stop = undefined; nativePads.samples = []; } };
  }, []);
}
/** B (SDL 1) and Start (SDL 6) held on a pad Core reads itself. */
const nativeLeaveHeld = () => nativePads.samples.some((pad) => (pad.buttons & 2) !== 0 && (pad.buttons & 64) !== 0);

function usePadSnapshot(): Snapshot {
  const [snapshot, setSnapshot] = useState<Snapshot>(null);
  useNativePads();
  useEffect(() => {
    let frame = 0;
    let last = "";
    const tick = () => {
      let next: Snapshot = null;
      const native = nativePads.samples;
      // SDL sends a sample on every change, so a sample from this session means Core reads that pad itself.
      if (native.length) {
        const sample = native.find((p) => p.buttons !== 0 || p.axes.some((a) => Math.abs(a) > 8000)) ?? native[0];
        next = fromNative(sample);
      } else {
        const pads = [...(navigator.getGamepads?.() ?? [])].filter((pad): pad is Gamepad => !!pad?.connected);
        // The pad in use: the one with something pressed, else the first.
        const pad = pads.find((p) => p.buttons.some((b) => b.pressed) || p.axes.some((a) => Math.abs(a) > .25)) ?? pads[0];
        next = pad ? { id: pad.id, buttons: pad.buttons.map((b) => Math.round(b.value * 100) / 100), axes: pad.axes.map((a) => Math.round(a * 20) / 20) } : null;
      }
      const key = JSON.stringify(next);
      if (key !== last) { last = key; setSnapshot(next); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return snapshot;
}

const FACE = [["y", 3], ["x", 2], ["b", 1], ["a", 0]] as const;
const DPAD = [["up", 12, "↑"], ["left", 14, "←"], ["right", 15, "→"], ["down", 13, "↓"]] as const;

function stickWords(x: number, y: number) {
  if (Math.hypot(x, y) < .3) return "";
  const parts = [y < -.3 ? t("up") : y > .3 ? t("down") : "", x < -.3 ? t("left") : x > .3 ? t("right") : ""].filter(Boolean);
  return parts.join(t(" and "));
}

export function ButtonTest({ compact = false, family: forced }: { compact?: boolean; family?: PadFamily }) {
  const pad = usePadSnapshot();
  const wiimote = useWiimote((s) => s.pressed);
  const activeFamily = usePadFamily();
  const family = forced ?? (pad?.native ? activeFamily : pad ? browserPadProfile(pad.id).family : "xbox");
  const on = (index: number) => (pad?.buttons[index] ?? 0) > .5;
  const label = (button: "a" | "b" | "x" | "y" | "lb" | "rb" | "lt" | "rt" | "l3" | "r3") => padButtonLabel(family, button);
  const words: string[] = [];
  if (pad) {
    for (const [button, index] of FACE) if (on(index)) words.push(label(button));
    for (const [button, index] of [["lb", 4], ["rb", 5], ["l3", 10], ["r3", 11]] as const) if (on(index)) words.push(label(button));
    for (const [button, index] of [["lt", 6], ["rt", 7]] as const) if ((pad.buttons[index] ?? 0) > .05) words.push(t("{button} at {n}%", { button: label(button), n: Math.round((pad.buttons[index] ?? 0) * 100) }));
    for (const [, index, arrow] of DPAD) if (on(index)) words.push(arrow);
    if (on(8)) words.push(t("View")); if (on(9)) words.push(t("Menu")); if (on(16)) words.push(t("Home"));
    // Core 2.4.0: Share (Xbox) or Capture (Switch), and the Steam Controller's "…" button.
    if (on(18)) words.push(family === "playstation" ? t("Mute") : t("Share")); if (on(19)) words.push(t("… button"));
    const left = stickWords(pad.axes[0] ?? 0, pad.axes[1] ?? 0), right = stickWords(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    if (left) words.push(t("left stick {direction}", { direction: left }));
    if (right) words.push(t("right stick {direction}", { direction: right }));
  }
  const stick = (x: number, y: number, pressed: boolean) => <span className={`core-test-stick${pressed ? " is-on" : ""}`}>
    <i style={{ translate: `${x * 32}% ${y * 32}%` }} /></span>;
  const trigger = (index: number, text: string) => <span className="core-test-trigger"><i style={{ height: `${(pad?.buttons[index] ?? 0) * 100}%` }} /><b>{text}</b></span>;
  return <div className={`core-button-test${compact ? " is-compact" : ""}`} aria-live="polite">
    {!pad ? <p className="core-test-empty">{t("Press a button on a controller to start.")}</p> : <div className="core-test-pad" data-family={family}>
      <div className="core-test-shoulders">
        {trigger(6, label("lt"))}<span className={`core-test-key${on(4) ? " is-on" : ""}`}>{label("lb")}</span>
        <span className="core-test-gap" />
        <span className={`core-test-key${on(5) ? " is-on" : ""}`}>{label("rb")}</span>{trigger(7, label("rt"))}
      </div>
      <div className="core-test-body">
        <div className="core-test-dpad">{DPAD.map(([id, index, arrow]) => <span key={id} data-dir={id} className={on(index) ? "is-on" : ""}>{arrow}</span>)}</div>
        <div className="core-test-middle">
          <span className={`core-test-key small${on(8) ? " is-on" : ""}`}>{t("View")}</span>
          <span className={`core-test-key small${on(16) ? " is-on" : ""}`}>{t("Home")}</span>
          <span className={`core-test-key small${on(9) ? " is-on" : ""}`}>{t("Menu")}</span>
          {pad.native && <span className={`core-test-key small${on(18) ? " is-on" : ""}`}>{family === "playstation" ? t("Mute") : t("Share")}</span>}
          {pad.native && on(19) && <span className="core-test-key small is-on">…</span>}
        </div>
        <div className="core-test-face">{FACE.map(([button, index]) => <span key={button} data-face={button} className={on(index) ? "is-on" : ""}>{label(button)}</span>)}</div>
      </div>
      <div className="core-test-sticks">{stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0, on(10))}{stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0, on(11))}</div>
    </div>}
    <p className="core-test-words">{words.join(" · ") || (pad ? t("Nothing pressed") : "")}</p>
    {wiimote.length > 0 && <p className="core-test-words">{t("Wii Remote: {buttons}", { buttons: wiimote.join(" · ") })}</p>}
  </div>;
}
