// Now Playing's quick settings (Core 2.1.0, board T20Widgets row 3; his 21 Dec notes: "The performance widget is having its
// options moved into this widget instead"). Every one is a value button: it shows what's set and A moves it to the next
// choice (Left and Right step the ones that are a level). Only the UI moved: the overlay (perf_overlay.rs, presentmon.rs),
// OptiScaler and Lossless Scaling keep their engines, and every setting keeps the key the Performance widget used
// (corePerformancePinned, corePerfOverlay, coreOptiGames, coreLosslessChoices, losslessGames).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { reportProblem, settingNotSaved } from "../notices/problem";
import { losslessWhy } from "../lossless/reasons"; // Core 4.0.0 (tour 18)
import type { Game } from "../../types";
import { useRadeonControls } from "../../components/amdControls";
import { core } from "../coreApi";
import { setEternal, useEternal } from "../settings";
import { useLossless } from "../lossless/state";
import { setCoreGameSettings, setGamePrefs, useCoreGameSettings, useGamePref } from "../game/prefs";
import { addOptiScaler, configureOpti, optiLeavesAfterClose, optiNotWritten, removeOptiScalerWhenClosed, useOptiState, writeProfile } from "../perf/menus";
import { frameGenNext, frameGenNow, frameGenSteps, type FrameGenStep } from "../perf/frameGenRules";
import { useFrameLimitLive } from "../perf/frameLimit";
import { isEmulatedGame } from "../../views/libraryView";
import {
  COLOURS, COLOUR_NAMES, LEVEL_NAMES, LOSSLESS_DEFAULT, OPTI_DEFAULT, POSITIONS, POSITION_NAMES, STYLES, STYLE_NAMES,
  chooseOverlayLevel, lastOverlayLevel, saveLosslessChoice, saveOptiChoice, setOverlayLook, useLosslessChoice, useOptiChoice, useOverlayChoice, useOverlayLook,
  type LosslessChoice, type OptiChoice,
} from "../perf/state";
import { gameForProgram } from "../media/mixerApps";
import type { MixerApp } from "./audio";
import { ICONS } from "./xpanel";
import type { SheetRow } from "./options";
import { overlayStep, overlayToggle, type OverlayChoice } from "../perf/overlayRules";
import { useBlackFramesTile } from "../emulation/picture"; // Core 3.1.0 (emulation item 21)
import { applyDirect, refreshLosslessDirect, useLosslessDirect } from "../perf/losslessDirect"; // Core 3.5.0 (drawing 49)
import { FLOW_STEPS, FRAME_STEPS, SCALING_STEPS, directLine, directReady, nextOf, shownFps } from "../perf/losslessDirectRules";
import { addedDelayMs } from "../perf/frameLimitRules";
import { useFps } from "../perf/state";

export type QuickTile = {
  id: string; label: string; value: string; icon: ReactNode; disabled?: boolean; note?: string;
  press: () => void;
  /** Left and Right, for levels. */
  step?: (direction: -1 | 1) => void;
  /** 2.3.0: X on the tile opens its options sheet. */
  options?: boolean;
  /** 2.5.0: nothing to set on this PC or for this game (a dead tile), so it isn't drawn. */
  hidden?: boolean;
  /** Core 3.4.0: the tile's own options sheet (X), when it has one other than the overlay's. */
  sheetRows?: SheetRow[];
  sheetMeta?: string;
  sheetNote?: string;
  /** Core 3.4.0 (board M34Motion4): its value rolls in when it changes. */
  roll?: boolean;
  /** Core 3.4.0 (board M34Motion3): a small line under the value (the frame limit stepping down to leave room). */
  trace?: number[];
};

const cycle = <T,>(list: readonly T[], current: T) => list[(list.indexOf(current) + 1) % list.length];
/** Core 3.0.0 (M6): a tile choice that didn't save says which, with Try again (notices/problem.ts). */
const saveFailed = (thing: string, retry: () => unknown) => (error: unknown) => settingNotSaved(thing, retry, error, "perf");

