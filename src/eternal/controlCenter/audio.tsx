// Core's Audio widget (approved 19 Dec, Audio.dc.html): one widget for what was spread over several
// Quick settings pins: the output, its volume, the microphone, and a mixer with each app's own level.
// Devices show short names ("LG TV", "Steam mic"); the opened view keeps each full name under it.
import { useEffect, useRef, useState } from "react";
import { patchAster } from "../../aster";
import { errorText, t } from "../../i18n";
import { useInput } from "../../input";
import { saveSettings, toast, useStore } from "../../store";
import { AsterIcon } from "../../components/AsterIcon";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { core } from "../coreApi";
import { shortDeviceName } from "./audioNames";
import { useMusicPlayerVolume } from "../music/playerVolume";
import { CorePanel, type PanelRow } from "./panel";
import { useMixerGames, usePipMixerRow } from "../media/mixerApps"; // 2.0.0 (media): games by name, the Player row
import { Img } from "../../components/Img";
import { useAfterOpen } from "./openSteps"; // Core 4.0.0 (tour 26): first reads after the open motion

const STEP = 2;

export type MixerApp = { pids: number[]; name: string; core: boolean; level: number; muted: boolean; /** 2.0.0 */ path?: string | null };

/** Program file names people know by another name. */
const PROGRAM_NAMES: Record<string, string> = {
  msedge: "Microsoft Edge", chrome: "Google Chrome", firefox: "Firefox", steamwebhelper: "Steam", steam: "Steam",
  discord: "Discord", spotify: "Spotify", vlc: "VLC", obs64: "OBS Studio", wallpaper64: "Wallpaper Engine",
  wallpaper32: "Wallpaper Engine", losslessscaling: "Lossless Scaling", retroarch: "RetroArch",
};
export const appName = (app: MixerApp) => app.core ? "Core" : PROGRAM_NAMES[app.name.toLowerCase()] ?? app.name;

function currentName(list: { id: string; name: string }[] | undefined, id: string | null | undefined) {
  return list?.find((device) => device.id === id)?.name ?? "";
}

/** The card on the page of widgets: output, volume (Left and Right once inside), microphone. */
export function SoundPreview({ device, active, priority, expand }: {
  device: QuickDevice; active: boolean; priority: number; expand: () => void;
}) {
  const { quick, audio, setLevel } = device;
  const volumeButton = useRef<HTMLButtonElement>(null);
  const output = currentName(audio?.outputs, audio?.currentOutput);
  const input = currentName(audio?.inputs, audio?.currentInput);
  const volume = quick?.volume;
  useInput((action) => {
    if (action !== "left" && action !== "right") return false;
    if (volumeButton.current?.ownerDocument.activeElement !== volumeButton.current || volume == null) return false;
    setLevel("volume", action === "left" ? -STEP : STEP, true);
    return "silent";
  }, priority, active);
  return <div className="core-audio">
    <div className="core-audio-device">
      <AsterIcon name="audioOutput" />
      <span><strong title={output}>{output ? shortDeviceName(output) : t("No output")}</strong><small>{t("Output")}</small></span>
    </div>
    <button type="button" ref={volumeButton} className="core-audio-volume" data-cc-widget-control="sound:volume" disabled={volume == null}
      aria-label={t("Output volume {level}", { level: volume ?? 0 })} onClick={expand}>
      <AsterIcon name={quick?.muted ? "systemMuted" : "systemVolume"} />
      <span className="core-level" aria-hidden="true"><i style={{ width: `${volume ?? 0}%` }} /></span>
      <output>{volume == null ? "–" : `${volume}%`}</output>
    </button>
    {input && <div className="core-audio-device is-small">
      <AsterIcon name="micInput" />
      <span><strong title={input}>{shortDeviceName(input)}</strong>
        <small>{audio?.microphone == null ? t("Microphone") : t("Microphone · {level}%", { level: audio.microphone })}</small></span>
    </div>}
    <button type="button" className="core-audio-more" data-cc-widget-control="sound:mixer" onClick={expand}>{t("Mixer")}</button>
  </div>;
}

export function useMixer(on: boolean) {
  const [apps, setApps] = useState<MixerApp[] | null>(null);
  const drafts = useRef(new Map<string, number>());
  const writing = useRef(false);
  const queued = useRef(new Map<string, { pids: number[]; level: number }>());
  const settled = useAfterOpen(); // 4.0.0 (tour 26)
  useEffect(() => {
    if (!on || !settled) return;
    let live = true;
    const read = () => {
      if (writing.current || document.hidden) return;
      void core<MixerApp[]>("mixer_apps").then((list) => { if (live && !writing.current) setApps(list); }, () => { if (live) setApps([]); });
    };
    read();
    const timer = window.setInterval(read, 3000);
    return () => { live = false; window.clearInterval(timer); };
  }, [on, settled]);
  const flush = async () => {
    if (writing.current) return;
    writing.current = true;
    try {
      while (queued.current.size) {
        const [key, change] = queued.current.entries().next().value!;
        queued.current.delete(key);
        await core("mixer_set", change).catch((error) => toast(errorText(error), "warn"));
        if (!queued.current.has(key)) drafts.current.delete(key);
      }
    } finally { writing.current = false; }
  };
  const set = (app: MixerApp, level: number) => {
    const key = app.core ? "core" : app.name;
    drafts.current.set(key, level);
    queued.current.set(key, { pids: app.pids, level });
    setApps((list) => list?.map((item) => item === app || (item.core === app.core && item.name === app.name) ? { ...item, level, muted: false } : item) ?? null);
    void flush();
  };
  return { apps, set };
}

