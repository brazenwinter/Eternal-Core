// Quick settings' two audio tiles (Core 1.3.0, QuickSettings.dc.html, SoundMenu.dc.html, MicMenu.dc.html):
// Sound and Microphone take the place of Aster's Output volume, Audio output, Microphone level and Audio
// input. Each tile shows the device's short name and its level; A opens its menu: the devices (short names,
// the full Windows name only on the row you're on), the level (Left and Right anywhere in the menu) and, for
// Sound, the mixer of the apps making sound now; for the Microphone, a Mute switch (Y) and the apps using it
// (Windows has no per-app microphone level). Aster mode keeps Aster's own tiles.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { AsterIcon } from "../../components/AsterIcon";
import { useHints, type Hint } from "../../components/Hints";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { VolumeSlider } from "../../components/VolumeSlider";
import { errorText, t } from "../../i18n";
import { useInput } from "../../input";
import { sliderSound, sound } from "../../sound";
import { toast } from "../../store";
import { core } from "../coreApi";
import { useReducedMotionSetting } from "../shell/marks";
import { appName, useMixer, type MixerApp } from "./audio";
import { useMusicPlayerVolume } from "../music/playerVolume";
import { shortDeviceName } from "./audioNames";
import { MixerLabel, PipMixerLabel, useMixerGames, usePipMixerRow } from "../media/mixerApps"; // 2.0.0 (media)
import { BluetoothTile, CORE_BLUETOOTH_PIN, bluetoothOffered, rememberPins, withBluetoothPin } from "./bluetooth"; // 2.2.0
import { BluetoothPanelHost, openBluetoothPanel } from "./bluetoothPanel"; // 2.3.0
import { CoreExtraTile, isExtraPin, outputControl, rememberQuickPins, withProposedPins, type ExtraPin } from "./quickExtras"; // 2.3.0
import { CURVE, SEC } from "../look/motion";

const STEP = 2;
export type CoreAudioKind = "sound" | "mic";
export const CORE_AUDIO_PINS = { sound: "core-sound", mic: "core-mic" } as const;
/** 2.2.0: the Bluetooth tile joins Sound and Microphone through the same door (bluetooth.tsx); 2.3.0: so do the new tiles
 *  (quickExtras.tsx), each its own kind (its pin id). */
export type CoreTileKind = CoreAudioKind | "bluetooth" | ExtraPin;
const PIN_KIND: Record<string, CoreTileKind> = { "core-sound": "sound", "core-mic": "mic", [CORE_BLUETOOTH_PIN]: "bluetooth" };
export const coreAudioKind = (id: string): CoreTileKind | undefined => PIN_KIND[id] ?? (isExtraPin(id) ? id : undefined);

/** Which menu is open (one Control Center at a time). */
export const useCoreAudioMenu = create<{ open: CoreAudioKind | null }>(() => ({ open: null }));
export const openCoreAudioMenu = (kind: CoreAudioKind) => useCoreAudioMenu.setState({ open: kind });

// ---- Pins: Aster's audio pins become Core's two tiles, and back in Aster mode ----

const TO_CORE: Record<string, string> = {
  volume: CORE_AUDIO_PINS.sound, "audio-output": CORE_AUDIO_PINS.sound,
  microphone: CORE_AUDIO_PINS.mic, "audio-input": CORE_AUDIO_PINS.mic,
};
const TO_ASTER: Record<string, string> = { [CORE_AUDIO_PINS.sound]: "volume", [CORE_AUDIO_PINS.mic]: "microphone" };

/** The pins as this mode shows them: in Core, the first of Aster's audio pins takes the tile's place. */
export function coreAudioPins(ids: string[], coreMode: boolean): string[] {
  const map = coreMode ? TO_CORE : TO_ASTER;
  const pins = [...new Set(ids.map((id) => map[id] ?? id))];
  if (!coreMode) return pins.filter((id) => id !== CORE_BLUETOOTH_PIN && !isExtraPin(id));
  // 2.3.0: the board's six once (quickExtras.tsx writes them down the first time the card shows); 2.2.0: Bluetooth beside
  // Sound, once (bluetooth.tsx).
  const shown = withBluetoothPin(withProposedPins(pins), CORE_AUDIO_PINS.sound);
  rememberPins(shown);
  rememberQuickPins(shown);
  return shown;
}

