// Core's Performance widget. 2.0.0 (T15Perf, Vonn's 1.4.0 tour): the card is the overlay's live preview — the
// game's screen with the overlay where it will sit, at its real size — one page per level (FPS only, FPS and graph,
// FPS/CPU/GPU, Full details), turned with the right stick; the level the card is left on is the level shown over
// the game. A, then down: Position (six spots), Look (Glass, OLED, Transparent), Colour, Lossless Scaling and
// OptiScaler for the game in front. Select pins the overlay over the game and takes it off again. Menu opens the
// full page with the Radeon controls Aster's AMD link really offers.
//
// Figures come from Aster's own system monitor (CPU, GPU load, RAM), Windows' counters (video memory,
// src-tauri/src/eternal/performance.rs) and PresentMon (frame rates, presentmon.rs). Temperatures need a driver
// Core doesn't have, so they are left out, never guessed.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LOSSLESS_ICON } from "../lossless/lossless";
import { useLossless } from "../lossless/state";
import { useEternal } from "../settings";
import { COLOURS, COLOUR_NAMES, COLOUR_SWATCH, LEVELS, LEVEL_NAMES, POSITIONS, POSITION_NAMES, STYLES, STYLE_DETAILS, STYLE_NAMES, losslessSummary, optiSummary,
  setOverlayLook, setUpFps, stepOverlay, useFps, useFpsStatus, useLosslessChoice, useOptiChoice, useOverlayLook, type OverlayLook } from "../perf/state";
import { OverlayFigures, type OverlayFrame } from "../perf/Figures";
import "../perf/overlay.css";
import { chooseOverlayLevel, useOverlayChoice, type OverlayLevel } from "../perf/state";
import { overlayShown } from "../perf/overlayRules";
import { Img } from "../../components/Img";
import { Glyph } from "../../components/Glyph";
import { useWidgetPager } from "./pager";
import { LosslessMenu, OptiMenu, losslessRowText, optiRowText, useOptiState } from "../perf/menus";
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { useInput } from "../../input";
import { toast, useStore } from "../../store";
import { useRadeonControls } from "../../components/amdControls";
import { chooseActiveSession } from "../../components/ControlCenterSession";
import type { Hint } from "../../components/Hints";
import { core } from "../coreApi";
import { useLosslessScaling } from "../lossless/state";
import { CorePanel, type PanelRow, type PanelSection } from "./panel";

declare module "../../types" {
  interface AsterSettings {
    /** Core: the Performance readout pinned to Core's header. */
    corePerformancePinned?: boolean;
  }
}

type Sample = { cpu: number | null; gpu: number | null; memory: number; memoryTotal: number };
type VideoMemory = { used: number | null; total: number | null };
type Reading = { cpu: number | null; gpu: number | null; at: number };
type Feed = {
  cpu: number | null; gpu: number | null;
  ram?: { used: number; total: number };
  vram?: VideoMemory;
  /** The last minute, one reading every two seconds. */
  history: Reading[];
  failed: boolean;
};

const HISTORY = 30;
const EVERY = 2000;
const useFeed = create<Feed>(() => ({ cpu: null, gpu: null, history: [], failed: false }));
let watchers = 0;
/** Core 3.4.0 (code check N0340, N1249): watchers drawn in the Control Center, which over a game is a popup window of this
 *  same page: Core's own document is hidden then, while the figures are on screen. Only the pinned header readout, which lives
 *  on Core's page, still waits while the page is hidden. */
let awake = 0;
let timer: number | undefined;
let reading = false;

async function readOnce() {
  if (reading || (document.hidden && awake === 0)) return;
  reading = true;
  try {
    const [sample, vram] = await Promise.all([
      invoke<Sample>("system_monitor_sample", { includeProcesses: false }),
      core<VideoMemory>("performance_video_memory").catch(() => undefined),
    ]);
    const finite = (value: number | null | undefined) => value != null && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
    const cpu = finite(sample.cpu), gpu = finite(sample.gpu);
    useFeed.setState((state) => ({
      cpu, gpu, failed: false, vram,
      ram: sample.memoryTotal > 0 ? { used: sample.memory, total: sample.memoryTotal } : undefined,
      history: [...state.history, { cpu, gpu, at: Date.now() }].slice(-HISTORY),
    }));
  } catch {
    useFeed.setState({ failed: true });
  } finally { reading = false; }
}

/** Reads while something on screen shows the figures (the widget, its page or the pinned readout). `onCorePage`: drawn on
 *  Core's own page (the pinned readout), so it needs no reading while that page is hidden. */
