// Start on Quick settings (Core 2.3.0, board T22QuickSettings): every tile as a value button, fifteen in three groups
// (Display, Sound, System), each showing what's set; A moves it to the next value (or opens its menu: Sound, Microphone,
// Bluetooth, Controllers), X pins it to the card or takes it off (Sleep, 4.0.0: A sleeps now, X after downloads), B back. A pin marks the six on the card. Hold Start
// is still the full page (Aster's Quick settings, Show all). Aster mode keeps Aster's page for Start too.
import { useRef, type ReactNode } from "react";
import { patchAster } from "../../aster";
import { AsterIcon } from "../../components/AsterIcon";
import { DisplayModeConfirmation, useDisplayControls } from "../../components/DisplayModePanel";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { PinOutline } from "../../components/ShortcutGlyph";
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { saveSettings, useStore } from "../../store";
import { useCoreMarks } from "../shell/marks";
import { CORE_AUDIO_PINS, CoreAudioMenu, coreAudioPins, openCoreAudioMenu } from "./audioMenu";
import { CORE_BLUETOOTH_PIN, useBluetooth } from "./bluetooth";
import { connectedNames, openBluetoothPanel, useBluetoothDevices } from "./bluetoothPanel";
import { shortDeviceName } from "./audioNames";
import { CORE_EXTRA_PINS, NightPicture, coreQuickControls, coreTileX, outputControl, padBatteries, useQuickExtras, useWatchExtras } from "./quickExtras";
import { useSleepAfter } from "../screens/room/actions"; // Core 4.0.0 (room slice)
import { ValueTile, XPanel, useFocusGrid, type PanelHint } from "./xpanel";

const MAX_PINS = 6;
type Tile = { id: string; label: string; icon: string; value: string; press: () => void; disabled?: boolean };

/** In ControlCenterWidgets.tsx: Start on Quick settings is this view in Core; everything else stays Aster's page. */
export function CoreQuickPage({ extended, back, device, priority, children }: {
  extended?: boolean; back: () => void; device: QuickDevice; priority: number; children: ReactNode;
}) {
  const core = useCoreMarks();
  return core && extended ? <QuickExtended back={back} device={device} priority={priority} /> : <>{children}</>;
}

const step = <T,>(list: readonly T[], current: T) => list[(list.indexOf(current) + 1) % list.length];