/** Device reads the primer must start for these pins. */
export const CORE_AUDIO_PIN_IDS = Object.values(CORE_AUDIO_PINS) as string[];

type AudioControl = { id: string; label: string; icon: string; kind: "action"; detail?: string; run: () => void };

/** Sound and Microphone, for Quick settings' Audio group (in place of Aster's four audio controls). */
export function coreAudioControls(device: QuickDevice): AudioControl[] {
  const { quick, audio } = device;
  const output = audio?.outputs.find(({ id }) => id === audio.currentOutput)?.name;
  const input = audio?.inputs.find(({ id }) => id === audio.currentInput)?.name;
  return [
    ...(quick?.volume != null || audio?.outputs.length ? [{ id: CORE_AUDIO_PINS.sound, label: t("Sound"), icon: "systemVolume", kind: "action" as const,
      detail: shortDeviceName(output) || undefined, run: () => openCoreAudioMenu("sound") }] : []),
    // 2.3.0: the output as its own tile (A moves to the next one).
    ...outputControl(device),
    // 2.2.0: Bluetooth, right after Sound (not on a PC without a radio); 2.3.0: A opens its panel.
    ...(bluetoothOffered() ? [{ id: CORE_BLUETOOTH_PIN, label: t("Bluetooth"), icon: "bluetooth", kind: "action" as const, run: () => openBluetoothPanel() }] : []),
    ...(audio?.microphone != null || audio?.inputs.length ? [{ id: CORE_AUDIO_PINS.mic, label: t("Microphone"), icon: "micInput", kind: "action" as const,
      detail: shortDeviceName(input) || undefined, run: () => openCoreAudioMenu("mic") }] : []),
  ];
}

// ---- The tile ----

/** The tile: name and level on top, the device's short name and a caret, the level along the bottom.
 *  The right stick adjusts the level while the tile is selected, as on Aster's own level tiles. */
export function CoreAudioTile({ kind, device, focused, dashboard, onFocus, activate }: {
  kind: CoreTileKind; device: QuickDevice; focused?: boolean; dashboard?: boolean; onFocus?: () => void; activate: () => void;
}) {
  if (kind === "bluetooth") return <BluetoothTile focused={focused} dashboard={dashboard} onFocus={onFocus} activate={activate} />;
  if (isExtraPin(kind)) return <CoreExtraTile id={kind} device={device} focused={focused} dashboard={dashboard} onFocus={onFocus} activate={activate} />;
  const { quick, audio, setLevel } = device;
  const sound = kind === "sound";
  const level = sound ? quick?.volume : audio?.microphone;
  const muted = sound && !!quick?.muted;
  const name = sound ? audio?.outputs.find(({ id }) => id === audio.currentOutput)?.name : audio?.inputs.find(({ id }) => id === audio.currentInput)?.name;
  const label = sound ? t("Sound") : t("Microphone");
  const value = level == null ? "–" : muted ? t("Muted") : `${level}%`;
  return <div className="cc-quick-tile is-level core-audio-tile" data-live-slider={level != null || undefined}>
    <button type="button" className={`cc-quick-control${focused ? " is-focused" : ""}`}
      data-cc-widget-control={dashboard ? `quick:${CORE_AUDIO_PINS[kind]}` : undefined} data-quick-option={CORE_AUDIO_PINS[kind]}
      data-guide-target={dashboard && sound ? "cc-volume" : undefined}
      aria-haspopup="dialog" aria-label={`${label} ${value}${name ? `, ${shortDeviceName(name)}` : ""}`}
      onFocus={onFocus} onClick={activate}>
      <AsterIcon name={sound ? (muted ? "systemMuted" : "systemVolume") : "micInput"} />
      <strong>{label}</strong>
      <output>{value}</output>
      {/* 1.4.0 (T14ControlCenter): label and level on the first line, the device and its chevron under them */}
      <span className="core-audio-tile-name">
        <span>{name ? shortDeviceName(name) : sound ? t("No output") : t("No microphone")}</span>
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m5 7 5 5 5-5" /></svg>
      </span>
    </button>
    {level != null && <VolumeSlider className="cc-quick-slider-track" label={label} value={level} tabIndex={-1} aria-hidden
      data-aster-navigation onChange={(next) => setLevel(sound ? "volume" : "microphone", next)} />}
  </div>;
}

// ---- The menus ----

type MicApp = { name: string; core: boolean; active: boolean };
type MicState = { muted: boolean | null; apps: MicApp[] };

