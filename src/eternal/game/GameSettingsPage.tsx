// Core 1.4.0: one Game settings page for every game (board T13GameSettings, signed off 20 Dec), from Options ›
// Game settings. Before, only some ROMs had a page and PC games had a few scattered rows.
// Performance: Lossless Scaling (Core's existing per-game switch), OptiScaler, frame limit, HDR and the performance
// overlay; Launch: launch options (Aster's own) and skipping a launcher that is only a menu; Controls: Steam's
// controller layout for the game; Emulator (ROMs only): Aster's emulation pages for this game.
// Aster's own pages are used as they are (PanelList in the game's workspace), so the page looks like Properties.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../../api";
import { gameLaunchOptionsAvailable } from "../../asterApi";
import { patchAster } from "../../aster";
import { EmulatedGameSettings } from "../../components/EmulatedGameSettings";
import { EmulatorNativeSettings } from "../../components/EmulatorNativeSettings";
import { PanelList, PanelRowAction, type PanelRow } from "../../components/PanelList";
import { TextPrompt } from "../../components/TextPrompt";
import { errorText, t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { isEmulatedGame } from "../../views/libraryView";
import { core } from "../coreApi";
import { useLosslessProperty } from "../lossless/lossless";
import { isSteamUtility } from "../utilities";
import { addOptiScaler, configureOpti, optiNotWritten, optiRowText, removeOptiScaler, useOptiState } from "../perf/menus";
import { OPTI_DEFAULT, saveGameOverlay, saveOptiChoice, useGameOverlay, useOptiChoice, type GameOverlay, type OptiChoice } from "../perf/state";
import { SettingsPopup } from "../../components/SettingsPopup";
import { setCoreGameSettings, useCoreGameSettings, useGamePref, type CoreGameSettings } from "./prefs";
import { openCoreGamePage } from "./pages";
import { settingNotSaved } from "../notices/problem";
import { useMouseOpensRow } from "../mouse/opens"; // Core 3.3.0
import { useHardcoreRows } from "../emulation/emuFixes"; // Core 3.0.0
import { useGameFileRows } from "./fileRows";
import { useVisionAndPowerRows } from "../vision/rows"; // Core 3.5.0 (drawing 50)
import { FourKPage } from "../perf/FourKPage"; // Core 3.4.0 (board M34FourK) // Core 3.3.0 (T25GameSettings): Files, In your Library, How it starts

const toggle = (on: boolean) => <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>;

// OptiScaler: the upscaler and quality, written to the Control Center's own choice for the game (it applies them).
const UPSCALERS: [OptiChoice["upscaler"], string][] = [["fsr4", "FSR 4"], ["fsr31", "FSR 3.1"], ["xess", "XeSS"], ["dlss", "DLSS"]];
const QUALITIES: [OptiChoice["quality"], string][] = [["quality", "Quality"], ["balanced", "Balanced"], ["performance", "Performance"]];
const FRAME_LIMITS = [0, 30, 40, 45, 48, 50, 60, 72, 90, 120] as const; // Core 3.4.0: the same steps as the Control Center tile
const HDR = [["default", "As Windows has it"], ["on", "On"], ["off", "Off"]] as const;
const OVERLAY = [["default", "As the widget has it"], ["off", "Off"], ["fps", "FPS only"], ["graph", "FPS and graph"], ["compact", "FPS, CPU and GPU"], ["full", "Full details"]] as const; // Core 2.0.0: the overlay's four levels
const LAUNCH_MAX = 2048;

/** What Core knows about skipping this game's launcher (src-tauri/src/eternal/launch_skip.rs). */
type LauncherSkip = { known: boolean; how?: string };

export function GameSettingsPage({ game, onClose }: { game: Game; onClose: () => void }) {
  const live = useStore((state) => state.games.find((entry) => entry.id === game.id)) ?? game;
  const saved = useCoreGameSettings(live.id);
  const skipAll = useGamePref("skipLaunchers");
  const rom = isEmulatedGame(live);
  const steamAppId = live.source === "steam" ? live.steamAppId ?? Number(live.sourceId) : 0;
  const pc = !rom && live.kind !== "app" && !live.site && !isSteamUtility(live);
  const [popin, setPopin] = useState<"launch" | "emulation" | "emulator" | "opti" | "fourk" | null>(null);
  // Core 2.0.0: "Launch through…" (LauncherOverridePage.tsx) — the program the game starts through.
  const [launchThrough, setLaunchThrough] = useState<{ program: string; exists: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    if (!pc || !isTauri) { setLaunchThrough(null); return; }
    void core<{ program: string; exists: boolean }>("launcher_override_get", { id: live.id })
      .then((value) => { if (active) setLaunchThrough(value.program ? { program: value.program, exists: value.exists } : null); }, () => {});
    return () => { active = false; };
  }, [live.id, pc]);
  const [launchAvailable, setLaunchAvailable] = useState(false);
  const [skip, setSkip] = useState<LauncherSkip>({ known: false });
  const [ownEmulatorSettings, setOwnEmulatorSettings] = useState(false);
  const launchOptions = useStore((state) => state.settings?.aster?.gameLaunchOptions?.[live.id] ?? "");
  const lossless = useLosslessProperty(live, pc && live.installed);
  // OptiScaler and the overlay: the Control Center's settings for this game (src/eternal/perf), one place for both.
  const opti = useOptiState(pc && live.installed ? live : null);
  const optiChoice = useOptiChoice(live.id);
  const [optiBusy, setOptiBusy] = useState(false);
  const overlay = useGameOverlay(live.id);
  const fourK = useStore((state) => state.settings?.aster?.coreFourK?.[live.id]); // Core 3.4.0
  const inLibrary = useStore((state) => state.games.some((entry) => entry.id === game.id));
  const own = useGameFileRows(live, pc, inLibrary); // Core 3.3.0
  const hardcore = useHardcoreRows(live, rom && live.installed); // Core 3.0.0: hardcore achievements, one switch per game

  const mouseOpens = useMouseOpensRow(live, pc && live.installed); // Core 3.3.0: the controller as a mouse, per game
  const visionPower = useVisionAndPowerRows(live, pc); // Core 3.5.0 (drawing 50): Windows power mode, Aster Vision

  useEffect(() => {
    let active = true;
    if (pc) void gameLaunchOptionsAvailable(live).then((value) => { if (active) setLaunchAvailable(value); }, () => {});
    if (pc && isTauri) void core<LauncherSkip>("launch_skip_known", { id: live.id }).then((value) => { if (active) setSkip(value); }, () => {});
    if (rom && isTauri) void invoke("emulator_game_settings", { game: live.id }).then(() => { if (active) setOwnEmulatorSettings(true); }, () => {});
    return () => { active = false; };
  }, [live.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const optiRun = async (work: () => Promise<unknown>) => {
    if (optiBusy) return;
    setOptiBusy(true);
    try { await work(); } catch (error) { toast(errorText(error), "warn"); }
    finally { setOptiBusy(false); opti.refresh(); }
  };
  const chooseOpti = (id: string) => {
    if (id === "off") return void optiRun(() => removeOptiScaler(live));
    const [upscaler, quality] = id.split(":") as [OptiChoice["upscaler"], OptiChoice["quality"]];
    const next: OptiChoice = { ...OPTI_DEFAULT, ...optiChoice, upscaler, quality };
    const save = (): Promise<unknown> => saveOptiChoice(live.id, next).catch((error) => settingNotSaved(t("OptiScaler"), save, error, "game"));
    void save();
    void configureOpti(live, next).catch(optiNotWritten);
  };
  const optiRow = (): PanelRow[] => {
    const state = opti.state;
    if (!pc || !live.installed) return [];
    const line = optiRowText(state, optiChoice);
    if (!state || state.antiCheat || !state.supported) return [{ id: "optiscaler", label: t("OptiScaler"), detail: line.detail, value: line.value, disabled: true }];
    if (!state.installed) return [{ id: "optiscaler", label: t("OptiScaler"), detail: line.detail, value: optiBusy ? t("Adding…") : t("Off"),
      run: () => setPopin("opti") }];
    const gpu = state.gpu;
    const upscalers = UPSCALERS.filter(([id]) => id === "fsr4" ? gpu.fsr4 : id === "dlss" ? gpu.vendor === "nvidia" : true);
    const current = `${optiChoice.upscaler}:${optiChoice.quality}`;
    const options = [{ id: "off", label: t("Off") }, ...upscalers.flatMap(([upscaler, name]) => QUALITIES.map(([quality, label]) =>
      ({ id: `${upscaler}:${quality}`, label: `${name} · ${t(label)}` })))];
    if (!options.some((option) => option.id === current)) options.push({ id: current, label: line.detail.split(" · ").slice(0, 2).join(" · ") });
    return [{ id: "optiscaler", label: t("OptiScaler"), detail: t("Upscaler and quality · applies when the game next starts"),
      choice: { value: current, options, onSelect: chooseOpti } }];
  };
  const change = (patch: Partial<CoreGameSettings>) => void setCoreGameSettings(live.id, patch).catch((error) => toast(errorText(error), "warn"));
  const saveLaunchOptions = async (value: string | null) => {
    setPopin(null);
    if (value === null) return;
    const options = value.trim();
    if (options === launchOptions) return;
    if (options.length > LAUNCH_MAX || /[\x00-\x1F\x7F-\x9F]/.test(options)) return toast(t("Invalid launch options"), "warn");
    const next = { ...useStore.getState().settings?.aster?.gameLaunchOptions };
    if (options) next[live.id] = options; else delete next[live.id];
    try { await patchAster({ gameLaunchOptions: next }); }
    catch (error) { toast(t("Couldn't save launch options: {error}", { error: errorText(error) }), "warn"); }
  };

  const performance: PanelRow[] = [
    ...lossless.map((item): PanelRow => ({ id: "lossless", label: t("Lossless Scaling"), detail: t("Frame generation for this game"),
      checked: item.checked, value: toggle(item.checked), run: item.run })),
    ...optiRow(),
    // Core 3.4.0 (board M34Frames): the row starts working, through Radeon Chill while the game runs (perf/frameLimit.ts), and
    // room for Lossless Scaling sits under it.
    ...(pc ? [{
      id: "frame-limit", label: t("Frame limit"), detail: t("For this game only · through the graphics driver, put back when it closes"),
      choice: { value: String(saved.frameLimit ?? 0), options: FRAME_LIMITS.map((fps) => ({ id: String(fps), label: fps ? t("{n} fps", { n: fps }) : t("No limit") })),
        onSelect: (id: string) => change({ frameLimit: Number(id) || undefined }) },
    }, {
      id: "frame-room", label: t("Room for Lossless Scaling"), detail: t("Only while it runs · Core lowers the limit by itself"),
      checked: !!saved.frameRoom, value: toggle(!!saved.frameRoom), run: () => change({ frameRoom: saved.frameRoom ? undefined : true }),
    }] satisfies PanelRow[] : []),
    // Core 3.4.0 (board M34FourK): 4K 120, one switch for each game, on its own page.
    ...(pc && live.installed ? [{
      id: "four-k", label: t("4K 120"), detail: fourK ? t("On · {how}", { how: fourK.plan.smoothness === "opti" && !fourK.stepped ? "OptiScaler" : "Lossless Scaling" })
        : t("Sharp 4K at 120, Core picks the way for this game"), value: t(fourK ? "On" : "Off"), run: () => setPopin("fourk"),
    }] satisfies PanelRow[] : []),
    {
      id: "hdr", label: t("HDR"), detail: t("Windows HDR while this game runs"),
      choice: { value: saved.hdr ?? "default", options: HDR.map(([id, label]) => ({ id, label: t(label) })),
        onSelect: (id) => change({ hdr: id === "on" || id === "off" ? id : undefined }) },
    },
    {
      id: "overlay", label: t("Performance overlay"), detail: t("Off, or one of the overlay's four levels"),
      choice: { value: overlay ?? "default", options: OVERLAY.map(([id, label]) => ({ id, label: t(label) })),
        onSelect: (id) => {
          const save = (): Promise<unknown> => saveGameOverlay(live.id, id === "default" ? undefined : id as GameOverlay)
            .catch((error) => settingNotSaved(t("the performance overlay"), save, error, "game"));
          void save();
        } },
    },
    ...visionPower.rows,
  ];
  const launch: PanelRow[] = [
    ...(pc ? own.start : []),
    ...own.program,
    ...(pc && launchAvailable ? [{ id: "launch-options", label: t("Launch options"), detail: t("Added to the game's command line"),
      value: launchOptions || t("None"), run: () => setPopin("launch") }] : []),
    ...(pc ? [{
      id: "launch-through", label: t("Launch through…"),
      detail: launchThrough
        ? (launchThrough.exists ? t("Starts through the program you chose. The game's own location is added as its last argument") : t("The program is missing — choose it again, or remove it"))
        : t("Another program starts this game for you, such as a mod manager"),
      value: launchThrough ? (launchThrough.exists ? launchThrough.program.split(/[\\/]/).filter(Boolean).slice(-1)[0] : t("Missing")) : undefined,
      run: () => openCoreGamePage("launch-through", live),
    }] : []),
    ...(pc && skip.known ? [{
      id: "skip-launcher", label: t("Skip the launcher when possible"),
      detail: skipAll ? t("Goes straight to the game where its launcher allows it") : t("Off for every game in Settings › Library"),
      disabled: !skipAll, checked: skipAll && saved.skipLauncher !== false, value: toggle(skipAll && saved.skipLauncher !== false),
      run: () => change({ skipLauncher: saved.skipLauncher === false ? undefined : false }),
    }] : []),
  ];
  const controls: PanelRow[] = [...mouseOpens, ...(steamAppId > 0 && !rom ? [{
    id: "controller-layout", label: t("Controller layout"), detail: t("Steam's layout for this game"),
    value: <PanelRowAction label={t("Open Steam Input")} />,
    run: () => void core("steam_controller_layout", { appid: steamAppId }).catch((error) => toast(errorText(error), "warn")),
  }] : [])];
  const emulator: PanelRow[] = rom && live.installed ? [
    { id: "emulation", label: t("Emulator and ROM file"), detail: t("Which emulator runs this game, and its file"), run: () => setPopin("emulation") },
    ...(ownEmulatorSettings ? [{ id: "emulator", label: t("Emulator settings"), detail: t("The emulator's own settings, for this game alone"), run: () => setPopin("emulator") }] : []),
    ...hardcore,
  ] : [];
  const section = (title: string, rows: PanelRow[]) => rows.map((row, index) => index === 0 ? { ...row, sectionTitle: title } : row);
  const rows = [...section(t("Performance"), performance), ...section(t("Launch"), launch), ...section(t("Controls"), controls), ...section(t("Emulator"), emulator),
    ...section(t("Files"), own.files), ...section(t("In your Library"), own.library)];

  if (popin === "emulation") return <EmulatedGameSettings game={live} onClose={() => setPopin(null)} />;
  if (popin === "fourk") return <FourKPage game={live} opti={opti.state} onClose={() => setPopin(null)} />;
  if (popin === "emulator") return <EmulatorNativeSettings game={{ id: live.id, name: live.name }} onClose={() => setPopin(null)} />;
  return <>
    <PanelList game={live} title={t("Game settings")} rows={rows} active={!popin && !own.open && !visionPower.asking} themedScroll onClose={onClose} />
    {own.popin}
    {visionPower.popup}
    {popin === "opti" && <SettingsPopup label={t("Add OptiScaler to {game}?", { game: live.name })} heading={t("Add OptiScaler to {game}?", { game: live.name })}
      intro={t("Core gets OptiScaler's latest release from its official page and puts its files in {game}'s folder. Turn it off and they're taken out again, with {game}'s own files left as they were.", { game: live.name })}
      initialId="add" onClose={() => setPopin(null)} rows={[
        { id: "add", label: t("Add OptiScaler"), detail: t("No anti-cheat found"), run: () => { setPopin(null); void optiRun(async () => opti.setState(await addOptiScaler(live, optiChoice))); } },
        { id: "not-now", label: t("Not now"), run: () => setPopin(null) },
      ]} />}
    {popin === "launch" && <TextPrompt title={t("Launch options")} initial={launchOptions} hint={t("Example: -windowed")}
      maxLength={LAUNCH_MAX} onDone={(value) => void saveLaunchOptions(value)} />}
  </>;
}