function QuickExtended({ back, device, priority }: { back: () => void; device: QuickDevice; priority: number }) {
  useWatchExtras(true);
  useQuickExtras(); // the tiles follow what Windows says
  const display = useDisplayControls(true);
  const radio = useBluetooth((state) => state.radio);
  const paired = useBluetoothDevices(true);
  const sleepArmed = useSleepAfter((state) => !!state.armedAt); // Core 4.0.0: the Sleep tile follows the watch
  const settings = useStore((state) => state.settings);
  const stored = settings?.aster?.quickPins;
  const pins = coreAudioPins(stored ?? [], true);
  const pinned = new Set(pins.slice(0, MAX_PINS));
  const { quick, audio } = device;
  const extras = Object.fromEntries([...coreQuickControls("display", quick), ...coreQuickControls("system", quick), ...outputControl(device)]
    .map((control) => [control.id, control]));
  const anchor = useRef<HTMLDivElement>(null);

  const choice = (id: string, label: string, icon: string, control: typeof display.resolution): Tile => control
    ? { id, label, icon, value: control.options.find((option) => option.id === control.value)?.label ?? "–",
      press: () => control.select(step(control.options.map((option) => option.id), control.value)) }
    : { id, label, icon, value: "–", press: () => {}, disabled: true };
  const extra = (id: string): Tile => {
    const control = extras[id];
    return control ? { id, label: control.label, icon: control.icon, value: control.detail ?? "–", press: control.run }
      : { id, label: id === CORE_EXTRA_PINS.output ? t("Output") : id, icon: "audioOutput", value: "–", press: () => {}, disabled: true };
  };
  const spatial = audio?.spatial;
  const output = audio?.outputs.find(({ id }) => id === audio.currentOutput)?.name;
  const connected = paired.filter((entry) => entry.connected);
  const groups: { title: string; tiles: Tile[] }[] = [
    { title: t("Display"), tiles: [
      choice("resolution", t("Resolution"), "layoutFull", display.resolution),
      choice("refresh", t("Refresh rate"), "refreshRate", display.refresh),
      extra(CORE_EXTRA_PINS.vrr),
      { id: "hdr", label: "HDR", icon: "hdr", value: display.hdr ? t(display.hdr.enabled ? "On" : "Off") : "–", disabled: !display.hdr,
        press: () => display.hdr?.set(!display.hdr.enabled) },
      extra(CORE_EXTRA_PINS.autoHdr),
    ] },
    { title: t("Sound"), tiles: [
      { id: CORE_AUDIO_PINS.sound, label: t("Sound"), icon: quick?.muted ? "systemMuted" : "systemVolume",
        value: quick?.volume == null ? shortDeviceName(output) || "–" : quick.muted ? t("Muted") : `${quick.volume}%`, press: () => openCoreAudioMenu("sound") },
      extra(CORE_EXTRA_PINS.output),
      { id: CORE_AUDIO_PINS.mic, label: t("Microphone"), icon: "micInput", value: audio?.microphone == null ? "–" : `${audio.microphone}%`,
        disabled: audio?.microphone == null && !audio?.inputs.length, press: () => openCoreAudioMenu("mic") },
      { id: "spatial-audio", label: t("Spatial audio"), icon: "audioWave",
        value: spatial ? t(spatial.options.find(({ id }) => id === spatial.selected)?.label ?? "Off") : "–", disabled: !spatial,
        press: () => { if (spatial) device.selectSpatialAudio(step(spatial.options.map(({ id }) => id), spatial.selected)); } },
      { id: "sounds", label: t("Interface sounds"), icon: "interfaceSounds", value: t(settings?.sounds ? "On" : "Off"),
        press: () => void saveSettings({ sounds: !settings?.sounds }).catch((error) => notify(errorText(error), "warn")) },
    ] },
    { title: t("System"), tiles: [
      extra(CORE_EXTRA_PINS.power), extra(CORE_EXTRA_PINS.gameMode), extra(CORE_EXTRA_PINS.network),
      { ...extra(CORE_EXTRA_PINS.pads), value: padBatteries() || t("None on") },
      { id: CORE_BLUETOOTH_PIN, label: t("Bluetooth"), icon: "networkLink", disabled: radio?.present === false,
        value: !radio ? "–" : !radio.on ? t("Off") : connected.length ? t("{n} connected", { n: connected.length }) : t("On"), press: openBluetoothPanel },
      extra(CORE_EXTRA_PINS.night), extra(CORE_EXTRA_PINS.sleepAfter), // Core 4.0.0 (room slice, board M40Night)
    ] },
  ];
  const all = groups.flatMap((group) => group.tiles);
  const grid = groups.map((group) => group.tiles.map((tile) => tile.id));
  const togglePin = (id: string) => {
    const current = pins.slice(0, MAX_PINS);
    if (current.includes(id)) {
      if (current.length < 2) return;
      // 3.4.0 (N0343): only the card's six are kept, so a hidden seventh pin never slides onto the card in its place.
      void patchAster({ quickPins: current.filter((pin) => pin !== id), coreQuickPins23: true }).catch((error) => notify(errorText(error), "warn"));
      notify(t("Off the card"), "info");
      return;
    }
    if (current.length >= MAX_PINS) { notify(t("The card holds six. Take one off first."), "info"); return; }
    void patchAster({ quickPins: [...current, id, ...pins.slice(MAX_PINS).filter((pin) => pin !== id)], coreQuickPins23: true })
      .catch((error) => notify(errorText(error), "warn"));
    notify(t("On the card"), "info");
  };
  const { focus } = useFocusGrid({ grid, priority, press: (id) => { const tile = all.find((entry) => entry.id === id); if (tile && !tile.disabled) tile.press(); },
    other: (action, repeat, at) => {
      if (action === "b") { if (!repeat) back(); return; }
      if (action === "home") return false;
      // meaning: options (X pins the tile to the card or takes it off; on Sleep, board M40Night: sleep when downloads finish)
      if (action === "x") { if (!repeat && at && !coreTileX(at, quick)) togglePin(at); return; }
      return "grid";
    } });
  const hints: PanelHint[] = focus === CORE_EXTRA_PINS.sleepAfter // Core 4.0.0: Sleep has its own X
    ? [["a", "Sleep now"], ["x", sleepArmed ? "Stay awake" : "After downloads"], ["b", "Back"]]
    : [["a", "Next value"], ["x", focus && pinned.has(focus) ? "Unpin" : "Pin"], ["b", "Back"]];
  return <div className="core-qx-host" ref={anchor}>
    <XPanel title={t("Quick settings")} meta={t("{n} of 6 pinned on the card", { n: Math.min(MAX_PINS, pins.slice(0, MAX_PINS).filter((id) => all.some((tile) => tile.id === id)).length) })}
      priority={priority} hints={hints} className="core-qx">
      <div className="core-qx-groups">
        {groups.map((group) => <section key={group.title} className="core-qx-group">
          <div className="core-xp-section core-qx-split"><span>{group.title}</span>
            <span>{t("{n} pinned", { n: group.tiles.filter((tile) => pinned.has(tile.id)).length })}</span></div>
          <div className="core-qx-row">
            {group.tiles.map((tile) => <ValueTile key={tile.id} id={tile.id} label={tile.label} value={tile.value} icon={<AsterIcon name={tile.icon} />}
              focused={focus === tile.id} disabled={tile.disabled} onPress={tile.press}
              badge={pinned.has(tile.id) ? <span className="core-qx-pin" aria-label={t("On the card")}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><PinOutline /></svg>
              </span> : undefined} />)}
          </div>
        </section>)}
      </div>
      {focus === CORE_EXTRA_PINS.night && <NightPicture on={settings?.aster?.eternal?.nightMode === true} />}{/* Core 4.0.0: What it does */}
      {connected.length > 0 && <p className="core-xp-note core-qx-note">{t("Bluetooth: {names}", { names: connectedNames(paired) })}</p>}
    </XPanel>
    <DisplayModeConfirmation controls={display} priority={priority + 2} />
    <CoreAudioMenu device={device} priority={priority + 3} />
  </div>;
}