const LS_NAMES: Record<LosslessChoice["framegen"], string> = { off: "Off", x2: "×2", x3: "×3", x4: "×4", adaptive: "Adaptive" };
/** Core 3.4.0 (board M34Frames): the frame limits the tile steps through (0: off), the same as Game settings' row. */
export const FRAME_LIMITS = [0, 30, 40, 45, 48, 50, 60, 72, 90, 120] as const;
const UPSCALER_NAMES: Record<OptiChoice["upscaler"], string> = { fsr4: "FSR 4", fsr31: "FSR 3.1", xess: "XeSS", dlss: "DLSS" };
const QUALITY_NAMES: Record<OptiChoice["quality"], string> = { native: "Native", quality: "Quality", balanced: "Balanced", performance: "Performance", ultra: "Ultra perf." };
const QUALITIES: OptiChoice["quality"][] = ["native", "quality", "balanced", "performance", "ultra"];
const CONTROL_NAMES = { core: "Core Control", steam: "Steam Input", direct: "Game's own" } as const;
const CONTROL_ORDER = ["core", "steam", "direct"] as const;
const HDR_ORDER = [undefined, "on", "off"] as const;
/** 2.2.0: what Skip launchers can't skip, said wherever the switch is (launch_skip.rs never skips these). */
export const SKIP_NOTE = "Can't skip EA app, Ubisoft Connect, Rockstar or Battle.net: they check you own the game, so they wait under Warp";