function useMicState(on: boolean) {
  const [state, setState] = useState<MicState | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const read = () => {
      if (document.hidden) return;
      void core<MicState>("mic_state").then((value) => { if (live) setState(value); }, () => { if (live) setState({ muted: null, apps: [] }); });
    };
    read();
    const timer = window.setInterval(read, 2500);
    return () => { live = false; window.clearInterval(timer); };
  }, [on, revision]);
  const setMuted = (muted: boolean) => {
    setState((current) => current && { ...current, muted });
    void core("mic_mute", { muted }).catch((error) => toast(errorText(error), "warn")).finally(() => setRevision((value) => value + 1));
  };
  return { state, setMuted };
}

type Row =
  | { id: string; kind: "device"; name: string; current: boolean; run: () => void }
  | { id: string; kind: "mute"; on: boolean; run: () => void }
  | { id: string; kind: "app"; app: MixerApp; level: number }
  | { id: string; kind: "music"; level: number }
  | { id: string; kind: "pip"; level: number; title: string }
  | { id: string; kind: "mic-app"; app: MicApp };

const micAppName = (app: MicApp) => app.core ? "Core" : appName({ pids: [], name: app.name, core: false, level: 0, muted: false });

export function CoreAudioMenu({ device, priority }: { device: QuickDevice; priority: number }) {
  const open = useCoreAudioMenu((state) => state.open);
  const anchor = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotionSetting();
  // Close with the Control Center.
  useEffect(() => () => useCoreAudioMenu.setState({ open: null }), []);
  const host = anchor.current?.closest<HTMLElement>(".cc-rise") ?? anchor.current?.ownerDocument.body;
  return <><span ref={anchor} hidden />
    {host && createPortal(<AnimatePresence>{open && <motion.div key={open} className="core-audio-menu-layer"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? SEC.fast : SEC.base }}>
      <AudioMenu kind={open} device={device} priority={priority} reduced={reduced} />
    </motion.div>}</AnimatePresence>, host)}
    {host && createPortal(<BluetoothPanelHost priority={priority} />, host)}
  </>;
}