/** The opened widget: outputs and microphones, the volume and Core's own sounds, and the mixer. */
export function SoundPage({ device, back, priority }: { device: QuickDevice; back: () => void; priority: number }) {
  const settings = useStore((state) => state.settings);
  const music = settings?.aster?.interfaceMusic;
  const { quick, audio, setLevel, selectAudio } = device;
  const mixer = useMixer(true);
  const player = useMusicPlayerVolume(true); // 1.4.0: the player's own volume, first in the mixer
  const deviceRows = (kind: "output" | "input"): PanelRow[] => (kind === "output" ? audio?.outputs : audio?.inputs ?? [])?.map((entry) => {
    const current = entry.id === (kind === "output" ? audio?.currentOutput : audio?.currentInput);
    const short = shortDeviceName(entry.name);
    return { id: `${kind}:${entry.id}`, kind: "action", label: short, detail: short === entry.name ? undefined : entry.name, focusDetail: true,
      current, run: () => selectAudio(kind, entry.id) };
  }) ?? [];
  const output = currentName(audio?.outputs, audio?.currentOutput);
  const commit = (pending: Promise<void>) => void pending.catch((error) => toast(errorText(error), "warn"));
  const volumeRows: PanelRow[] = [
    ...(quick?.volume != null ? [{ id: "volume", kind: "level" as const, label: t("Volume"), hint: "Volume",
      detail: output ? shortDeviceName(output) : undefined, value: quick.volume, max: 100, valueText: `${quick.volume}`,
      adjust: (direction: -1 | 1) => setLevel("volume", direction * STEP, true) }] : []),
    ...(audio?.microphone != null ? [{ id: "microphone", kind: "level" as const, label: t("Microphone level"), hint: "Volume",
      value: audio.microphone, max: 100, valueText: `${audio.microphone}`,
      adjust: (direction: -1 | 1) => setLevel("microphone", direction * STEP, true) }] : []),
    { id: "sounds", kind: "toggle", label: t("Core sounds"), checked: !!settings?.sounds,
      run: () => commit(saveSettings({ sounds: !settings?.sounds })) },
    { id: "music", kind: "toggle", label: t("Game music in menus"), checked: music?.enabled !== false,
      run: () => commit(patchAster({ interfaceMusic: { ...music, enabled: music?.enabled === false } })) },
  ];
  const musicRows: PanelRow[] = player.level == null ? [] : [{ id: "music", kind: "level", label: t("Music"), hint: "Volume",
    detail: player.source === "youtubeMusic" ? "YouTube Music" : t("On this PC"), value: player.level, max: 100, valueText: `${player.level}`,
    adjust: (direction: -1 | 1) => player.set((player.level ?? 0) + direction * STEP) }];
  // 2.0.0 (T15Pip): games by name and icon first, then picture in picture's Player row, Music, the other apps, Core.
  const gameOf = useMixerGames();
  const pipRow = usePipMixerRow();
  const appRows = (mixer.apps ?? []).map((app) => {
    const level = app.muted ? 0 : app.level;
    const game = gameOf(app);
    const icon = game ? (game.art.icon.length ? game.art.icon : game.art.cover) : null;
    const row: PanelRow = { id: `app:${app.core ? "core" : app.name}`, kind: "level", label: game?.name ?? appName(app), hint: "Volume",
      value: level, max: 100, valueText: `${level}`, leading: icon ? <span className="core-mix-icon"><Img srcs={icon} /></span> : undefined,
      adjust: (direction) => mixer.set(app, Math.max(0, Math.min(100, level + direction * STEP))) };
    return { row, game: !!game, core: app.core };
  });
  const pipRows: PanelRow[] = pipRow ? [{ id: "pip", kind: "level", label: t("Player"), detail: pipRow.title || undefined, hint: "Volume",
    value: pipRow.level, max: 100, valueText: `${pipRow.level}`, adjust: (direction: -1 | 1) => pipRow.set(pipRow.level + direction * STEP) }] : [];
  const mixerRows: PanelRow[] = [...appRows.filter((entry) => entry.game).map((entry) => entry.row), ...pipRows, ...musicRows,
    ...appRows.filter((entry) => !entry.game && !entry.core).map((entry) => entry.row), ...appRows.filter((entry) => entry.core).map((entry) => entry.row)];
  return <CorePanel title={t("Audio")} back={back} priority={priority} sections={[
    { id: "devices", title: t("Output"), rows: [...deviceRows("output"),
      ...(audio?.inputs?.length ? [{ id: "mic-heading", kind: "info" as const, label: t("Microphone") }] : []), ...deviceRows("input")] },
    { id: "volume", title: t("Volume"), rows: volumeRows },
    { id: "mixer", title: t("Mixer"), rows: mixerRows,
      note: mixer.apps === null ? t("Reading the apps playing…") : appRows.length || pipRows.length ? undefined : t("No app is playing sound right now.") },
  ]} />;
}