/** The game's own sound in the mixer: its rows and their level (read here, since over a game Core's own page is hidden). */
function useGameVolume(game: Game) {
  const games = useStore((state) => state.games);
  const running = useStore((state) => state.running);
  const [rows, setRows] = useState<MixerApp[] | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    let live = true;
    const read = () => {
      if (busy.current) return;
      void core<MixerApp[]>("mixer_apps").then((list) => { if (live && !busy.current) setRows(list); }, () => { if (live) setRows([]); });
    };
    read();
    const timer = window.setInterval(read, 3000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  const mine = (rows ?? []).filter((row) => gameForProgram(row, games, running)?.id === game.id);
  const level = mine.length ? Math.round(Math.max(...mine.map((row) => row.muted ? 0 : row.level))) : null;
  const set = (next: number) => {
    const value = Math.max(0, Math.min(100, Math.round(next)));
    if (!mine.length) return;
    busy.current = true;
    setRows((list) => list?.map((row) => mine.includes(row) ? { ...row, level: value, muted: false } : row) ?? null);
    void Promise.all(mine.map((row) => core("mixer_set", { pids: row.pids, level: value })))
      .catch((error) => reportProblem({ area: "perf", what: t("The game's volume didn't change"), why: t("Windows' mixer didn't take it"),
        action: { label: t("Try again"), run: () => set(value) }, error }))
      .finally(() => { busy.current = false; });
  };
  return { level, set, reading: rows === null };
}

export function useNowPlayingTiles(game: Game): QuickTile[] {
  const choice = useOverlayChoice();
  const lossless = useLossless((state) => state.installed);
  const losslessGames = useEternal("losslessGames");
  const losslessChoice = useLosslessChoice(game.id);
  const opti = useOptiState(game);
  const optiChoice = useOptiChoice(game.id);
  const prefs = useCoreGameSettings(game.id);
  const controlGames = useEternal("controlGames");
  const radeon = useRadeonControls(true);
  const volume = useGameVolume(game);
  const skipLaunchers = useGamePref("skipLaunchers");
  const blackFramesTile = useBlackFramesTile(game); // Core 3.1.0: emulated games in RetroArch, DuckStation (PS2/PS3 trial)
  // Core 3.4.0 (code check N0342, N1250): work on the game's folder in flight, so a second press never starts it again.
  const busy = useRef(new Set<string>());
  const [busyNow, setBusyNow] = useState<string[]>([]);
  const runBusy = (what: string, work: Promise<unknown>) => {
    busy.current.add(what);
    setBusyNow([...busy.current]);
    void work.finally(() => { busy.current.delete(what); setBusyNow([...busy.current]); });
  };
  const framesBusy = busyNow.includes("frames"), upscalingBusy = busyNow.includes("upscaling");
  useStore((store) => store.settings?.aster?.coreOptiAfterClose); // the Upscaling tile follows a waiting removal
  const live = useFrameLimitLive();
  // Core 3.5.0 (drawing 49): Lossless Scaling's direct way (Aster 1.3) first, read for this game.
  const direct = useLosslessDirect((store) => store.status);
  useEffect(() => { void refreshLosslessDirect(game.id); }, [game.id]);
  const directOn = directReady(direct);

  // FPS overlay. 2.3.0: one switch (overlayRules.ts): the tile reads what the overlay really shows, and its Off turns it off
  // for the game in front too. X on the tile opens its options (levels, corner, look, colour). 2.5.0 (his 2.4.0 tour: three
  // flashes over the game to reach Off): A toggles Off and the last level; L2/R2 step the level, and while it's Off they
  // only change the level it comes back at, so nothing flashes over the game.
  const overlay: QuickTile = {
    id: "overlay", label: "FPS overlay", icon: ICONS.gauge, value: t(choice === "off" ? "Off" : LEVEL_NAMES[choice]),
    options: true,
    press: () => chooseOverlayLevel(overlayToggle(choice, lastOverlayLevel())),
    step: (direction) => {
      const next = overlayStep(choice === "off" ? lastOverlayLevel() : choice, direction);
      if (!next) return;
      if (choice === "off") setOverlayLook("level", next); else chooseOverlayLevel(next);
    },
  };

  // Core 3.4.0 (his 3.3.0 tour, item 13; board M34FrameGen): one Frame generation tile for both kinds. A steps through Off,
  // OptiScaler and Lossless Scaling (x2, x3), only what works in this game (frameGenRules.ts): OptiScaler's kind needs DirectX
  // 12 and no anti-cheat, emulated games get Lossless Scaling only. Turning one on turns the other off. OptiScaler's change
  // counts from the next start, so the tile says "After a restart". X opens the settings (Lossless Scaling's menu).
  const state = opti.state;
  const lsOn = losslessGames.includes(game.id);
  const lsMode = lsOn ? losslessChoice.framegen : "off";
  const emulated = isEmulatedGame(game);
  const steps = frameGenSteps({ emulated, dx12: state?.dx12, antiCheat: !!state?.antiCheat, optiSupported: !!state?.supported, losslessInstalled: lossless });
  const now = frameGenNow(optiChoice.framegen, lsOn, losslessChoice.framegen);
  const frameGenValue = framesBusy ? "…" : now === "opti" ? "OptiScaler" : now === "off" ? t("Off") : t(LS_NAMES[now]);
  const frameGen: QuickTile = {
    id: "framegen", label: "Frame generation", icon: ICONS.layers, roll: true, options: lossless, disabled: steps.length < 2 || framesBusy,
    value: steps.length < 2 && now === "off" ? t(lossless ? "Off" : "Not installed") : frameGenValue,
    note: now === "opti" ? t("After a restart") : steps.length < 2 ? t(lossless ? "Nothing works in this game yet" : "Lossless Scaling isn't installed") : undefined,
    press: () => applyFrames(frameGenNext(steps, now)),
  };
  function applyFrames(next: FrameGenStep) {
    {
      if (steps.length < 2 || framesBusy || busy.current.has("frames") || next === now) return;
      const leaveLossless = () => { if (lsOn) void setEternal({ losslessGames: losslessGames.filter((id) => id !== game.id) }); };
      const leaveOpti = (): Promise<unknown> => {
        if (optiChoice.framegen === "off") return Promise.resolve();
        const choice = { ...optiChoice, framegen: "off" as const };
        const save = (): Promise<unknown> => saveOptiChoice(game.id, choice).catch(saveFailed("OptiScaler", () => save()));
        void save();
        return configureOpti(game, choice).catch(optiNotWritten);
      };
      if (next === "off") {
        // Core 3.5.0 (drawing 49): the direct way stops at once and won't start with the game again.
        if (lsOn && directOn) runBusy("frames", applyDirect(game, losslessChoice, false, true).catch(directFailed));
        leaveLossless(); void leaveOpti(); return;
      }
      if (next === "opti") {
        leaveLossless();
        const choice: OptiChoice = { ...OPTI_DEFAULT, ...optiChoice, framegen: state?.gpu.vendor === "intel" ? "xess" : "fsr" };
        const work = state?.installed
          ? (async () => {
            const save = (): Promise<unknown> => saveOptiChoice(game.id, choice).catch(saveFailed("OptiScaler", () => save()));
            await save();
            await configureOpti(game, choice).catch(optiNotWritten);
          })()
          : addOptiScaler(game, { ...choice, upscaler: upscalers[0] }).then((after) => opti.setState(after));
        runBusy("frames", work.catch((error) => reportProblem({ area: "perf", what: t("OptiScaler's frame generation didn't turn on for {game}", { game: game.name }), error })));
        return;
      }
      setLossless({ framegen: next });
    }
  }
  /** Core 3.5.0 (drawing 49): one Lossless Scaling change, live. The direct way where Aster knows this version (it shows at
   *  once); otherwise Core's profile and its shortcut, as in 3.4.0. */
  function setLossless(patch: Partial<LosslessChoice>) {
    const choice: LosslessChoice = { ...LOSSLESS_DEFAULT, ...losslessChoice, ...patch };
    if (!lsOn) void setEternal({ losslessGames: [...losslessGames, game.id] });
    const save = (): Promise<unknown> => saveLosslessChoice(game.id, choice).catch(saveFailed("Lossless Scaling", () => save()));
    void save();
    if (optiChoice.framegen !== "off") { // never both (stopOptiFrames reads the list before this change is saved)
      const opti: OptiChoice = { ...optiChoice, framegen: "off" };
      const keep = (): Promise<unknown> => saveOptiChoice(game.id, opti).catch(saveFailed("OptiScaler", () => keep()));
      void keep();
      void configureOpti(game, opti).catch(optiNotWritten);
    }
    if (directOn) runBusy("frames", applyDirect(game, choice, true, true).catch(directFailed));
    else void writeProfile(game, choice, true);
  }
  function directFailed(error: unknown) {
    reportProblem({ area: "perf", what: t("Lossless Scaling didn't change for {game}", { game: game.name }), why: losslessWhy(error) && t(losslessWhy(error)!), error }); // Core 4.0.0 (tour 18): the real reason
    void refreshLosslessDirect(game.id);
  }

  // X on the tile (drawing 49, A13Frames): the kind (Off, OptiScaler, Lossless Scaling), then Lossless Scaling's frames,
  // flow detail and upscaling, all live; the game's frame rate, what reaches the TV and the added delay; and (board
  // M34Frames) the switch that leaves room for Lossless Scaling. Core's one options sheet draws the drawing's pills as rows.
  const lsChosen = now !== "off" && now !== "opti";
  const fps = useFps(lsChosen);
  const kinds: { id: "off" | "opti" | "ls"; title: string; sub: string }[] = [
    { id: "off", title: t("Off"), sub: t("The game as it is") },
    ...(steps.includes("opti") ? [{ id: "opti" as const, title: "OptiScaler", sub: t("Its own page in Game settings, never with anti-cheat") }] : []),
    ...(lossless ? [{ id: "ls" as const, title: "Lossless Scaling", sub: t("Works on the picture. For any game") }] : []),
  ];
  const lsSaved = losslessChoice.framegen === "off" ? "x2" : losslessChoice.framegen;
  const kindRows: SheetRow[] = kinds.map((kind) => ({
    id: `fg:${kind.id}`, chosen: kind.id === "ls" ? lsChosen : now === kind.id, stay: true, title: kind.title, sub: kind.sub,
    // The same change the tile makes, so the same rules hold (never both kinds).
    press: () => kind.id === "ls" ? (lsChosen ? undefined : steps.includes(lsSaved as FrameGenStep) ? applyFrames(lsSaved as FrameGenStep) : setLossless({ framegen: lsSaved }))
      : applyFrames(kind.id),
  }));
  const lsRows: SheetRow[] = lsChosen ? [
    { id: "fg:frames", icon: ICONS.layers, title: t("Frames"), sub: t("×2, ×3, ×4 or Adaptive"), value: t(LS_NAMES[losslessChoice.framegen]), stay: true,
      press: () => setLossless({ framegen: nextOf(FRAME_STEPS, losslessChoice.framegen) }) },
    { id: "fg:flow", icon: ICONS.spark, title: t("Flow detail"), sub: t("Lower is lighter"), value: `${losslessChoice.flow}%`, stay: true,
      press: () => setLossless({ flow: nextOf(FLOW_STEPS, FLOW_STEPS.includes(losslessChoice.flow) ? losslessChoice.flow : 75) }) },
    { id: "fg:scaling", icon: ICONS.scale, title: t("Upscaling"), sub: t("Lossless Scaling's own, or FSR"),
      value: losslessChoice.scaling === "off" ? t("Off") : losslessChoice.scaling === "ls1" ? "LS1" : "FSR", stay: true,
      press: () => setLossless({ scaling: nextOf(SCALING_STEPS, losslessChoice.scaling) }) },
  ] : [];
  frameGen.sheetRows = [
    ...kindRows,
    ...lsRows,
    ...(lossless ? [{ id: "fg:room", icon: ICONS.cap, title: t("Leave room for Lossless Scaling"), sub: t("Core lowers the frame limit by itself"),
      value: t(prefs.frameRoom ? "On" : "Off"), stay: true,
      press: () => { const save = (): Promise<unknown> => setCoreGameSettings(game.id, { frameRoom: !prefs.frameRoom }).catch(saveFailed("Frame limit", () => save())); void save(); } }] : []),
  ];
  const way = directLine(direct, lossless);
  frameGen.sheetMeta = lsChosen ? `${game.name} · ${t(way.line)}` : game.name;
  const gameFps = fps.reading?.fps ? Math.round(fps.reading.fps) : null;
  const tvFps = shownFps(gameFps, losslessChoice);
  const delay = addedDelayMs(gameFps);
  frameGen.sheetNote = [
    lsChosen && gameFps ? t("The game {game} › On the TV {tv} · Added delay about {ms} ms", { game: gameFps, tv: tvFps ?? gameFps, ms: delay ?? 0 }) : "",
    emulated ? t("Emulated games use Lossless Scaling only.") : !steps.includes("opti") ? t("OptiScaler's kind needs DirectX 12 and no anti-cheat.") : "",
    t("Kept for {game} only", { game: game.name }),
  ].filter(Boolean).join(" ");
  void directOn;

  // Upscaling: OptiScaler in the game's folder, and which upscaler it asks for. Off takes its files out again.
  // Core 3.4.0 (his 3.3.0 tour, item 14): going back to the game's own upscaler waits for the game to close (its file can't
  // leave a running game) and says so once; the tile shows it. Code check N0342 and N1250: a second A while OptiScaler is being
  // added or taken out does nothing; the tile shows "…" meanwhile.
  const upscalers: OptiChoice["upscaler"][] = [...(state?.gpu.fsr4 ? ["fsr4" as const] : []), "fsr31", "xess", ...(state?.gpu.vendor === "nvidia" ? ["dlss" as const] : [])]; // DLSS on Nvidia cards only, as on the other pages
  const optiBlocked = !state || !!state.antiCheat || !state.supported;
  const leaving = optiLeavesAfterClose(game.id);
  const upscaling: QuickTile = {
    id: "upscaling", label: "Upscaling", icon: ICONS.spark, disabled: optiBlocked || upscalingBusy || leaving,
    value: upscalingBusy ? "…" : !state ? "…" : state.antiCheat ? t("Blocked") : !state.supported ? t("Not available")
      : leaving ? t("Game's own") : !state.installed ? t("Off") : `OptiScaler ${UPSCALER_NAMES[optiChoice.upscaler]}`,
    note: state?.antiCheat ? t("Off: {name}", { name: state.antiCheat }) : leaving ? t("When you close the game") : undefined,
    press: () => {
      if (optiBlocked || !state || upscalingBusy || leaving || busy.current.has("upscaling")) return;
      if (!state.installed) {
        const choice = { ...OPTI_DEFAULT, ...optiChoice, upscaler: upscalers[0] };
        const add = (): Promise<unknown> => addOptiScaler(game, choice).then((next) => opti.setState(next), (error) => reportProblem({ area: "perf",
          what: t("OptiScaler wasn't added to {game}", { game: game.name }), action: { label: t("Try again"), run: add }, error }));
        runBusy("upscaling", add());
        return;
      }
      const next = upscalers[upscalers.indexOf(optiChoice.upscaler) + 1];
      if (!next) {
        const remove = (): Promise<unknown> => removeOptiScalerWhenClosed(game).then((after) => { if (after) opti.setState(after); }, (error) => reportProblem({ area: "perf",
          what: t("OptiScaler wasn't taken out of {game}", { game: game.name }), action: { label: t("Try again"), run: remove }, error }));
        runBusy("upscaling", remove());
        return;
      }
      const choice = { ...optiChoice, upscaler: next };
      const save = (): Promise<unknown> => saveOptiChoice(game.id, choice).catch(saveFailed("OptiScaler", () => save()));
      void save();
      void configureOpti(game, choice).catch(optiNotWritten);
    },
  };
  const quality: QuickTile = {
    id: "quality", label: "Upscaling quality", icon: ICONS.scale, disabled: !state?.installed, hidden: !state?.installed,
    value: state?.installed ? t(QUALITY_NAMES[optiChoice.quality]) : "–",
    press: () => {
      if (!state?.installed) return;
      const choice = { ...optiChoice, quality: cycle(QUALITIES, optiChoice.quality) };
      const save = (): Promise<unknown> => saveOptiChoice(game.id, choice).catch(saveFailed("OptiScaler", () => save()));
      void save();
      void configureOpti(game, choice).catch(optiNotWritten);
    },
  };

  const chill = radeon.find((control) => control.id === "amd:chill");
  const chillMax = radeon.find((control) => control.id === "amd:chill_max");
  const capOn = chill?.kind === "toggle" && chill.value;
  // Core 3.4.0 (board M34Frames): the frame limit for this game only, through Radeon Chill with its lowest and highest the
  // same (perf/frameLimit.ts), put back when the game closes. A steps through the limits, Left and Right too. With room for
  // Lossless Scaling on, the tile shows the limit Core is holding now. Shown only where AMD's driver offers Chill.
  const chillOffered = chill?.kind === "toggle" && radeon.some((control) => control.id === "amd:chill_min") && radeon.some((control) => control.id === "amd:chill_max");
  const ownLimit = prefs.frameLimit ?? 0;
  const holding = live.game === game.id ? live.limit : null;
  const setLimit = (fps: number) => {
    const save = (): Promise<unknown> => setCoreGameSettings(game.id, { frameLimit: fps || undefined }).catch(saveFailed("Frame limit", () => save()));
    void save();
  };
  const limit: QuickTile = chillOffered && !live.unavailable ? {
    id: "limit", label: "Frame limit", icon: ICONS.cap, roll: true,
    trace: prefs.frameRoom && live.game === game.id && live.room !== "off" && live.history.length > 1 ? live.history : undefined,
    value: holding ? `${holding}` : ownLimit ? `${ownLimit}` : t("Off"),
    note: prefs.frameRoom && live.game === game.id && live.room !== "off" ? t("Core lowers the limit by itself") : t("For this game only"),
    press: () => setLimit(cycle(FRAME_LIMITS, FRAME_LIMITS.includes(ownLimit as typeof FRAME_LIMITS[number]) ? ownLimit as typeof FRAME_LIMITS[number] : 0)),
    step: (direction) => {
      const at = FRAME_LIMITS.indexOf(ownLimit as typeof FRAME_LIMITS[number]);
      setLimit(FRAME_LIMITS[Math.max(0, Math.min(FRAME_LIMITS.length - 1, (at < 0 ? 0 : at) + direction))]);
    },
  } : { id: "limit", label: "Frame limit", icon: ICONS.cap, value: t("Not yet"), disabled: true, hidden: true,
    note: t("Core can't cap a game's frame rate on this PC yet"), press: () => {} };
  void chillMax; void capOn;

  // HDR while this game runs (Game settings' own choice; it takes effect at the game's next start).
  const hdr: QuickTile = {
    id: "hdr", label: "HDR", icon: ICONS.sun, value: t(prefs.hdr === "on" ? "On" : prefs.hdr === "off" ? "Off" : "As Windows has it"),
    note: t("From the game's next start"),
    press: () => {
      const hdr = cycle(HDR_ORDER, prefs.hdr);
      const save = (): Promise<unknown> => setCoreGameSettings(game.id, { hdr }).catch(saveFailed("HDR", () => save()));
      void save();
    },
  };

  // Core Control: how this game reads the controller (from its next start).
  const mode = controlGames[game.id] ?? "core";
  const control: QuickTile = {
    id: "control", label: "Core Control", icon: ICONS.pad, value: t(CONTROL_NAMES[mode]), note: t("From the game's next start"),
    press: () => void setEternal({ controlGames: { ...controlGames, [game.id]: cycle(CONTROL_ORDER, mode) } }),
  };

  // The game's own volume in the mixer.
  const levels = [100, 75, 50, 25];
  const gameVolume: QuickTile = {
    id: "volume", label: "Game volume", icon: ICONS.speaker, disabled: volume.level == null,
    value: volume.level == null ? (volume.reading ? "…" : t("Silent")) : `${volume.level}%`,
    press: () => { if (volume.level != null) volume.set(levels.find((level) => level < volume.level!) ?? 100); },
    step: (direction) => { if (volume.level != null) volume.set(volume.level + direction * 5); },
  };

  // 2.2.0 (his 2.0.0 and 2.1.0 tours, "In game"): Settings › Library's skip launchers switch, here too (one setting).
  const skip: QuickTile = {
    id: "skip", label: "Skip launchers", icon: ICONS.skip, value: t(skipLaunchers ? "On" : "Off"), note: t(SKIP_NOTE),
    press: () => {
      const next = !skipLaunchers;
      const save = (): Promise<unknown> => setGamePrefs({ skipLaunchers: next }).catch(saveFailed("Skip launchers", () => save()));
      void save();
    },
  };

  // 2.3.0 (T22QuickResume): nine tiles, 3 × 3, that fit; the overlay's corner, look and colour moved into its X sheet.
  // 2.5.0 (his 2.4.0 tour, own review): a tile that can only say "Not yet" or a dash is left out and the grid closes up:
  // Upscaling quality only while OptiScaler is in the game's folder, Frame-rate limit only where Radeon Chill is offered.
  // Core 3.1.0 (item 21): an emulated game's Black frames tile sits where Upscaling sits for PC games; only one of black frames
  // and frame generation runs, so each tile says so while the other is on.
  const blackFrames: QuickTile | null = blackFramesTile && { ...blackFramesTile, icon: ICONS.tv };
  if (blackFramesTile?.on && lsMode === "off") frameGen.note = t("Black frames are on for this game; frame generation turns them off");
  return shownTiles([overlay, frameGen, blackFrames ?? upscaling, quality, limit, hdr, control, gameVolume, skip]);
}

/** The tiles worth showing: those that can only say "Not yet" or a dash are left out (their `hidden`). */
export const shownTiles = (tiles: QuickTile[]) => tiles.filter((tile) => !tile.hidden);

/** The FPS overlay's options (X on its tile, T22QuickResume): the levels as a list where moving only moves the focus and
 *  A picks one, so a trip past Full to Off never turns it back on; then Corner, Look and Colour. */
export function useOverlaySheetRows(): SheetRow[] {
  const choice = useOverlayChoice();
  const look = useOverlayLook();
  const levels: { level: OverlayChoice; title: string; sub: string }[] = [
    { level: "off", title: "Off", sub: "Nothing on screen" },
    { level: "fps", title: "FPS only", sub: "One small number" },
    { level: "graph", title: "FPS and frame time", sub: "With a frame-time line" },
    ...(choice === "compact" ? [{ level: "compact" as const, title: "FPS, CPU and GPU", sub: "Two figures more" }] : []),
    { level: "full", title: "Full", sub: "CPU, GPU, memory and frame time" },
  ];
  return [
    ...levels.map((row): SheetRow => ({ id: `level:${row.level}`, title: t(row.title), sub: t(row.sub), chosen: row.level === choice,
      press: () => { if (row.level !== choice) chooseOverlayLevel(row.level); } })),
    { id: "corner", title: t("Corner"), icon: ICONS.corner, value: t(POSITION_NAMES[look.position]), press: () => setOverlayLook("position", cycle(POSITIONS, look.position)) },
    { id: "look", title: t("Look"), icon: ICONS.eye, value: t(STYLE_NAMES[look.style]), press: () => setOverlayLook("style", cycle(STYLES, look.style)) },
    { id: "colour", title: t("Colour"), icon: ICONS.palette, value: t(COLOUR_NAMES[look.colour]), press: () => setOverlayLook("colour", cycle(COLOURS, look.colour)) },
  ];
}