export function usePerformanceFeed(on: boolean, onCorePage = false) {
  useEffect(() => {
    if (!on || !isTauri) return;
    watchers++;
    if (!onCorePage) awake++;
    if (watchers === 1) timer = window.setInterval(() => void readOnce(), EVERY);
    void readOnce();
    return () => {
      watchers--;
      if (!onCorePage) awake--;
      if (!watchers) { window.clearInterval(timer); timer = undefined; }
    };
  }, [on, onCorePage]);
  return useFeed();
}

/** Core 2.3.0: whether the overlay shows, read as the overlay window reads it (the game in front's own level included). */
export const usePerformancePinned = () => useOverlayChoice() !== "off";
/** Core 2.3.0: the same one switch as the Control Center's tiles (overlayRules.ts): off for the game in front too. */
export function togglePerformancePin() {
  const state = useStore.getState();
  const aster = state.settings?.aster;
  const front = state.running.find((entry) => entry.detected)?.id ?? null;
  const shown = overlayShown(aster?.corePerfOverlay, !!aster?.corePerformancePinned, front);
  chooseOverlayLevel(shown.on ? "off" : (LEVELS.includes(shown.level as OverlayLevel) ? shown.level as OverlayLevel : "compact"));
}

const percent = (value: number | null | undefined) => value == null ? "–" : `${Math.round(value)}%`;
const GB = 1024 ** 3;
function memory(used: number | null | undefined, total: number | null | undefined) {
  if (used == null && total == null) return null;
  const size = (bytes: number) => bytes >= 10 * GB ? `${Math.round(bytes / GB)}` : `${Math.round(bytes / GB * 10) / 10}`;
  if (used == null) return t("{size} GB", { size: size(total!) });
  if (total == null) return t("{size} GB", { size: size(used) });
  return t("{used} of {total} GB", { used: Math.round(used / GB * 10) / 10, total: Math.round(total / GB) });
}

function useRunningGame() {
  const running = useStore((s) => s.running);
  const games = useStore((s) => s.games);
  return useMemo(() => chooseActiveSession(running, games), [running, games]);
}

function Trend({ values, label }: { values: (number | null)[]; label: string }) {
  const known = values.map((value, index) => value == null ? null : [index, value] as const).filter((point) => !!point);
  if (known.length < 2) return <span className="core-perf-trend is-empty" aria-hidden="true" />;
  const step = 300 / Math.max(1, HISTORY - 1);
  const offset = (HISTORY - values.length) * step;
  const points = known.map(([index, value]) => `${(offset + index * step).toFixed(1)},${(54 - value * .5).toFixed(1)}`).join(" ");
  return <svg className="core-perf-trend" viewBox="0 0 300 56" preserveAspectRatio="none" role="img" aria-label={label}>
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
  </svg>;
}

function losslessText(state: { running: boolean; scaling: boolean }) {
  return state.scaling ? t("Scaling") : t("Open, not scaling");
}

// ---- 2.0.0 (T15Perf): the card is the overlay's live preview, one page per level ----

/** Which page the opened widget shows: its figures, or a row's settings for the game in front. */
export const usePerfPanel = create<{ panel: "main" | "lossless" | "opti" }>(() => ({ panel: "main" }));