function AudioMenu({ kind, device, priority, reduced }: { kind: CoreAudioKind; device: QuickDevice; priority: number; reduced: boolean }) {
  const { quick, audio, setLevel, selectAudio } = device;
  const soundMenu = kind === "sound";
  const mixer = useMixer(soundMenu);
  const music = useMusicPlayerVolume(soundMenu); // 1.4.0: the player's own volume, first in the mixer
  const mic = useMicState(!soundMenu);
  const gameOf = useMixerGames();
  const pipRow = usePipMixerRow();
  const appRows: Row[] = (mixer.apps ?? []).map((app): Row => ({ id: `app:${app.core ? "core" : app.name}`, kind: "app", app, level: app.muted ? 0 : app.level }));
  const list = useRef<HTMLDivElement>(null);
  const close = () => { sound.dropdownClose(); useCoreAudioMenu.setState({ open: null }); };
  useEffect(() => { sound.dropdownOpen(); }, []);

  const endpoints = soundMenu ? audio?.outputs ?? [] : audio?.inputs ?? [];
  const currentId = soundMenu ? audio?.currentOutput : audio?.currentInput;
  const level = soundMenu ? quick?.volume : audio?.microphone;
  const muted = soundMenu ? !!quick?.muted : !!mic.state?.muted;
  const rows: Row[] = [
    ...endpoints.map((entry): Row => ({ id: `device:${entry.id}`, kind: "device", name: entry.name, current: entry.id === currentId,
      run: () => { if (entry.id !== currentId) selectAudio(soundMenu ? "output" : "input", entry.id); } })),
    ...(!soundMenu && mic.state?.muted != null ? [{ id: "mute", kind: "mute" as const, on: !!mic.state.muted, run: () => mic.setMuted(!mic.state?.muted) }] : []),
    // 2.0.0 (T15Pip): games by name and icon first, then picture in picture's Player row, Music, the other apps, Core.
    ...(soundMenu ? appRows.filter((row) => row.kind === "app" && gameOf(row.app)) : []),
    ...(soundMenu && pipRow ? [{ id: "pip", kind: "pip" as const, level: pipRow.level, title: pipRow.title }] : []),
    ...(soundMenu && music.level != null ? [{ id: "music", kind: "music" as const, level: music.level }] : []),
    ...(soundMenu ? appRows.filter((row) => row.kind === "app" && !gameOf(row.app) && !row.app.core) : []),
    ...(soundMenu ? appRows.filter((row) => row.kind === "app" && row.app.core)
      : (mic.state?.apps ?? []).map((app): Row => ({ id: `mic:${app.core ? "core" : app.name}`, kind: "mic-app", app }))),
  ];
  const focusable = rows.filter((row) => row.kind !== "mic-app");
  const [focus, setFocus] = useState(() => `device:${currentId ?? ""}`);
  const index = Math.max(0, focusable.findIndex((row) => row.id === focus));
  const focused = focusable[index];
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-audio-row="${CSS.escape(focused?.id ?? "")}"]`)?.scrollIntoView({ block: "nearest" });
  }, [focused?.id]);

  const adjust = (direction: -1 | 1) => {
    if (focused?.kind === "music") {
      const next = Math.max(0, Math.min(100, focused.level + direction * STEP));
      if (next === focused.level) return "edge" as const;
      sliderSound(focused.level, next);
      music.set(next);
      return "silent" as const;
    }
    if (focused?.kind === "pip" && pipRow) {
      const next = Math.max(0, Math.min(100, focused.level + direction * STEP));
      if (next === focused.level) return "edge" as const;
      sliderSound(focused.level, next);
      pipRow.set(next);
      return "silent" as const;
    }
    if (focused?.kind === "app") {
      const next = Math.max(0, Math.min(100, focused.level + direction * STEP));
      if (next === focused.level) return "edge" as const;
      sliderSound(focused.level, next);
      mixer.set(focused.app, next);
      return "silent" as const;
    }
    if (level == null) return "edge" as const;
    const next = Math.max(0, Math.min(100, level + direction * STEP));
    if (next === level) return "edge" as const;
    sliderSound(level, next);
    setLevel(soundMenu ? "volume" : "microphone", direction * STEP, true);
    return "silent" as const;
  };
  useInput((action) => {
    if (action === "home") { useCoreAudioMenu.setState({ open: null }); return false; }
    if (action === "b") { close(); return "silent"; }
    if (action === "up" || action === "down") {
      const next = focusable[index + (action === "up" ? -1 : 1)];
      if (!next) return "edge";
      setFocus(next.id);
      return;
    }
    if (action === "left" || action === "right") return adjust(action === "left" ? -1 : 1);
    if (action === "lb" || action === "rb") {
      if (level == null) return "edge";
      const next = Math.max(0, Math.min(100, level + (action === "lb" ? -10 : 10)));
      setLevel(soundMenu ? "volume" : "microphone", next);
      return "silent";
    }
    if (action === "a") {
      if (focused?.kind === "device" || focused?.kind === "mute") { focused.run(); return; }
      return "edge";
    }
    if (action === "y" && !soundMenu && mic.state?.muted != null) { mic.setMuted(!mic.state.muted); return; }
    return "silent";
  }, priority);
  const hints: Hint[] = [
    ...(focused?.kind === "device" ? [["a", focused.current ? "In use" : "Use this device"] as Hint] : focused?.kind === "mute" ? [["a", mic.state?.muted ? "Unmute" : "Mute"] as Hint] : []),
    ["dpadx", focused?.kind === "music" ? (music.label === "YouTube Music" ? "YouTube Music volume" : "Music volume") : focused?.kind === "pip" ? "Video volume" : focused?.kind === "app" ? "App volume" : soundMenu ? "Volume" : "Level"],
    ...(!soundMenu && mic.state?.muted != null ? [["y", mic.state.muted ? "Unmute" : "Mute"] as Hint] : []),
    ["b", "Back"],
  ];
  useHints(hints, priority);

  const title = soundMenu ? t("Sound") : t("Microphone");
  const levelRow = level != null && <div className="core-audio-menu-level">
    <VolumeSlider value={muted && soundMenu ? 0 : level} label={soundMenu ? t("Volume") : t("Microphone level")} tabIndex={-1}
      onChange={(next) => setLevel(soundMenu ? "volume" : "microphone", next)} />
    <output>{muted ? t("Muted") : `${level}%`}</output>
  </div>;
  const section = (label: string, children: ReactNode) => <><div className="core-audio-menu-section">{label}</div>{children}</>;
  const row = (entry: Row) => {
    const isFocused = focused?.id === entry.id;
    const common = { "data-audio-row": entry.id, onMouseEnter: () => entry.kind !== "mic-app" && setFocus(entry.id) };
    if (entry.kind === "device") {
      const short = shortDeviceName(entry.name);
      return <button key={entry.id} type="button" {...common} className={`core-audio-option${isFocused ? " is-focused" : ""}`}
        aria-pressed={entry.current} onClick={() => { setFocus(entry.id); entry.run(); }}>
        <span className="core-audio-option-text">
          <span className="core-audio-option-name">{short}</span>
          {isFocused && short !== entry.name && <small>{entry.name}</small>}
        </span>
        {entry.current && <svg className="core-audio-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>}
      </button>;
    }
    if (entry.kind === "mute") return <button key={entry.id} type="button" role="switch" aria-checked={entry.on} {...common}
      className={`core-audio-option is-switch${isFocused ? " is-focused" : ""}`} onClick={() => { setFocus(entry.id); entry.run(); }}>
      <span className="core-audio-option-name">{t("Mute microphone")}</span>
      <span aria-hidden="true" className={`switch${entry.on ? " on" : ""}`}><span /></span>
    </button>;
    if (entry.kind === "music") return <div key={entry.id} {...common} className={`core-audio-mix is-music${isFocused ? " is-focused" : ""}`}>
      <span className="core-audio-option-name">{t(music.label)}</span>
      <VolumeSlider value={entry.level} label={t(music.label)} tabIndex={-1}
        onChange={(next) => { setFocus(entry.id); music.set(next); }} />
      <output>{entry.level}</output>
    </div>;
    if (entry.kind === "pip") return <div key={entry.id} {...common} className={`core-audio-mix${isFocused ? " is-focused" : ""}`}>
      <PipMixerLabel title={entry.title} />
      <VolumeSlider value={entry.level} label={t("Player")} tabIndex={-1}
        onChange={(next) => { setFocus(entry.id); pipRow?.set(next); }} />
      <output>{entry.level}</output>
    </div>;
    if (entry.kind === "app") return <div key={entry.id} {...common} className={`core-audio-mix${isFocused ? " is-focused" : ""}`}>
      <MixerLabel game={gameOf(entry.app)} name={appName(entry.app)} />
      <VolumeSlider value={entry.level} label={gameOf(entry.app)?.name ?? appName(entry.app)} tabIndex={-1}
        onChange={(next) => { setFocus(entry.id); mixer.set(entry.app, next); }} />
      <output>{entry.level}</output>
    </div>;
    return <div key={entry.id} className="core-audio-mix is-info">
      <span className="core-audio-option-name">{micAppName(entry.app)}</span>
      <span className="core-audio-muted">{entry.app.active ? t("Listening now") : t("Ready")}</span>
    </div>;
  };
  const devices = rows.filter((entry) => entry.kind === "device");
  const others = rows.filter((entry) => entry.kind !== "device");
  return <>
    <div className="core-audio-menu-scrim" aria-hidden="true" onClick={close} />
    <motion.section className="core-audio-menu" role="dialog" aria-label={title}
      initial={{ y: reduced ? 0 : -10 }} animate={{ y: 0 }} transition={{ duration: reduced ? 0 : SEC.base, ease: CURVE.std }}>
      <header><AsterIcon name={soundMenu ? (muted ? "systemMuted" : "systemVolume") : "micInput"} /><h2>{title}</h2></header>
      <div className="core-audio-menu-body" ref={list}>
        {section(t("Device"), devices.length ? <div className="core-audio-menu-list">{devices.map(row)}</div>
          : <p className="core-audio-muted">{soundMenu ? t("No output found") : t("No microphone found")}</p>)}
        {levelRow && section(soundMenu ? t("Volume") : t("Level"), levelRow)}
        {soundMenu ? section(t("Mixer"), mixer.apps === null ? <p className="core-audio-muted">{t("Reading the apps playing…")}</p>
          : others.length ? <div className="core-audio-menu-list">{others.map(row)}</div> : <p className="core-audio-muted">{t("Nothing is playing right now.")}</p>)
          : section(t("Apps using it"), <div className="core-audio-menu-list">{others.map(row)}
            {!others.some((entry) => entry.kind === "mic-app") && <p className="core-audio-muted">{mic.state ? t("No app is using it right now.") : t("Checking…")}</p>}</div>)}
      </div>
    </motion.section>
  </>;
}
