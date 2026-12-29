// The Bluetooth panel (Core 2.3.0, his 2.2.0 tour: "Bluetooth needs more functionality and not just turning on and off";
// board T22QuickSettings). A on the Bluetooth tile opens it over the Control Center: Bluetooth on or off and Pair a new
// device as two value buttons, then every paired device with its kind, whether it's connected and its battery; on the
// right, what the search finds, with its pairing code when the device shows one.
// A on a device connects it (headphones and speakers, through their audio driver; a controller connects from its own
// button), X its options (Connect or Disconnect, Forget, which asks first). A on a found device pairs it. L2/R2 the
// list's ends, B back. Pairing, the codes and forgetting are Aster's own (src-tauri/src/devices.rs); the list and the
// audio connect are Core's (src-tauri/src/eternal/bluetooth_devices.rs).
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api, isTauri, type BluetoothPin, type NearbyDevice } from "../../api";
import { DEVICE_ICONS } from "../../components/deviceIcons";
import { ShortcutGlyph } from "../../components/ShortcutGlyph";
import { TextPrompt } from "../../components/TextPrompt";
import { controllerBatteriesSnapshot, useControllerBatteries } from "../../controllerBatteryState";
import { errorText, t } from "../../i18n";
import { useInput } from "../../input";
import { notify } from "../../notifications";
import { core } from "../coreApi";
import { useBluetooth, toggleBluetooth } from "./bluetooth";
import { WidgetOptionsSheet, type SheetRow } from "./options";
import { ValueTile, XPanel, type PanelHint } from "./xpanel";
import "./quick23.css";

export type PairedDevice = { id: string; name: string; kind: keyof typeof KINDS; connected: boolean; battery: number | null; audio: boolean };

const KINDS = {
  gamepad: "Controller", headphones: "Headphones", speaker: "Speaker", keyboard: "Keyboard", mouse: "Mouse", phone: "Phone",
  computer: "Computer", other: "Bluetooth device",
} as const;
const kindLabel = (kind: string) => t(KINDS[kind as keyof typeof KINDS] ?? "Bluetooth device");
const iconOf = (kind: string) => DEVICE_ICONS[(kind in DEVICE_ICONS ? kind : "other") as keyof typeof DEVICE_ICONS];

// ---- The paired list, read while the panel or a tile that shows it is open ----

const usePaired = create<{ list: PairedDevice[]; read: boolean }>(() => ({ list: [], read: false }));
let readers = 0;
let timer = 0;
export async function readPaired() {
  if (!isTauri) return;
  try { usePaired.setState({ list: await core<PairedDevice[]>("bluetooth_devices"), read: true }); }
  catch { usePaired.setState({ read: true }); }
}
export function useBluetoothDevices(on = true): PairedDevice[] {
  useEffect(() => {
    if (!on) return;
    readers += 1;
    if (readers === 1) { void readPaired(); timer = window.setInterval(() => { if (!document.hidden) void readPaired(); }, 5000); }
    return () => { readers -= 1; if (readers === 0) window.clearInterval(timer); };
  }, [on]);
  return usePaired((state) => state.list);
}
/** The names of what's connected now ("DualSense · Xbox"), for the tile. */
export const connectedNames = (list: PairedDevice[]) => list.filter((device) => device.connected)
  .map((device) => device.name.replace(/\s*Wireless Controller$/i, "").replace(/^Sony\s+/i, "")).join(" · ");

export const useBluetoothPanel = create<{ open: boolean }>(() => ({ open: false }));
export const openBluetoothPanel = () => useBluetoothPanel.setState({ open: true });

/** A pad's battery from Core's own reader when Windows doesn't give one (most pads). */
function batteryOf(device: PairedDevice): number | null {
  if (device.battery != null) return device.battery;
  if (device.kind !== "gamepad") return null;
  const name = device.name.toLowerCase();
  const pad = controllerBatteriesSnapshot().find((item) => item.name && (item.name.toLowerCase().includes(name) || name.includes(item.name.toLowerCase())));
  return pad?.battery.kind === "percent" ? Math.floor(pad.battery.percent) : null;
}

// ---- The search (Aster's scan), while the panel is open ----

let commands = Promise.resolve();
const queue = (command: () => Promise<void>) => { const result = commands.then(command); commands = result.catch(() => {}); return result; };