function RowChevron() {
  return <svg className="core-perf-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;
}
const ICON = (path: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>;
const POSITION_ICON = ICON(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="7" cy="8" r="1" fill="currentColor" /><circle cx="17" cy="8" r="1" fill="currentColor" /><circle cx="7" cy="16" r="1" fill="currentColor" /><circle cx="17" cy="16" r="1" fill="currentColor" /></>);
const LOOK_ICON = ICON(<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>);
const COLOUR_ICON = ICON(<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />);
const OPTI_ICON = ICON(<path d="M4 18 10 6l4 8 2-4 4 8" />);

/** The card is entered (A) and holds the focus. */
function entered(anchor: HTMLElement | null) {
  const card = anchor?.closest<HTMLElement>(".cc-widget");
  return !!card && card.classList.contains("is-entered") && card.contains(card.ownerDocument.activeElement);
}

const CHOICES: Record<string, "position" | "style" | "colour"> = { "perf:position": "position", "perf:look": "style", "perf:colour": "colour" };
const LISTS = { position: POSITIONS, style: STYLES, colour: COLOURS } as const;

/** A on a choice row: the next choice, round to the first after the last. */
function nextChoice(kind: "position" | "style" | "colour", look: OverlayLook) {
  const list: readonly string[] = LISTS[kind];
  const current = kind === "style" ? look.style : look[kind];
  setOverlayLook(kind, list[(list.indexOf(current) + 1) % list.length]);
}

/** Frame times for the preview's graph, one a second while the card shows. */
function useFrameHistory(frameMs: number | null | undefined) {
  const [history, setHistory] = useState<number[]>([]);
  useEffect(() => {
    if (frameMs == null) return;
    setHistory((list) => [...list, frameMs].slice(-60));
  }, [frameMs]);
  return history;
}

/** The card on the page of widgets: the game's screen with the overlay where it will sit, at its real size;
 *  the right stick turns its pages (the four levels); A, then down: Position, Look, Colour, Lossless Scaling and
 *  OptiScaler. L1/R1 inside step the look; Select pins the overlay over the game. */
export function PerformancePreview({ active, priority, expand }: { active: boolean; priority: number; expand?: () => void }) {
  const feed = usePerformanceFeed(true);
  const pinned = usePerformancePinned();
  const session = useRunningGame();
  const game = session?.running.detected ? session.game : null;
  const { reading, status } = useFps(true);
  const look = useOverlayLook();
  const lossless = useLossless((state) => state.installed);
  const losslessGames = useEternal("losslessGames");
  const losslessChoice = useLosslessChoice(game?.id);
  const opti = useOptiState(game);
  const optiChoice = useOptiChoice(game?.id);
  const setting = useFpsStatus((state) => state.setting);
  const history = useFrameHistory(reading?.frameMs);
  const anchor = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useWidgetPager("performance", active, (direction) => stepOverlay("level", direction));
  useInput((action, repeat) => {
    if (action === "view") { if (!repeat) togglePerformancePin(); return "silent"; }
    if (!entered(anchor.current)) return false;
    if (action === "lb" || action === "rb") return repeat ? "silent" : stepOverlay("style", action === "lb" ? -1 : 1) ? "silent" : "edge";
    const kind = CHOICES[(anchor.current?.ownerDocument.activeElement as HTMLElement | null)?.dataset?.ccWidgetControl ?? ""];
    if (kind && (action === "left" || action === "right")) return stepOverlay(kind, action === "left" ? -1 : 1) ? "silent" : "edge";
    return false;
  }, priority, active);
  // The rows sit under the preview: the card slides up to the focused one, and back to the top on leaving them.
  useEffect(() => {
    const box = scroller.current;
    if (!box || !active) return;
    const page = box.ownerDocument;
    const follow = () => {
      const focus = page.activeElement as HTMLElement | null;
      if (!focus || !box.contains(focus) || !focus.closest(".core-perf-rows, .core-perf-fps-setup")) { box.scrollTop = 0; return; }
      const top = focus.offsetTop - box.offsetTop, bottom = top + focus.offsetHeight;
      if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight + 8;
      else if (top < box.scrollTop) box.scrollTop = Math.max(0, top - 8);
    };
    page.addEventListener("focusin", follow);
    follow();
    return () => page.removeEventListener("focusin", follow);
  }, [active]);
  if (!isTauri || (feed.failed && feed.cpu == null && feed.gpu == null)) {
    return <div className="cc-widget-state"><p>{t("Performance figures are unavailable")}</p></div>;
  }
  const open = (panel: "lossless" | "opti") => { usePerfPanel.setState({ panel }); expand?.(); };
  const ls = losslessRowText(!!game && losslessGames.includes(game.id), lossless, losslessChoice);
  const op = optiRowText(opti.state, optiChoice);
  const scaling = !!game && losslessGames.includes(game.id);
  const frame: OverlayFrame = {
    level: look.level, style: look.style, position: look.position, colour: look.colour,
    fps: reading?.fps, low: reading?.low, frameMs: reading?.frameMs,
    cpu: feed.cpu, gpu: feed.gpu, ram: feed.ram ? 100 * feed.ram.used / feed.ram.total : null,
    ramUsed: feed.ram?.used, ramTotal: feed.ram?.total, vramUsed: feed.vram?.used, vramTotal: feed.vram?.total,
    history, lossless: scaling ? losslessSummary(losslessChoice) : null, opti: game && opti.state?.installed ? optiSummary(optiChoice) : null,
  };
  const levelAt = LEVELS.indexOf(look.level);
  const art = game?.art.hero ?? [];
  return <div className="core-perf is-20" ref={anchor}>
    <div className="core-perf-scroll" ref={scroller}>
      <div className={`core-perf-screen${art.length ? "" : " is-empty"}`} aria-hidden="true">
        {art.length > 0 && <Img srcs={art} className="core-perf-screen-art" />}
        <OverlayFigures frame={frame} />
      </div>
      <div className="core-perf-level">
        <b>{t(LEVEL_NAMES[look.level])}</b>
        <span className="core-perf-level-count">{t("{n} of {total}", { n: levelAt + 1, total: LEVELS.length })}</span>
        <span className="core-perf-level-hint"><Glyph b="r3" />◀ ▶ {t("level")}</span>
      </div>
      {status && !status.ready && game && <button type="button" className="core-perf-fps-setup" data-cc-widget-control="perf:fps"
        onClick={() => void setUpFps()}>
        {setting ? t("Waiting for Windows…") : t("Show the frame rate: approve once")}
      </button>}
      <div className="core-perf-rows">
        <span className="core-perf-rows-head"><b>{t("Under the preview")}</b><span>{t("For every level")}</span></span>
        <button type="button" className="core-perf-row" data-cc-widget-control="perf:position" onClick={() => nextChoice("position", look)}>
          <span className="core-perf-row-icon">{POSITION_ICON}</span>
          <span className="core-perf-row-copy"><strong>{t("Position")}</strong><small>{t("Six spots on the screen")}</small></span>
          <span className="core-perf-row-state">{t(POSITION_NAMES[look.position])}
            <span className="core-perf-spots" aria-hidden="true">{POSITIONS.map((spot) => <i key={spot} className={spot === look.position ? "is-on" : ""} />)}</span></span>
        </button>
        <button type="button" className="core-perf-row" data-cc-widget-control="perf:look" onClick={() => nextChoice("style", look)}>
          <span className="core-perf-row-icon">{LOOK_ICON}</span>
          <span className="core-perf-row-copy"><strong>{t("Look")}</strong><small>{t(STYLE_DETAILS[look.style])}</small></span>
          <span className="core-perf-row-state">{STYLES.map((style) => <span key={style} className={`core-perf-seg${style === look.style ? " is-on" : ""}`}>{t(STYLE_NAMES[style])}</span>)}</span>
        </button>
        <button type="button" className="core-perf-row" data-cc-widget-control="perf:colour" onClick={() => nextChoice("colour", look)}
          aria-label={`${t("Colour")}: ${t(COLOUR_NAMES[look.colour])}`}>
          <span className="core-perf-row-icon">{COLOUR_ICON}</span>
          <span className="core-perf-row-copy"><strong>{t("Colour")}</strong><small>{t("For the figures")}</small></span>
          <span className="core-perf-row-state">{COLOURS.map((colour) => <span key={colour} className={`core-perf-swatch${colour === look.colour ? " is-on" : ""}`}
            style={{ background: COLOUR_SWATCH[colour] }} />)}</span>
        </button>
        <button type="button" className="core-perf-row" data-cc-widget-control="perf:lossless" disabled={!game} onClick={() => open("lossless")}>
          <span className="core-perf-row-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{LOSSLESS_ICON}</svg></span>
          <span className="core-perf-row-copy"><strong>Lossless Scaling</strong><small>{game ? ls.detail : t("Start a game to set it")}</small></span>
          <span className="core-perf-row-state">{game ? ls.value : ""}<RowChevron /></span>
        </button>
        <button type="button" className="core-perf-row" data-cc-widget-control="perf:opti" disabled={!game} onClick={() => open("opti")}>
          <span className="core-perf-row-icon">{OPTI_ICON}</span>
          <span className="core-perf-row-copy"><strong>OptiScaler</strong><small>{game ? op.detail : t("Start a game to set it")}</small></span>
          <span className="core-perf-row-state">{game ? op.value : ""}<RowChevron /></span>
        </button>
        <span className="core-perf-hint">{t(pinned ? "Select takes the overlay off the game" : "Select pins the overlay over the game")}</span>
      </div>
    </div>
  </div>;
}

/** The focused Performance card's hints: the right stick turns the level, Select pins; inside, L1/R1 the look. */
export function usePerformanceHints(focused: boolean): Hint[] {
  const pinned = usePerformancePinned();
  return focused ? [["r3", "Level", true], ["view", pinned ? "Take off the game" : "Pin over game"]] : [];
}

/** The pinned readout in Core's header: CPU, GPU and RAM, and Lossless Scaling while it scales. */
export function PinnedPerformance() {
  const pinned = usePerformancePinned();
  const feed = usePerformanceFeed(pinned, true);
  const lossless = useLosslessScaling();
  if (!pinned) return null;
  const ram = feed.ram ? Math.round(100 * feed.ram.used / feed.ram.total) : null;
  return <span className="core-perf-pinned" role="status" aria-label={t("Performance")}>
    <span>CPU {percent(feed.cpu)}</span>
    <span>GPU {percent(feed.gpu)}</span>
    {ram != null && <span>RAM {ram}%</span>}
    {lossless.scaling && <span>{t("Scaling")}</span>}
  </span>;
}

const AMD_ROWS = ["amd:chill", "amd:chill_max", "amd:antilag", "amd:afmf"];

/** The opened widget: its figures, or Lossless Scaling's or OptiScaler's settings for the game in front. */
export function PerformancePage({ back, priority }: { back: () => void; priority: number }) {
  const panel = usePerfPanel((state) => state.panel);
  const session = useRunningGame();
  const game = session?.running.detected ? session.game : null;
  useEffect(() => () => usePerfPanel.setState({ panel: "main" }), []);
  if (panel !== "main" && game) {
    const leave = () => { usePerfPanel.setState({ panel: "main" }); back(); };
    return panel === "opti" ? <OptiMenu game={game} back={leave} priority={priority} /> : <LosslessMenu game={game} back={leave} priority={priority} />;
  }
  return <PerformanceFigures back={back} priority={priority} />;
}

function PerformanceFigures({ back, priority }: { back: () => void; priority: number }) {
  const feed = usePerformanceFeed(true);
  const pinned = usePerformancePinned();
  const session = useRunningGame();
  const lossless = useLosslessScaling();
  const radeon = useRadeonControls(true).filter((control) => AMD_ROWS.includes(control.id))
    .sort((a, b) => AMD_ROWS.indexOf(a.id) - AMD_ROWS.indexOf(b.id));
  const now = Date.now() / 1000;
  const minutes = session ? Math.max(0, Math.floor((now - session.running.startedAt) / 60)) : 0;
  const subtitle = session ? (minutes >= 60
    ? t("{game} · running {h} h {m} min", { game: session.game.name, h: Math.floor(minutes / 60), m: minutes % 60 })
    : t("{game} · running {m} min", { game: session.game.name, m: minutes })) : undefined;
  const vram = memory(feed.vram?.used, feed.vram?.total);
  const ram = feed.ram ? memory(feed.ram.used, feed.ram.total) : null;
  const figures: PanelRow[] = [
    { id: "cpu", kind: "info", label: "CPU", valueText: percent(feed.cpu) },
    { id: "gpu", kind: "info", label: "GPU", valueText: percent(feed.gpu) },
    ...(vram ? [{ id: "vram", kind: "info" as const, label: t("Video memory"), valueText: vram }] : []),
    ...(ram ? [{ id: "ram", kind: "info" as const, label: "RAM", valueText: ram }] : []),
    ...(lossless.running ? [{ id: "lossless", kind: "info" as const, label: "Lossless Scaling", valueText: losslessText(lossless) }] : []),
  ];
  const amd: PanelRow[] = radeon.map((control): PanelRow => control.kind === "toggle"
    ? { id: control.id, kind: "toggle", label: control.label, checked: control.value, run: () => control.set(!control.value),
      detail: control.id === "amd:afmf" && lossless.scaling ? t("Leave it off while Lossless Scaling runs") : undefined }
    : { id: control.id, kind: "level", label: control.id === "amd:chill_max" ? t("Chill frame cap") : control.label,
      value: control.value, max: control.scale.max, valueText: control.scale.text(control.value), adjust: control.adjust });
  const sections: PanelSection[] = [
    { id: "now", title: t("Right now"), rows: figures,
      content: <Trend values={feed.history.map((item) => item.gpu)} label={t("GPU load over the last minute")} /> },
    { id: "settings", title: t("Settings"), rows: [
      { id: "pin", kind: "toggle", label: t("Overlay over the game"), detail: t("Select does the same from the widget"), checked: pinned, run: togglePerformancePin },
      ...amd,
      { id: "power", kind: "action", label: t("Power limit"), detail: t("Opens AMD Software"),
        run: () => void core("tool_open", { tool: "amd-software" }).catch(() => toast(t("Could not open AMD Software"), "warn")) },
    ], note: amd.length ? t("Radeon settings apply to every game.") : undefined },
  ];
  return <CorePanel title={t("Performance")} subtitle={subtitle} sections={sections} back={back} priority={priority}
    hints={[["view", pinned ? "Take off the game" : "Pin over game"]]}
    onAction={(action) => { if (action !== "view") return false; togglePerformancePin(); return true; }} />;
}