function useSearch(on: boolean) {
  const [found, setFound] = useState<NearbyDevice[]>([]);
  const [looking, setLooking] = useState(false);
  const [pairing, setPairing] = useState<string | null>(null);
  const [pin, setPin] = useState<BluetoothPin | null>(null);
  const open = useRef(false);
  const busy = useRef<string | null>(null);
  const again = useRef(0);
  const start = () => {
    window.clearTimeout(again.current);
    setLooking(true);
    void queue(async () => { if (open.current) await api.bluetoothScan(); }).catch((error) => {
      setLooking(false);
      if (open.current) again.current = window.setTimeout(() => { if (open.current && !busy.current) start(); }, 4000);
      console.info("[core:bluetooth] search didn't start", errorText(error));
    });
  };
  useEffect(() => {
    if (!on || !isTauri) return;
    open.current = true;
    const stops = [
      api.on("aster-bluetooth-found", (payload) => {
        const device = payload as NearbyDevice;
        setFound((list) => list.some((item) => item.id === device.id) ? list.map((item) => item.id === device.id ? device : item) : [...list, device]);
      }),
      api.on("aster-bluetooth-lost", (payload) => { if (busy.current !== payload) setFound((list) => list.filter((item) => item.id !== payload)); }),
      api.on("aster-bluetooth-scan", (payload) => {
        if (payload === true) { setLooking(true); return; }
        setLooking(false);
        if (open.current && !busy.current) again.current = window.setTimeout(() => { if (open.current && !busy.current) start(); }, 1500);
      }),
      api.on("aster-bluetooth-pin", (payload) => setPin(payload as BluetoothPin)),
    ];
    start();
    return () => {
      open.current = false;
      window.clearTimeout(again.current);
      stops.forEach((stop) => stop());
      void queue(() => api.bluetoothScanStop()).catch(() => {});
      if (busy.current) void api.bluetoothPin(null);
    };
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  const pair = (device: NearbyDevice) => {
    if (busy.current) return;
    busy.current = device.id;
    setPairing(device.id);
    void commands.then(() => api.bluetoothPair(device.id))
      .then(() => { notify(t("{name} paired", { name: device.name }), "good"); setFound((list) => list.filter((item) => item.id !== device.id)); void readPaired(); })
      .catch((error) => notify(errorText(error), "warn"))
      .finally(() => { busy.current = null; setPairing(null); setPin(null); if (open.current) start(); });
  };
  const stop = () => { window.clearTimeout(again.current); setLooking(false); void queue(() => api.bluetoothScanStop()).catch(() => {}); };
  return { found, looking, pairing, pin, setPin, pair, start, stop };
}

// ---- The panel ----

type Zone = "tiles" | "paired" | "found";
type Sheet = { title: string; meta?: string; rows: SheetRow[] } | null;

export function BluetoothPanelHost({ priority }: { priority: number }) {
  const open = useBluetoothPanel((state) => state.open);
  useEffect(() => () => useBluetoothPanel.setState({ open: false }), []);
  return open ? <BluetoothPanel priority={priority} close={() => useBluetoothPanel.setState({ open: false })} /> : null;
}

function BluetoothPanel({ priority, close }: { priority: number; close: () => void }) {
  const radio = useBluetooth((state) => state.radio);
  const switching = useBluetooth((state) => state.switching);
  const paired = useBluetoothDevices(true);
  const read = usePaired((state) => state.read);
  useControllerBatteries();
  const on = switching ?? !!radio?.on;
  const search = useSearch(on);
  const [focus, setFocus] = useState<{ zone: Zone; index: number }>({ zone: "tiles", index: 0 });
  const [sheet, setSheet] = useState<Sheet>(null);
  const [working, setWorking] = useState<string | null>(null);
  const forgetNext = useRef<PairedDevice | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const found = search.found.filter((device) => device.kind !== "other").concat(search.found.filter((device) => device.kind === "other"));
  const sizes: Record<Zone, number> = { tiles: 2, paired: paired.length, found: found.length };
  const clamp = (zone: Zone, index: number) => ({ zone, index: Math.max(0, Math.min(index, sizes[zone] - 1)) });
  const at = focus.index < sizes[focus.zone] ? focus : clamp(sizes[focus.zone] ? focus.zone : "tiles", focus.index);
  const device = at.zone === "paired" ? paired[at.index] : undefined;
  const nearby = at.zone === "found" ? found[at.index] : undefined;
  useEffect(() => { list.current?.querySelector<HTMLElement>(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [at.zone, at.index]);

  const connect = (target: PairedDevice, yes: boolean) => {
    if (!target.audio) { notify(t("{name} connects from its own button.", { name: target.name }), "info"); return; }
    setWorking(target.id);
    void core("bluetooth_audio_connect", { id: target.id, connect: yes })
      .then(() => { notify(t(yes ? "Connecting {name}…" : "{name} disconnected", { name: target.name }), "info"); window.setTimeout(() => void readPaired(), 2500); })
      .catch((error) => notify(errorText(error), "warn"))
      .finally(() => setWorking(null));
  };
  const forget = (target: PairedDevice) => {
    setWorking(target.id);
    void api.bluetoothUnpair(target.id)
      .then(() => { notify(t("{name} forgotten. Pair it again to use it.", { name: target.name }), "info"); void readPaired(); })
      .catch((error) => notify(errorText(error), "warn"))
      .finally(() => setWorking(null));
  };
  const askForget = (target: PairedDevice) => setSheet({ title: t("Forget {name}?", { name: target.name }),
    meta: target.kind === "gamepad" && target.connected ? t("It's connected: it drops now.") : t("You'd pair it again to use it."),
    rows: [{ id: "keep", title: t("Keep it"), press: () => {} },
      { id: "forget", title: t("Forget it"), danger: true, press: () => forget(target) }] });
  const options = (target: PairedDevice) => setSheet({ title: target.name, meta: `${kindLabel(target.kind)} · ${t(target.connected ? "Connected" : "Not connected")}`,
    rows: [
      ...(target.audio ? [{ id: "link", title: t(target.connected ? "Disconnect" : "Connect"), press: () => connect(target, !target.connected) }] : []),
      // 3.4.0 (N0330): the question opens once this sheet has finished closing (its onClose), not after a guessed delay.
      { id: "forget", title: t("Forget"), sub: t("Asks first"), danger: true, press: () => { forgetNext.current = target; } },
    ] });

  const move = (action: string) => {
    const { zone, index } = at;
    if (zone === "tiles") {
      if (action === "left") return index > 0 ? clamp("tiles", 0) : null;
      if (action === "right") return index === 0 ? clamp("tiles", 1) : found.length ? clamp("found", 0) : null;
      if (action === "down") return paired.length ? clamp("paired", 0) : null;
      return null;
    }
    if (zone === "paired") {
      if (action === "up") return index > 0 ? clamp("paired", index - 1) : clamp("tiles", 0);
      if (action === "down") return index < paired.length - 1 ? clamp("paired", index + 1) : null;
      if (action === "right") return found.length ? clamp("found", Math.min(index, found.length - 1)) : null;
      return null;
    }
    if (action === "up") return index > 0 ? clamp("found", index - 1) : clamp("tiles", 1);
    if (action === "down") return index < found.length - 1 ? clamp("found", index + 1) : null;
    if (action === "left") return paired.length ? clamp("paired", Math.min(index, paired.length - 1)) : clamp("tiles", 1);
    return null;
  };
  useInput((action, repeat) => {
    if (action === "home") { close(); return false; }
    if (search.pin?.mode === "enter") return false;
    if (action === "b") { if (!repeat) close(); return "silent"; }
    if (repeat && (action === "a" || action === "x")) return "silent";
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      const next = move(action);
      if (!next) return "edge";
      setFocus(next);
      return;
    }
    if (action === "lt" || action === "rt") { // meaning: listEnds
      const zone = at.zone === "tiles" ? "paired" : at.zone;
      if (!sizes[zone]) return "edge";
      setFocus(clamp(zone, action === "lt" ? 0 : sizes[zone] - 1));
      return;
    }
    if (action === "a") {
      if (at.zone === "tiles") {
        if (at.index === 0) void toggleBluetooth();
        else if (on) { if (search.looking) search.stop(); else search.start(); }
        return;
      }
      if (device) { if (!device.connected) connect(device, true); else if (device.audio) connect(device, false); else options(device); return; }
      if (nearby) { search.pair(nearby); return; }
      return "edge";
    }
    // meaning: options
    if (action === "x") {
      if (device) { options(device); return; }
      if (at.zone === "tiles" && at.index === 0) { void toggleBluetooth(); return; }
      return "edge";
    }
    return action === "y" || action === "l3" || action === "r3" ? false : "silent";
  }, priority, !sheet);

  const connectedCount = paired.filter((item) => item.connected).length;
  const meta = !radio ? t("Reading…") : !on ? t("Off") : connectedCount ? t("On · {n} connected", { n: connectedCount }) : t("On");
  const hints: PanelHint[] = at.zone === "paired" && device
    ? [["a", device.connected ? (device.audio ? "Disconnect" : "Options") : "Connect"], ["x", "Options"], ["lt", "List ends"], ["b", "Back"]]
    : at.zone === "found" ? [["a", "Pair"], ["b", "Back"]]
    : [["a", at.index === 0 ? (on ? "Turn off" : "Turn on") : search.looking ? "Stop looking" : "Look again"], ["b", "Back"]];
  return <div className="core-btp-layer" ref={anchor}>
    <div className="core-btp-scrim" aria-hidden="true" onClick={close} />
    <div className="core-btp-card">
      <XPanel title={t("Bluetooth")} meta={meta} extended={false} priority={priority} hints={hints} className="core-btp">
        <div className="core-btp-body">
          <div className="core-btp-left">
            <div className="core-btp-tiles">
              <ValueTile id="radio" label="Bluetooth" value={!radio ? "–" : switching != null ? t(switching ? "Turning on…" : "Turning off…") : t(on ? "On" : "Off")}
                focused={at.zone === "tiles" && at.index === 0} onPress={() => { setFocus(clamp("tiles", 0)); void toggleBluetooth(); }} />
              <ValueTile id="pair" label="Pair a new device" value={!on ? t("Bluetooth is off") : search.looking ? t("Looking now") : t("Look again")}
                disabled={!on} focused={at.zone === "tiles" && at.index === 1} onPress={() => { setFocus(clamp("tiles", 1)); if (search.looking) search.stop(); else search.start(); }} />
            </div>
            <div className="core-xp-section core-btp-split"><span>{t("Paired · {n}", { n: paired.length })}</span><span>{t("Battery")}</span></div>
            <div className="core-btp-list" ref={at.zone !== "found" ? list : undefined}>
              {paired.length ? paired.map((item, n) => {
                const battery = batteryOf(item);
                const focused = at.zone === "paired" && at.index === n;
                return <div key={item.id} className={`core-btp-row${focused ? " is-focused" : ""}${item.connected ? " is-on" : ""}`}>
                  <span className="core-btp-icon"><ShortcutGlyph icon={iconOf(item.kind)} /></span>
                  <span className="core-btp-copy"><strong>{item.name}</strong>
                    <small>{kindLabel(item.kind)} · {working === item.id ? t("Working…") : t(item.connected ? "Connected" : "Not connected")}</small></span>
                  <span className="core-btp-batt">{battery != null && <><i aria-hidden="true"><b style={{ width: `${Math.max(6, battery)}%` }} /></i>{battery}%</>}</span>
                  <span>{focused && item.audio && <span className="core-btp-act">{t(item.connected ? "Disconnect" : "Connect")}</span>}</span>
                </div>;
              }) : <p className="core-xp-note">{!read ? t("Reading…") : t("Nothing paired yet. Pair a new device on the right.")}</p>}
            </div>
          </div>
          <div className="core-btp-right">
            <div className="core-xp-section">{t("Pair a new device")}</div>
            <p className="core-btp-lead">{!on ? t("Turn Bluetooth on to look.") : search.looking ? t("Looking for devices… Put yours in pairing mode.") : t("Not looking. A on Pair a new device looks again.")}</p>
            <div className="core-btp-list" ref={at.zone === "found" ? list : undefined}>
              {found.map((item, n) => <div key={item.id} className={`core-btp-row is-found${at.zone === "found" && at.index === n ? " is-focused" : ""}`}>
                <span className="core-btp-icon"><ShortcutGlyph icon={iconOf(item.kind)} /></span>
                <span className="core-btp-copy"><strong>{item.name}</strong><small>{kindLabel(item.kind)}</small></span>
                <span className="core-btp-act">{search.pairing === item.id ? t("Pairing…") : t("Pair")}</span>
              </div>)}
            </div>
            {search.pin && search.pin.mode !== "enter" && <div className="core-btp-code" role="status">
              {/* 3.4.0 (N0331): Windows accepts these itself (devices.rs), so this is news, not a question. */}
              <strong>{t("Pairing {name}", { name: search.pin.name })}</strong>
              <small>{search.pin.mode === "display" ? t("Type this code on it, then press its Enter") : t("If it shows a code, check it matches")}</small>
              <output>{search.pin.pin}</output>
            </div>}
          </div>
        </div>
      </XPanel>
    </div>
    {sheet && <WidgetOptionsSheet key={sheet.title} title={sheet.title} meta={sheet.meta} rows={sheet.rows} priority={priority + 5} anchor={anchor}
      onClose={() => { const next = forgetNext.current; forgetNext.current = null; if (next) askForget(next); else setSheet(null); }} />}
    {search.pin?.mode === "enter" && <TextPrompt title={t("Pairing code for {name}", { name: search.pin.name })} hint={t("Type the code the device shows")}
      initial="" maxLength={16} inputPriority={priority + 6}
      onDone={(value) => { search.setPin(null); void api.bluetoothPin(value?.trim() ? value.trim() : null); }} />}
  </div>;
}
