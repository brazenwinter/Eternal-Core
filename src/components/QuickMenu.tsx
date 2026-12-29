import { useWidgetAvailability } from "../widgetAvailability";
import { ease, screenEntryDuration } from "../motion";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type WheelEvent } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion, type Variants } from "motion/react";
import { createPortal } from "react-dom";
import { beginGuideExit } from "../asterApi";
import { closePanelOverlay, completeControlCenterWindowClose, requestControlCenterWindowClose, trackControlCenterSurface } from "../controlCenterWindow";
import { traceControlCenterFrames } from "../controlCenterTrace";
import { api, dismissNativeCurtain } from "../api";
import { requestShellPowerAction } from "../shellPower";
import { canQuitAster, useRuntimeMode } from "../runtimeMode";
import { closeMusicStage } from "../music";
import { patchAster, visibleWidgets } from "../aster";
import { Activities } from "./Activities";
import { chooseActiveSession } from "./ControlCenterSession";
import { isToolId, useCloseReasonLog } from "../eternal/utilities"; // Core: one rule for tools
import { DiscordScenePrimer, CENTER_PRIORITY, WidgetPageContent, WidgetPreview, WIDGET_TITLES } from "./ControlCenterWidgets";
import { nextMusicControl } from "./ControlCenterMusic";
import "../control-center.css";
import { errorText, t } from "../i18n";
import { FirstVisitGuide, useFirstVisit, useGuidePending, type GuideStep } from "./FirstVisitGuide";
import { useInput, useInputDevice, useRightStick, type Action } from "../input";
import { closeRunning, closeYouTubeSite, gameById, isGame, resumeGameWindow, toast, useStore } from "../store";
import { installLabel } from "../util";
import { useCountdown } from "../countdown";
import { DOWNLOAD, GEAR } from "./Glyph";
import type { Power, Quick, WidgetId } from "../types";
import { pollDeviceStatus, useDeviceControls } from "../useDeviceControls";
import { HintBar, useHints, type Hint } from "./Hints";
import { PerformanceOverlayMenu, saveOverlay } from "./PerformanceOverlayMenu";
import { overlayLook, overlaySwitched } from "../performanceOverlay";
import { sound } from "../sound";
import { SetupScroll } from "./SetupScroll";
import { ModeIcon } from "./AsterIcon";
import { ShellHeaderStatus, useClock } from "./TopBar";
import { BatteryChips } from "../eternal/pads/BatteryChips"; // Core 3.1.0 (A3): in place of ControllerBatteries
import { useShellWeather } from "./TopBarWeather";
import type { Headline } from "./controlCenterNews";
import { QuickSettingsPrimer, type QuickPage } from "./QuickSettingsControls";
import { CORE_WIDGETS, widgetSpan } from "../eternal/controlCenter/ids"; // Core: Core's own widgets
import { ASTER_OVERLAY_BUTTON } from "../eternal/asterGuards"; // Core 3.5.0
import { PinnedPerformance, usePerformanceHints } from "../eternal/controlCenter/performance"; // Core
import { meaningOf } from "../eternal/controls/map"; // Core 2.3.0: the controls map

import { DESKTOP_ICON, useDesktopQuickItem } from "../eternal/desktop"; // Core 2.0.0: Show desktop / Minimize in the action row
import { CORE_EMULATOR_ICONS, useCoreEmulatorMenuItems } from "../eternal/emulation/emulators"; // Core 1.4.0: emulator rows
import { useCorePowerButton, useCoreRestartButton } from "../eternal/controlCenter/power"; // Core: press sleeps, hold powers off
import { coreMarksOn } from "../eternal/shell/marks"; // Core
import { CoreCardHeading } from "../eternal/controlCenter/heading"; // Core
import { searchFromCenter, useWidgetReorderHold, widgetBusy, widgetInside } from "../eternal/controlCenter/controls"; // Core 2.0.0: hold A reorders, Y searches
import { ExtendedWidget, openWidgetFullPage, useWidgetStartHold } from "../eternal/controlCenter/extended"; // Core 2.0.0: Start extends, hold Start the full page
import { beginWarpClose } from "../eternal/motion/warp"; // Core 2.1.0: Close game draws Warp's cover first
import { turnWidgetPage, useWidgetHasPages } from "../eternal/controlCenter/pager"; // Core 2.0.0: the right stick turns one widget's pages
import { coreActivityTitle } from "../eternal/controlCenter/titles"; // Core 2.1.0: Quick Resume / Now Playing
import { takeWidgetFocus } from "../eternal/controlCenter/focusRequest"; // Core 2.5.0: open on the widget asked for
import { SlotTitle, useSlotEntered } from "../eternal/controlCenter/slotTitle"; // Core 2.4.0: Quick Resume / Recently played follow the page; 2.5.0: A lifts its card
import { useCoreMarks } from "../eternal/shell/marks"; // Core 2.4.0: no hint line on the grid
import { useCoreCloseGame } from "../eternal/controlCenter/closeGame"; // Core 2.1.0: Close game suspends when it can
import { closeHints, useHoldToCloseFully } from "../eternal/resume/closeFully"; // Core 2.3.0: hold A on Close game closes fully
import { CoreReplyCard } from "../eternal/party/ReplyViews"; // Core 3.2.0 (M32Reply): opens on a spoken reply, Send in focus

/** Core 3.2.0 (tour P6, the Control Center opened at 42-78 fps): how long the opening move runs (the rise, 360 ms) before
 *  the panel's device readings may land (each one redraws the whole panel). */
const CC_SETTLE_MS = 420;
/** The last power reading, so the header has it from the first frame (as the volume already does). */
let lastPower: Power | null = null;

interface Item {
  id: string;
  label: string;
  icon?: string;
  mode?: "desktop" | "gaming";
  danger?: boolean;
  confirm?: boolean;
  /** Changes something here and leaves the panel open. */
  stays?: boolean;
  /** What it turns on is on. */
  on?: boolean;
  run: () => void;
}

/** Andrea, 28 Dec: a press turns it on and off, and nothing else. Its style is in the options, with Menu. */
const OVERLAY_LABELS = { off: "Performance overlay: Off", full: "Performance overlay: Full details", usage: "Performance overlay: FPS, CPU and GPU",
  graph: "Performance overlay: FPS and graph", fps: "Performance overlay: FPS only" };

const ICONS: Record<string, React.ReactNode> = {
  resume: <path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  install: DOWNLOAD,
  settings: GEAR,
  // Tabler «gauge».
  overlay: <><path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" /><path d="M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0" /><path d="M13.41 10.59l2.59 -2.59" /><path d="M7 12a5 5 0 0 1 5 -5" /></>,
  // Tabler's moon, the icon Sleep has in Settings and on the Home tile.
  sleep: <path d="M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454l0 .008" />,
  restart: <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5" />,
  shutdown: <path d="M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0" />,
  quit: <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />,
  volume: <><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></>,
  muted: <><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="m16 9.5 5 5M21 9.5l-5 5" /></>,
  "core-desktop": DESKTOP_ICON, // Core 2.0.0: Show desktop / Minimize (src/eternal/desktop.tsx)
  ...CORE_EMULATOR_ICONS, // Core 1.4.0: Save state, Load state… (src/eternal/emulation/emulators.tsx)
  brightness: <><circle cx="12" cy="12" r="3.6" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" /></>,
};

function Icon({ id }: { id: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[id]}
    </svg>
  );
}

function WifiStatus({ wifi }: { wifi: NonNullable<Quick["wifi"]> }) {
  const signal = wifi.signal ?? 100;
  const bars = !wifi.connected ? 0 : signal >= 70 ? 3 : signal >= 40 ? 2 : 1;
  const arcs = ["M8.6 15.4a5 5 0 0 1 6.8 0", "M5.5 12.2a9.5 9.5 0 0 1 13 0", "M2.5 9a14 14 0 0 1 19 0"];
  return (
    <span className="cc-wifi" role="img" aria-label={`Wi-Fi · ${t(wifi.connected ? "Connected" : "Not connected")}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        {arcs.map((d, n) => <path key={d} d={d} className={n < bars ? "" : "off"} />)}
        <circle cx="12" cy="18.6" r="1.1" fill="currentColor" className={wifi.connected ? "" : "off"} />
      </svg>
    </span>
  );
}

type Zone = "actions" | "widgets";
const defaultWidgetOrder: WidgetId[] = ["weather", "news", "activity", "music", "apps", "audio", "notifications", "discord", "steamFriends",
  ...CORE_WIDGETS]; // Core: new widgets join the end of the order (off until chosen in Settings), as Discord did
const widgetsPerPage = 6;
const widgetMove = { type: "spring", stiffness: 435, damping: 34, mass: .7 } as const;

function widgetPages(order: WidgetId[], enabled: WidgetId[]) {
  const pages: WidgetId[][] = [];
  // Core (Vonn's 1.3.0 tour): hidden widgets (Discord signed out) come out before the order is cut into
  // pages, so no page is left with a hole.
  const shown = order.filter((id) => enabled.includes(id));
  // Core 2.0.0: a double-width widget (Core Control) takes two of a page's six cells.
  let used = widgetsPerPage;
  for (const id of shown) {
    if (used + widgetSpan(id) > widgetsPerPage) { pages.push([]); used = 0; }
    pages[pages.length - 1].push(id);
    used += widgetSpan(id);
  }
  return pages;
}

declare module "../types" {
  interface AsterSettings {
    widgetOrder?: WidgetId[];
  }
}

type Direction = Extract<Action, "left" | "right" | "up" | "down">;

function nextWidget(cards: HTMLElement[], current: number, direction: Direction, slots = false) {
  const bounds = (card: HTMLElement) => slots ? {
    left: card.offsetLeft, right: card.offsetLeft + card.offsetWidth,
    top: card.offsetTop, bottom: card.offsetTop + card.offsetHeight,
  } : card.getBoundingClientRect();
  const origin = cards[current] && bounds(cards[current]);
  if (!origin) return -1;
  const vertical = direction === "up" || direction === "down";
  const forward = direction === "right" || direction === "down";
  let nearest = -1;
  let best = Number.POSITIVE_INFINITY;
  cards.forEach((card, i) => {
    if (i === current) return;
    const rect = bounds(card);
    const dx = (rect.left + rect.right - origin.left - origin.right) / 2;
    const dy = (rect.top + rect.bottom - origin.top - origin.bottom) / 2;
    const primary = vertical ? dy : dx;
    if ((forward ? primary : -primary) <= 1) return;
    const overlap = vertical ? Math.max(0, Math.min(rect.right, origin.right) - Math.max(rect.left, origin.left))
      : Math.max(0, Math.min(rect.bottom, origin.bottom) - Math.max(rect.top, origin.top));
    if (!overlap) return;
    const score = Math.abs(primary) + 1.2 * Math.abs(vertical ? dx : dy);
    if (score < best) { best = score; nearest = i; }
  });
  return nearest;
}

function widgetControls(card: HTMLElement | undefined) {
  return Array.from(card?.querySelectorAll<HTMLElement>(":is(button, .cc-music-volume input, .cc-call-level input, .cc-frames-volume input)[data-cc-widget-control]:not(:disabled)") ?? [])
    .filter((control) => control.getClientRects().length > 0);
}

function currentHeadline(controls: HTMLElement[], restoreKey?: string | null) {
  const returning = restoreKey && controls.find((control) => control.dataset.headlineKey === restoreKey);
  return returning || controls.find((control) => control.getAttribute("aria-current") === "true") || controls[0];
}

// Core: closestWidgetControl (moving onto the nearest button of the next card) is gone: the D-pad now
// lands on the card itself, and A enters it (Vonn, 19 Dec).

export function QuickMenu({ target, hidden = false, onPanelExited }: { target?: HTMLElement; hidden?: boolean; onPanelExited?: () => void }) {
  // `hidden`: the window manager is open and the Control Center is not over it.
  const [, refreshPanel] = useState(0);
  useLayoutEffect(() => {
    if (!target || target.dataset.preparing === undefined) return;
    const reveal = () => refreshPanel(n => n + 1);
    target.addEventListener("aster-panel-ready", reveal, { once: true });
    return () => target.removeEventListener("aster-panel-ready", reveal);
  }, [target]);
  const open = useStore((s) => s.overlay === "menu") && !hidden &&
    (!target || target.dataset.preparing === undefined);
  // The control center fades in and out over the screen: never a cut.
  const contents = <AnimatePresence onExitComplete={target ? completeControlCenterWindowClose : onPanelExited}>
    {open && <ActiveControlCenter key="control-center" hostDocument={target?.ownerDocument ?? document} />}
  </AnimatePresence>;
  return <><DiscordScenePrimer /><QuickSettingsPrimer open={open || hidden || !!target} />{target ? createPortal(contents, target) : contents}</>;
}

type SceneMotion = { reduced: boolean };

const sceneVariants: Variants = {
  enter: ({ reduced }: SceneMotion) => ({ opacity: reduced ? 1 : 0 }),
  show: ({ reduced }: SceneMotion) => ({ opacity: 1, transition: { duration: reduced ? 0 : screenEntryDuration, ease } }),
  exit: ({ reduced }: SceneMotion) => ({ opacity: reduced ? 1 : 0,
    transition: { duration: reduced ? 0 : .20, ease } }),
};

function CenterScene({ news, preference, restoreFocus, children }: {
  news: boolean; preference: SceneMotion; restoreFocus: () => void; children: ReactNode;
}) {
  const present = useIsPresent();
  // A second quick B, pressed while this scene fades out, reaches the scene below instead of being lost.
  useInput((action, repeat) => action === "b" && !repeat ? false : "silent", CENTER_PRIORITY + 3, !present);
  return <motion.div className={news ? "cc cc-news-expanded" : "cc"} inert={!present} aria-hidden={!present || undefined}
    variants={sceneVariants} custom={preference} initial="enter" animate="show" exit="exit"
    onAnimationStart={(phase) => { if (phase === "show") restoreFocus(); }}
    onAnimationComplete={(phase) => { if (phase === "show") restoreFocus(); }}>
    {children}
  </motion.div>;
}

type DashboardMotion = { direction: number; reduced: boolean };

// Keep the entire grid inside the viewport, including on a mid-flight reversal.
function dashboardEdge({ direction, reduced }: DashboardMotion, side: number) {
  return { x: reduced ? "0%" : `${side * direction * 3.5}%`, scale: reduced ? 1 : .92, opacity: 0 };
}

const dashboardVariants: Variants = {
  enter: (motion: DashboardMotion) => dashboardEdge(motion, 1),
  show: ({ reduced }: DashboardMotion) => ({
    x: "0%", scale: 1, opacity: 1,
    transition: { duration: reduced ? 0 : .29, ease: [.22, .76, .25, 1],
      opacity: { duration: reduced ? 0 : .18, delay: reduced ? 0 : .06, ease: "easeOut" } },
  }),
  exit: (motion: DashboardMotion) => ({
    ...dashboardEdge(motion, -1),
    transition: { duration: motion.reduced ? 0 : .16, ease: [.42, 0, .63, 1] },
  }),
};

function DashboardPage({ className, children, movement, orderLocked }: {
  className: string; children: ReactNode; movement: DashboardMotion; orderLocked: boolean;
}) {
  const present = useIsPresent();
  return <motion.div className={`${className}${present ? "" : " is-leaving"}`}
    data-cc-dashboard-page={present ? "active" : "exiting"} inert={!present} aria-hidden={!present || undefined}
    custom={movement} variants={dashboardVariants} initial="enter" animate="show" exit="exit"
    onClickCapture={orderLocked ? (event) => { event.preventDefault(); event.stopPropagation(); } : undefined}>
    {children}
  </motion.div>;
}

function ActiveControlCenter({ hostDocument }: { hostDocument: Document }) {
  useLayoutEffect(trackControlCenterSurface, []);
  // The same clock, date and weather as the top bar, by the same settings.
  const shellWeather = useShellWeather();
  const centerPresent = useIsPresent();
  const running = useStore((s) => s.running);
  const youtubeOpen = useStore(s => s.youtubeSiteOpen);
  const youtubeBackground = useStore(s => s.youtubeSiteBackground);
  const sessionGames = useStore(state => state.games);
  const shownSession = useMemo(() => chooseActiveSession(running, sessionGames), [running, sessionGames]);
  // Core: tools (Lossless Scaling, Steam, launchers) are never what Resume or Close act on (src/eternal/utilities.ts).
  const closable = useMemo(() => running.filter((entry) => !isToolId(entry.id, sessionGames)), [running, sessionGames]);
  const coreGrid = useCoreMarks(); // Core 2.4.0: the grid's hint line goes (his 2.3.0 tour), Aster mode keeps it
  const activityTitle = coreActivityTitle(!!shownSession, shownSession?.running.detected ? WIDGET_TITLES.activity : "Your game sessions"); // Core 2.1.0
  const selected = useStore((s) => s.detailsId ?? (s.view === "settings" ? null : s.selectedId));
  const install = useStore((s) => Object.values(s.installs)[0]);
  useCountdown(install?.phase === "retrying" ? install.retryAt : undefined);
  const savedWidgets = useStore((s) => s.settings?.aster?.widgets);
  const widgetVersion = useStore((s) => s.settings?.aster?.widgetsVersion);
  const available = useWidgetAvailability();
  const configuredWidgets = visibleWidgets(savedWidgets, widgetVersion);
  const enabledWidgets = configuredWidgets.filter(available);
  const savedWidgetOrder = useStore((s) => s.settings?.aster?.widgetOrder);
  const [draftOrder, setDraftOrder] = useState<WidgetId[] | null>(null);
  const [page, setPage] = useState(0);
  const [pageDirection, setPageDirection] = useState(1);
  const lastWheelPage = useRef({ at: -Infinity, direction: 0 });
  const [recentId, setRecentId] = useState<string | null>(null);
  const [story, setStory] = useState<Headline | null>(null);
  const [quickPage, setQuickPage] = useState<QuickPage | null>(null);
  const reducedMotion = useReducedMotion();
  const fullOrder = [...new Set([...(Array.isArray(savedWidgetOrder) ? savedWidgetOrder : []), ...defaultWidgetOrder])]
    .filter((id) => defaultWidgetOrder.includes(id));
  // A signed-out Discord must not leave the first page short while Notifications
  // is alone on the next one. Keep hidden choices and the stored order intact.
  const discordSlot = fullOrder.indexOf("discord");
  const noticesSlot = fullOrder.indexOf("notifications");
  const standIn = false && !available("discord") && configuredWidgets.includes("discord") && enabledWidgets.includes("notifications")
    && discordSlot >= 0 && discordSlot < widgetsPerPage && noticesSlot >= widgetsPerPage; // Core: pages are cut after filtering, so no stand-in
  if (standIn) [fullOrder[discordSlot], fullOrder[noticesSlot]] = ["notifications", "discord"];
  const pages = widgetPages(draftOrder ?? fullOrder, enabledWidgets);
  const currentPage = Math.max(0, Math.min(page, pages.length - 1));
  const widgets = pages[currentPage] ?? [];
  const showSeconds = useStore((s) => s.settings?.aster?.showSeconds);
  const now = useClock(showSeconds ? 1000 : 5000);
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!centerPresent) container.current?.removeAttribute("data-covers-background");
  }, [centerPresent]);
  useEffect(() => {
    traceControlCenterFrames(hostDocument.defaultView ?? window, centerPresent ? "open" : "close", hostDocument === document ? "window" : "popup");
  }, [centerPresent, hostDocument]);
  const beforeFocus = useRef(hostDocument.activeElement);
  useEffect(() => {
    const previous = beforeFocus.current;
    if (!container.current?.contains(hostDocument.activeElement)) container.current?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected && "focus" in previous) (previous as HTMLElement).focus({ preventScroll: true });
    };
  }, []);
  // By name: the row changes while the panel is open, when a game ends or is found, and the next press must not
  // land on what has taken its place.
  const [itemId, setItemId] = useState<string | null>(null);
  const [widgetIndex, setWidgetIndex] = useState(0);
  const [widget, setWidget] = useState<WidgetId | null>(null);
  // Core 2.0.0: Start's extended view (a larger card over the Control Center, grown out of the card it came from).
  const [extended, setExtended] = useState<{ id: WidgetId; from: DOMRect | null; closing: boolean } | null>(null);
  const dashboard = useRef<HTMLDivElement>(null);
  const rememberedControls = useRef<Partial<Record<WidgetId, string>>>({});
  const returnHeadline = useRef<string | null>(null);
  const shownHeadline = useRef<string | null>(null);
  /** News and Your games, when they have pages: A enters them, the pad browses their pages, B leaves. */
  const [paged, setPaged] = useState<Partial<Record<WidgetId, boolean>>>({});
  const [inside, setInside] = useState<{ id: WidgetId; locked: boolean } | null>(null);
  const [widgetFocus, setWidgetFocus] = useState<{ id: WidgetId; part: "card" | "control" } | null>(null);
  // Core (Vonn, 19 Dec): a widget's own buttons take focus only once A enters it; until then the D-pad
  // moves card to card. B leaves back to the card. News and Your games keep Aster's own A to browse.
  const [entered, setEntered] = useState<WidgetId | null>(null);
  const slotEntered = useSlotEntered(); // Core 2.5.0: Quick Resume entered with A (slot.tsx)
  const [cardHasControls, setCardHasControls] = useState(false);
  const [zone, setZone] = useState<Zone>("widgets");
  const unavailable = widget && !enabledWidgets.includes(widget);
  useLayoutEffect(() => {
    if (unavailable) { setWidget(null); setInside(null); }
    if (!widgets.length) { setDraftOrder(null); setZone("actions"); }
  }, [unavailable, widgets.length]);
  const [armedId, setArmed] = useState<string | null>(null);
  // Wi-Fi and battery belong to the header. Only Quick Settings needs the audio device list.
  const headerVisible = centerPresent && widget !== "news";
  const showAudio = widget === "audio" || (!widget && widgets.includes("audio"))
    || widget === "sound" || (!widget && widgets.includes("sound")) // Core: the Audio widget
    || extended?.id === "audio" || extended?.id === "sound"; // Core 2.0.0: their extended view
  const device = useDeviceControls(headerVisible, showAudio, hostDocument, CC_SETTLE_MS); // Core 3.2.0 (P6): readings land after the rise
  const { quick } = device;
  const [power, setPowerState] = useState<Power | null>(lastPower);
  const setPower: typeof setPowerState = (update) => setPowerState((current) => { const next = typeof update === "function" ? update(current) : update; if (next) lastPower = next; return next; });
  const mode = useRuntimeMode((state) => state.mode);
  const canQuit = canQuitAster(mode);
  const armed = armedId === "quit" && !canQuit ? null : armedId;
  useEffect(() => {
    if (armedId !== armed) setArmed(armed);
  }, [armedId, armed]);
  useEffect(() => {
    if (!headerVisible) return;
    return pollDeviceStatus(hostDocument, async (current) => {
      const value = await api.powerStatus();
      if (current()) setPower((previous) => previous && previous.hasBattery === value.hasBattery
        && previous.charging === value.charging && previous.percent === value.percent ? previous : value);
    }, CC_SETTLE_MS);
  }, [headerVisible, hostDocument]);

  const leave = (action?: () => void, restore = true, showMain = false) => {
    if (useStore.getState().overlay !== "menu") return;
    // Opened with Home over the window manager: B, or Home again, goes back to it. An action (a game,
    // Power off) leaves both, through the usual path below.
    if (!action && !showMain && useStore.getState().centerOverDashboard) { useStore.setState({ centerOverDashboard: false }); return; }
    // Now playing stays under the Control Center (Andrea, 22 Dec) and gives way only to another page of Aster.
    if (showMain) {
      closeMusicStage();
      // The launch window lies over every page: the page asked for would open unseen. It goes as when Back is held,
      // and the launch goes on.
      const launching = useStore.getState().launching;
      if (launching?.phase === "starting" && !launching.revealed) {
        useStore.setState({ launching: null });
        void dismissNativeCurtain(launching.id);
      }
    }
    if (requestControlCenterWindowClose(restore, action, showMain)) return;
    const exit = beginGuideExit();
    if (!exit) return;
    const onFailure = async (error: unknown) => {
      await exit.release();
      if (exit.current()) toast(errorText(error), "warn");
    };
    // Andrea, 11 Dec (E91): B over a game does exactly what Home does. The panel used to vanish first, and
    // that vanishing asked Aster to keep the front (App's release of the panel) while this asked the game to
    // take it back: the two raced and Aster often won. Now, as Home, the game comes back first and the
    // panel closes after.
    if (!action && restore && !showMain) {
      void exit.restore(true).then(async (restored) => {
        if (!exit.current()) return;
        api.log(restored ? "info" : "warn", `[ui] control center closed with B: ${restored ? "back to the previous window" : "previous window did not come back"}`);
        if (!restored) {
          toast(t("Could not return to the game"), "warn");
          await exit.release();
        }
      }).catch(onFailure).finally(() => {
        if (exit.current()) closePanelOverlay();
        exit.finish();
      });
      return;
    }
    // Andrea: the panel closes the moment he closes it. It fades out at once; bringing the previous
    // window back in front goes on underneath (it may retry for over a second), and only an action
    // (a game, Power off) waits for it.
    closePanelOverlay(!!action);
    void exit.restore(restore).then(async (restored) => {
      if (!exit.current()) return;
      // E83: whether closing the panel gave the front back to what was under it.
      api.log(restored ? "info" : "warn", `[ui] control center closed: ${restore ? (restored ? "back to the previous window" : "previous window did not come back") : "stays in Aster"}`);
      if (!restored) {
        if (restore) toast(t("Could not return to the game"), "warn");
        await exit.release();
      }
      if (exit.current()) action?.();
    }, onFailure).catch((error) => toast(errorText(error), "warn")).finally(exit.finish);
  };
  // The same game the Activity widget shows: «Close game» must never act on another one.
  const run = shownSession?.running ?? closable.find((r) => r.id === selected) ?? closable.find((r) => r.detected);
  const game = shownSession?.game ?? gameById(run?.id ?? null);
  const resumeGame = shownSession?.game ?? (run?.detected && game && isGame(game) ? game :
    closable.filter(entry => entry.detected).map(entry => gameById(entry.id)).find(entry => entry && isGame(entry)));
  const closeTarget = resumeGame ?? game;
  useCloseReasonLog(closeTarget?.id ?? null, sessionGames); // Core: the log says what made Close appear
  const coreClose = useCoreCloseGame(closeTarget ?? null); // Core 2.1.0
  const closeYoutube = youtubeOpen && (!youtubeBackground || !closeTarget);
  const coreEmulator = useCoreEmulatorMenuItems(closeYoutube ? null : resumeGame); // Core 1.4.0: the emulator's own actions
  const coreDesktop = useDesktopQuickItem(); // Core 2.0.0: Show desktop / Minimize (src/eternal/desktop.tsx)
  const overlayStyle = useStore((state) => overlayLook(state.settings?.aster).style);
  const overlayOn = useStore((state) => overlayLook(state.settings?.aster).on);
  const [overlayOptions, setOverlayOptions] = useState(false);
  const overlayButton = useRef<HTMLButtonElement>(null);
  const overlayCovered = useStore((state) => state.overlayCovered);
  useEffect(() => {
    if (!centerPresent || !overlayCovered) return;
    useStore.setState({ overlayCovered: null });
    if (overlayCovered === closeTarget?.id) toast(t("This game uses exclusive fullscreen and covers the performance overlay. Choose a borderless window in its video settings."));
  }, [centerPresent, overlayCovered]);
  const items: (Item & { restore?: boolean; showMain?: boolean })[] = [
    ...(resumeGame && !closeYoutube ? [{ id: "resume", label: t("Resume running game"), restore: false, run: () => void resumeGameWindow(resumeGame.id) }] : []),
    ...coreEmulator, // Core 1.4.0: src/eternal/emulation/emulators.tsx
    ...(closeYoutube ? [{ id: "close", label: t("Close app"), danger: true, confirm: true, run: closeYouTubeSite }] :
      // Andrea, 17 Dec: an error closing Banjo in RetroArch. The panel first gave the game back the front
      // (2.8 s of refused attempts, then «Could not return to the game») only to close it right after.
      closeTarget ? [{ id: "close", label: coreClose?.label ?? (isGame(closeTarget) ? t("Close game") : t("Close app")), danger: true, confirm: true, restore: false,
        run: coreClose?.run ?? (() => closeRunning(closeTarget.id)) }] : []), // Core 2.1.0: suspends when it can (closeGame.ts)
    // Core 3.5.0: Aster 1.3's overlay button stays off (asterGuards.ts ASTER_OVERLAY_BUTTON): Core's overlay wins.
    ...(ASTER_OVERLAY_BUTTON && closeTarget && isGame(closeTarget) && !closeYoutube ? [{ id: "overlay", label: t(OVERLAY_LABELS[overlayOn ? overlayStyle : "off"]), stays: true, on: overlayOn, run: () => {
      if (overlayOn) sound.toggleOff();
      else sound.toggleOn();
      saveOverlay(overlaySwitched(useStore.getState().settings?.aster));
    } }] : []),
    { id: "settings", label: t("Settings"), restore: false, showMain: true, run: () => useStore.setState({ view: "settings", detailsId: null }) },
    ...(install ? [{ id: "install", label: installLabel(install), restore: false, showMain: true, run: () => useStore.setState({ detailsId: install.id }) }] : []),
    ...(mode?.canSwitch ? [{
      id: "mode", mode: mode.active ? "desktop" as const : "gaming" as const,
      label: t(mode.active ? "Switch to Desktop Mode" : "Switch to Gaming Mode"), restore: false, confirm: true,
      run: () => requestShellPowerAction(mode.active ? "desktop" : "fullscreen"),
    }] : []),
    ...coreDesktop, // Core 2.0.0: Show desktop / Minimize beside Switch to Desktop Mode
    ...(coreGrid ? [] : [{ id: "sleep", label: t("Sleep"), confirm: true, run: () => { // Core: Power off's own press sleeps, so no second button
      api.log("info", "[ui] control center: sleep requested");
      requestShellPowerAction("sleep");
    } }]),
    { id: "restart", label: t("Restart"), confirm: true, run: () => requestShellPowerAction("restart") },
    { id: "shutdown", label: t("Power off"), confirm: true, danger: true, run: () => requestShellPowerAction("shutdown") },
    ...(canQuit ? [{ id: "quit", label: t("Quit Aster"), confirm: true, run: () => requestShellPowerAction("quit") }] : []),
  ];
  const kept = items.findIndex((item) => item.id === itemId);
  // Gone: the first that asks nothing, never one that closes a game or turns the PC off.
  const i = kept >= 0 ? kept : itemId === null ? 0 : Math.max(0, items.findIndex((item) => !item.confirm));
  // Its button goes away with the game: the options must not stay open over nothing.
  const overlayOpen = overlayOptions && centerPresent && !widget && items.some((item) => item.id === "overlay");
  useEffect(() => { if (overlayOptions && !overlayOpen) setOverlayOptions(false); }, [overlayOptions, overlayOpen]);
  const openOverlayOptions = () => { sound.activitiesOpen(); setArmed(null); setOverlayOptions(true); };
  const wi = Math.max(0, Math.min(widgetIndex, widgets.length - 1));
  const focusedWidget = widgets[wi];
  const at = draftOrder ? "widgets" : zone === "widgets" && widgets.length
      ? zone : "actions";
  const pagedWidget = (id: WidgetId | undefined) => id === "news" || id === "activity"; // Core
  const corePower = useCorePowerButton(!widget && at === "actions" && items[i]?.id === "shutdown" && centerPresent, CENTER_PRIORITY + 1, (run) => leave(run)); // Core
  const coreRestart = useCoreRestartButton(!widget && at === "actions" && items[i]?.id === "restart" && centerPresent, CENTER_PRIORITY + 1, (run) => leave(run)); // Core 2.4.0: hold 1 s
  const coreCloseOn = !!coreClose && !closeYoutube && !widget && at === "actions" && items[i]?.id === "close" && centerPresent; // Core 2.3.0
  const coreCloseHold = useHoldToCloseFully({ game: coreClose ? closeTarget : null, active: coreCloseOn, priority: CENTER_PRIORITY + 1,
    onTap: () => { const item = items[i]; if (item) activate(item); }, where: "the Control Center",
    before: (run) => { if (closeTarget) beginWarpClose(closeTarget.id); leave(run, false); } });
  const enteredHere = !!focusedWidget && entered === focusedWidget && at === "widgets" && !draftOrder && !widget; // Core
  useEffect(() => { // Core: moving to another card, a page, the reorder mode or an opened widget leaves the widget
    if (entered && (entered !== focusedWidget || at !== "widgets" || draftOrder || widget)) setEntered(null);
  }, [entered, focusedWidget, at, draftOrder, widget]);
  const guide = useFirstVisit("control-center-widgets");
  const pending = useGuidePending("control-center-widgets");
  const guiding = pending && centerPresent && !widget && !draftOrder;
  const keyboard = useInputDevice() === "keys";
  const steps: GuideStep[] = [];
  if (guiding) {
    if (widgets.length) steps.push({ target: "cc-expand", title: "Your widgets can show you more",
      text: "Press {button} to expand the selected widget.", button: "menu" });
    if (enabledWidgets.length > 1) steps.push({ target: "cc-order", title: "Reorder widgets",
      text: "Hold {button}, move the widget with the stick, then press it again to drop it.", button: "a" }); // Core 2.0.0
    if (dashboard.current?.querySelector('[data-guide-target="cc-volume"]')) steps.push({
      target: "cc-volume", title: "Volume", text: keyboard
        ? "Select the volume slider and press {button}, then use the left and right arrows."
        : "Move the right stick left or right to adjust the selected slider.", button: keyboard ? "a" : undefined });
    if (mode?.canSwitch) steps.push({ target: "cc-mode", above: true,
      title: mode.active ? "Switch to Desktop Mode" : "Switch to Gaming Mode",
      text: "Press {button} twice to switch modes.", button: "a" });
    steps.push({ target: "cc-shutdown", above: true, title: "Power off",
      text: corePower.on ? "Press to sleep. Hold to power off." : "Restart or shut down your PC here. Confirm your choice twice." }); // Core
    if (canQuit) steps.push({ target: "cc-quit", above: true, title: "Quit Aster",
      text: "Close Aster and keep using Windows." });
  }
  const step = Math.min(guide.index, steps.length - 1);
  const activePage = () => dashboard.current?.querySelector<HTMLElement>('[data-cc-dashboard-page="active"]');
  const focusWidget = () => {
    if (container.current?.querySelector(".activity-panel:not([data-collapsing])")) return;
    const card = activePage()?.querySelectorAll<HTMLElement>("[data-widget]")[wi];
    const viewport = dashboard.current?.parentElement;
    if (card && viewport) {
      const bounds = card.getBoundingClientRect();
      const frame = viewport.getBoundingClientRect();
      if (bounds.top < frame.top) viewport.scrollTop += bounds.top - frame.top;
      else if (bounds.bottom > frame.bottom) viewport.scrollTop += bounds.bottom - frame.bottom;
    }
    const active = hostDocument.activeElement;
    // At one remaining item the surviving dot is no longer an interactive control.
    const retiredDot = active?.matches(".cc-news-pages > button:not([data-cc-widget-control])");
    if (card && !draftOrder && (active === card || !card.contains(active) || retiredDot)) {
      const controls = widgetControls(card);
      setCardHasControls(controls.length > 0); // Core
      // Core: until A enters the widget, the card itself holds the focus.
      if (!pagedWidget(focusedWidget) && entered !== focusedWidget) { card.focus({ preventScroll: true }); return; }
      const remembered = controls.find((control) => control.dataset.ccWidgetControl === rememberedControls.current[focusedWidget]);
      const target = focusedWidget === "news" || focusedWidget === "activity"
        ? currentHeadline(controls, focusedWidget === "news" ? returnHeadline.current : null) : remembered ?? controls[0];
      if (focusedWidget === "news" && target) returnHeadline.current = null;
      (target ?? card).focus({ preventScroll: true });
    }
  };
  useLayoutEffect(() => {
    if (guiding) return;
    if (widget) {
      setWidgetFocus(null);
      return;
    }
    if (at === "widgets") focusWidget();
    else if (dashboard.current?.contains(hostDocument.activeElement)) container.current?.focus({ preventScroll: true });
    if (at === "actions") container.current?.querySelector(".cc-item.is-focused")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [at, currentPage, draftOrder, focusedWidget, i, wi, widget, inside, guiding, entered]);
  // Only an explicit Browse (A) captures the directions. The right stick selects a page
  // directly while the left stick, D-pad and keyboard remain free to move across the grid.
  const pagedFocus = (focusedWidget === "news" || focusedWidget === "activity") && !!paged[focusedWidget];
  const paging = inside !== null && inside.id === focusedWidget && at === "widgets" && !draftOrder && pagedFocus;
  const browsing = paging && inside.locked;
  useEffect(() => {
    if (inside && !paging) setInside(null);
  }, [paging, inside]);
  // Core 2.0.0 (Vonn's scheme): the right stick turns only the focused widget's own pages; L1/R1 turn the Control Center's.
  const corePaged = useWidgetHasPages(focusedWidget);
  useRightStick((direction, repeat) => {
    if (repeat) return;
    turnWidgetPage(focusedWidget, direction === "left" ? -1 : 1);
  }, CENTER_PRIORITY + 3, !guiding && centerPresent && !widget && at === "widgets" && !draftOrder && corePaged);
  useRightStick((direction, repeat) => {
    if (repeat && !paging) return;
    const card = activePage()?.querySelectorAll<HTMLElement>("[data-widget]")[wi];
    if (!card || card.dataset.widget !== focusedWidget || !card.contains(hostDocument.activeElement)) return;
    const dots = Array.from(card.querySelectorAll<HTMLElement>(".cc-news-pages > button"));
    if (dots.length < 2) return;
    const current = dots.find(dot => dot === hostDocument.activeElement) ?? currentHeadline(dots);
    if (!current) return;
    const next = dots[dots.indexOf(current) + (direction === "left" ? -1 : 1)];
    // At an edge keep the displayed item selected. Even before React commits the new
    // dots, the focused button is the one A should open.
    (next ?? current).focus({ preventScroll: true });
    if (!paging) {
      setInside({ id: focusedWidget, locked: false });
      setWidgetFocus({ id: focusedWidget, part: "control" });
    }
  }, CENTER_PRIORITY + 3, !guiding && centerPresent && !widget && at === "widgets" && !draftOrder && pagedFocus); // Core 2.0.0: News and Your games turn with the stick, A in or not
  // AnimatePresence can mount the dashboard only after the previous scene exits.
  // Its restored focus attaches the observer even if the earlier effect found no card.
  useEffect(() => {
    if (widget || at !== "widgets" || draftOrder) return;
    const card = activePage()?.querySelectorAll<HTMLElement>("[data-widget]")[wi];
    if (!card) return;
    const refocus = () => {
      if (card.isConnected) focusWidget();
    };
    const controlsChanged = new MutationObserver(() => {
      const active = hostDocument.activeElement;
      // A feed refresh can remove the focused dot and drop focus to the document.
      // Follow the replacement selection, never an outgoing scene or another control.
      if ((active === card && widgetControls(card).length) ||
          (paging && active === hostDocument.body && !card.closest("[inert]"))) refocus();
    });
    controlsChanged.observe(card, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    hostDocument.defaultView?.addEventListener("focus", refocus);
    return () => {
      controlsChanged.disconnect();
      hostDocument.defaultView?.removeEventListener("focus", refocus);
    };
  }, [at, currentPage, draftOrder, focusedWidget, wi, widget, paging, widgetFocus?.id]);

  const activate = (item: (typeof items)[number]) => {
    if (item.id === "shutdown" && corePower.on) { corePower.click(); return; } // Core: a press sleeps, holding A powers off
    if (item.id === "restart" && coreRestart.on) { coreRestart.click(); return; } // Core 2.4.0: Restart is a 1 s hold
    if (item.confirm && armed !== item.id) { setArmed(item.id); return; }
    if (item.stays) { setArmed(null); item.run(); return "silent" as const; }
    if (closeYoutube && item.id === "close") {
      item.run();
      leave(undefined, false);
      return;
    }
    if (item.id === "close" && closeTarget) beginWarpClose(closeTarget.id); // Core 2.1.0: Warp's black cover before the panel closes
    leave(item.run, item.restore ?? true, item.showMain);
  };
  const restoreWidget = (order: WidgetId[], id: WidgetId | undefined) => {
    const previous = widgetPages(order, enabledWidgets);
    const targetPage = Math.max(0, previous.findIndex((candidate) => id && candidate.includes(id)));
    if (targetPage !== currentPage) setPageDirection(targetPage < currentPage ? -1 : 1);
    setPage(targetPage);
    setWidgetIndex(Math.max(0, id ? (previous[targetPage]?.indexOf(id) ?? 0) : 0));
  };
  // Core 2.5.0: a screen that opened the Control Center for a reason lands on its widget (PiP from Stremio: the Player card).
  useLayoutEffect(() => { const id = takeWidgetFocus(); if (id && fullOrder.includes(id as WidgetId)) restoreWidget(fullOrder, id as WidgetId); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const choosePage = (next: number, entryIndex?: number) => {
    const target = pages[next];
    if (!target) return "edge" as const;
    if (next === currentPage) return setZone("widgets");
    const direction = next < currentPage ? -1 : 1;
    const index = entryIndex == null ? (direction < 0 ? target.length - 1 : 0) : Math.min(target.length - 1, entryIndex);
    if (draftOrder && focusedWidget) {
      const from = draftOrder.indexOf(focusedWidget);
      const to = draftOrder.indexOf(target[index]);
      const moved = draftOrder.slice();
      [moved[from], moved[to]] = [moved[to], moved[from]];
      setDraftOrder(moved);
      // Core 3.5.0 (code check N1037): a swap with a double-width widget can move where pages break; the one held is
      // found again in the new layout.
      restoreWidget(moved, focusedWidget);
      setZone("widgets");
      return;
    }
    setPageDirection(direction);
    setPage(next);
    setWidgetIndex(index);
    setZone("widgets");
  };
  const changePage = (direction: -1 | 1) => choosePage(currentPage + direction);
  const scrollPage = (event: WheelEvent<HTMLDivElement>) => {
    if (guiding || !centerPresent || widget || overlayOpen || browsing || draftOrder || pages.length < 2 || event.ctrlKey) return;
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const delta = horizontal ? event.deltaX : event.deltaY;
    if (!delta) return;
    const direction = delta < 0 ? -1 : 1;
    // Let a widget consume the wheel while its own content can still scroll.
    for (let target = event.target as HTMLElement | null; target && target !== event.currentTarget; target = target.parentElement) {
      if (target.matches?.("input, [role=slider]")) return;
      const style = getComputedStyle(target);
      if (!/^(auto|scroll)$/.test(horizontal ? style.overflowX : style.overflowY)) continue;
      const start = horizontal ? target.scrollLeft : target.scrollTop;
      const room = horizontal ? target.scrollWidth - target.clientWidth : target.scrollHeight - target.clientHeight;
      if (direction < 0 ? start > 1 : start < room - 1) return;
    }
    const now = performance.now();
    if (!pages[currentPage + direction]) return;
    if (lastWheelPage.current.direction === direction && now - lastWheelPage.current.at < 240) return;
    lastWheelPage.current = { at: now, direction };
    changePage(direction);
  };
  const openStory = (article: Headline) => {
    returnHeadline.current = article.key;
    setWidgetIndex(widgets.indexOf("news"));
    setZone("widgets");
    setStory(article);
    setWidget("news");
  };
  const openQuickPage = (page: QuickPage | null) => { setQuickPage(page); setWidget("audio"); };
  const closeWidget = () => { setStory(null); setQuickPage(null); setWidget(null); };
  const reorderHold = useWidgetReorderHold(() => { // Core 2.0.0: hold A on a card moves widgets
    if (draftOrder || widget || extended || at !== "widgets" || enabledWidgets.length < 2) return;
    container.current?.focus({ preventScroll: true });
    setDraftOrder(fullOrder);
  });
  // Core 2.0.0: Start on a widget opens its extended view, hold Start its full page (src/eternal/controlCenter/extended.tsx).
  const closeExtended = () => setExtended((open) => open && !open.closing ? { ...open, closing: true } : open);
  const openExtended = () => {
    if (!focusedWidget || widget || draftOrder) return;
    const card = activePage()?.querySelectorAll<HTMLElement>("[data-widget]")[wi];
    setEntered(null);
    setInside(null);
    setExtended({ id: focusedWidget, from: card?.getBoundingClientRect() ?? null, closing: false });
  };
  const startHold = useWidgetStartHold({
    open: () => {
      if (extended) { closeExtended(); return; }
      openExtended();
    },
    full: () => {
      const id = extended?.id ?? focusedWidget;
      if (!id || draftOrder) return;
      setExtended(null);
      if (id === "news") returnHeadline.current = currentHeadline(widgetControls(activePage()?.querySelectorAll<HTMLElement>("[data-widget]")[wi]))?.dataset.headlineKey ?? null;
      if (!openWidgetFullPage(id, leave)) setWidget(id);
    },
  });
  // The holds run above every widget, so a widget that answers A or Start on its own card can't take the press first.
  useInput((a, repeat, phase, origin, key) => {
    if (a === "menu") {
      if (!extended && (at !== "widgets" || !focusedWidget || draftOrder || widgetBusy(focusedWidget))) return false;
      return startHold.take(repeat, phase, origin, key);
    }
    if (a !== "a" || extended) return false;
    const card = activePage()?.querySelectorAll<HTMLElement>("[data-widget]")[wi];
    const onCard = !!card && (hostDocument.activeElement === card || !card.contains(hostDocument.activeElement));
    return reorderHold.take(at === "widgets" && !draftOrder && !enteredHere && !browsing && onCard && enabledWidgets.length > 1
      && !widgetInside(focusedWidget), repeat, phase, origin, key);
  }, CENTER_PRIORITY + 5, centerPresent && !guiding && !widget, (action) => reorderHold.holdRepeat(action) || (action === "menu" && startHold.holdRepeat(action)), undefined, true);

  useInput((a, repeat, _phase, origin) => {
    if (a === "home") return leave();
    if (widget) return "silent";
    if (extended) { // Core 2.0.0: B closes the extended view; 2.3.0: Y searches and hold Y talks to Jarvis there too
      if (meaningOf(a, "tap", "extended") === "search") { if (!repeat) searchFromCenter(leave, origin); return "silent"; }
      return a === "b" && !repeat ? closeExtended() : "silent";
    }
    if (a === "b" && !browsing && enteredHere) { // Core: B leaves the widget's buttons for its card
      setEntered(null);
      activePage()?.querySelectorAll<HTMLElement>("[data-widget]")[wi]?.focus({ preventScroll: true });
      return;
    }
    if (a === "b" && !browsing) {
      if (!draftOrder) return leave();
      restoreWidget(fullOrder, focusedWidget);
      return setDraftOrder(null);
    }
    if (a === "lb" || a === "rb") return browsing ? "silent" : changePage(a === "lb" ? -1 : 1);
    if (at === "widgets") {
      if (a === "y") { if (!draftOrder && !browsing && !repeat) searchFromCenter(leave, origin); return "silent"; } // Core 2.0.0: Y searches, hold Y Jarvis
      if (draftOrder && a === "a") {
        if (draftOrder.some((id, position) => id !== fullOrder[position])) {
          const before = useStore.getState().settings;
          const widgetOrder = draftOrder.slice();
          // A move within page one moves the shared slot. A deliberate move of
          // Notifications to page two makes the new arrangement independent.
          if (standIn && widgetOrder.indexOf("notifications") < widgetsPerPage) {
            const d = widgetOrder.indexOf("discord"), n = widgetOrder.indexOf("notifications");
            [widgetOrder[d], widgetOrder[n]] = ["notifications", "discord"];
          }
          const pending = patchAster({ widgetOrder });
          const attempted = useStore.getState().settings;
          void pending.catch(() => {
            if (useStore.getState().settings === attempted) {
              useStore.setState({ settings: before });
              restoreWidget(fullOrder, focusedWidget);
            }
            toast(t("Could not save settings"), "warn");
          });
        }
        return setDraftOrder(null);
      }
      const cards = Array.from(activePage()?.querySelectorAll<HTMLElement>("[data-widget]") ?? []);
      const card = cards[wi];
      const controls = widgetControls(card);
      const controlIndex = controls.findIndex((control) => control === hostDocument.activeElement);
      const currentControl = controls[controlIndex];
      if (browsing) {
        if (a === "b") { setInside(null); card?.focus({ preventScroll: true }); return; }
        if (a === "a") return currentControl?.click();
        if (a === "left" || a === "right") {
          const target = controls[(controlIndex < 0 ? 0 : controlIndex) + (a === "left" ? -1 : 1)];
          return target ? target.focus({ preventScroll: true }) : "edge";
        }
        return a === "up" || a === "down" ? "edge" : "silent"; // Core 2.0.0: Start is the hold layer's (extended view)
      }
      if (!draftOrder && a === "a" && pagedFocus) {
        const selected = card?.querySelector<HTMLButtonElement>(".cc-news-pages > button:focus");
        if (selected) return selected.click();
        return setInside({ id: focusedWidget, locked: true });
      }
      // Core: A enters a widget that has buttons of its own (the layout effect focuses its first or last-used one).
      if (!draftOrder && a === "a" && !currentControl && controls.length && !pagedWidget(focusedWidget)) {
        setEntered(focusedWidget);
        return;
      }
      if (a === "up" || a === "down" || a === "left" || a === "right") {
        if (!draftOrder && !paging && currentControl) {
          const target = focusedWidget === "music" ? nextMusicControl(controls, currentControl, a)
            : controls[nextWidget(controls, controlIndex, a)];
          if (target) return target.focus({ preventScroll: true });
          if (enteredHere) return "edge"; // Core: inside a widget the pad stays among its buttons
        }
        const next = nextWidget(cards, wi, a, !!draftOrder);
        if (next < 0) {
          if ((a === "left" || a === "right") && coreMarksOn()) return "edge"; // Core: the left stick and D-pad stop at the edge; the right stick turns pages
          if (a === "left" || a === "right") {
            const visiblePage = activePage();
            const columns = visiblePage ? getComputedStyle(visiblePage).gridTemplateColumns.split(/\s+/).length : 1;
            const nextPage = currentPage + (a === "left" ? -1 : 1);
            const peerCount = pages[nextPage]?.length ?? 0;
            if (!peerCount) return "edge";
            const row = Math.min(Math.floor(wi / columns), Math.floor((peerCount - 1) / columns));
            return choosePage(nextPage, row * columns + (a === "left" ? columns - 1 : 0));
          }
          return !draftOrder && a === "down" ? setZone("actions") : "edge";
        }
        if (draftOrder) {
          const from = draftOrder.indexOf(widgets[wi]);
          const to = draftOrder.indexOf(widgets[next]);
          const moved = draftOrder.slice();
          [moved[from], moved[to]] = [moved[to], moved[from]];
          setDraftOrder(moved);
          restoreWidget(moved, widgets[wi]); // Core 3.5.0 (code check N1037)
          return;
        } else if (card) {
          cards[next].focus({ preventScroll: true }); // Core: the next card, not its first button
        }
        return setWidgetIndex(next);
      }
      if (!draftOrder && a === "a" && currentControl) {
        currentControl.click();
        return;
      }
      if (!draftOrder && a === "a") { // Core 2.0.0: Start is the hold layer's (extended view / full page)
        if (focusedWidget === "news") returnHeadline.current = currentHeadline(controls)?.dataset.headlineKey ?? null;
        // Core 2.3.0 (T22Controls): a card with nothing to press (Media, Weather, Notifications) opens its extended view on A,
        // so A never throws you out of the Control Center. News keeps Aster's reader.
        if (coreMarksOn() && focusedWidget !== "news") return openExtended();
        return setWidget(focusedWidget);
      }
      return "silent";
    }
    if (a === "left" || a === "right") {
      const next = i + (a === "left" ? -1 : 1);
      if (next < 0 || next >= items.length) return "edge";
      setArmed(null);
      return setItemId(items[next].id);
    }
    if (a === "up") {
      if (!widgets.length) return "edge";
      setArmed(null);
      return setZone("widgets");
    }
    if (a === "a") return activate(items[i]);
    if (a === "menu" && items[i]?.id === "overlay") openOverlayOptions();
    return "silent";
  }, CENTER_PRIORITY, centerPresent);
  useLayoutEffect(() => { if (widget || !centerPresent) setExtended(null); }, [widget, centerPresent]); // Core 2.0.0

  const pageHints: Hint[] = pages.length > 1 ? [[["lb", "rb"], "Widget pages", true]] : [];
  const widgetsHint: Hint[] = enabledWidgets.length > 1 ? [["a", "Hold to move widgets"]] : []; // Core 2.0.0: hold A
  const pinnedHint: Hint = ["x", "Reorder pinned controls"];
  const widgetControlHints: Hint[] = [["a", "Select"], ["menu", "Expand"], ["b", "Close"]];
  const cardHints: Hint[] = [["a", "Enter"], ["menu", "Expand"], ["b", "Close"]]; // Core
  const enteredHints: Hint[] = [["a", "Select"], ["menu", "Expand"], ["b", "Back"]]; // Core
  const coreHints: Hint[] = [...usePerformanceHints(at === "widgets" && focusedWidget === "performance" && !draftOrder), // Core: Select pins
    ...(at === "widgets" && focusedWidget === "music" && !draftOrder && coreMarksOn() ? [[["lt", "rt"], "Music volume", true] as Hint] : [])]; // Core
  const editorHints: Hint[] = [...pageHints, ["dpad", "Move"], ["a", "Confirm"], ["b", "Cancel"]];
  const browseHints: Hint[] = [["a", focusedWidget === "news" ? "Read article" : "Achievements"], ["menu", "Expand"], ["b", "Back"]];
  const extendedHints: Hint[] = [["menu", "Hold for full page"], ["b", "Close"]]; // Core 2.0.0
  const hintItems: Hint[] = extended ? extendedHints : draftOrder ? editorHints : browsing ? browseHints : at === "widgets" && pagedFocus ? [
    // Andrea, 14 Dec: «Expand» shows as soon as the widget is in focus, not only once inside it.
    ...pageHints, ...widgetsHint, paging ? browseHints[0] : ["a", "Browse"], ["menu", "Expand"], ["b", "Close"],
  ] : at === "widgets" ? [
    ...pageHints, ...(focusedWidget === "audio" && enteredHere ? [pinnedHint] : []), ...(enteredHere ? [] : widgetsHint), ...coreHints,
    ...(enteredHere ? enteredHints : cardHasControls ? cardHints
      : (focusedWidget === "weather" || focusedWidget === "notifications") && !coreMarksOn() ? widgetControlHints.slice(1) // Core 2.3.0: A expands them
      : [["a", "Expand"], ["b", "Close"]] as Hint[]),
  ] : items[i]?.id === "shutdown" && corePower.on ? [...pageHints, ["a", "Sleep"], ["a", "Hold to power off"], ["b", "Close"]] // Core
    : items[i]?.id === "restart" && coreRestart.on ? [...pageHints, ["a", "Hold to restart"], ["b", "Close"]] // Core 2.4.0
    : coreCloseOn ? [...pageHints, ...closeHints(armed ? "Confirm" : "Close game"), ["b", "Close"]] // Core 2.3.0
    : [...pageHints, ...(items[i]?.id === "overlay" ? [["menu", "Options"]] as Hint[] : []), ["a", armed ? "Confirm" : "Select"], ["b", "Close"]];
  const hintReserve: Hint[][] = [
    [...pageHints, ...(enabledWidgets.includes("audio") ? [pinnedHint] : []), ...widgetsHint, ...widgetControlHints],
    editorHints, browseHints, [...pageHints, ["menu", "Options"], ["a", "Confirm"], ["b", "Close"]],
    [...pageHints, ...widgetsHint, ["view", "Pin to header"], ...cardHints], [...pageHints, pinnedHint, ...enteredHints], // Core
  ];
  useHints(hintItems, CENTER_PRIORITY, !widget && centerPresent);

  const news = widget === "news";
  const lift = reducedMotion ? 0 : 6;
  const preference = { reduced: !!reducedMotion };
  const movement = { reduced: !!reducedMotion, direction: pageDirection };
  return (
    <>
    <motion.div ref={container} tabIndex={-1} className="cc-wrap cc-fullscreen is-open" role="dialog" aria-modal="true" aria-label={t(news ? "News" : "Control Center")}
      onWheel={scrollPage}
      inert={!centerPresent || guiding} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reducedMotion ? .12 : .24 }}
      onAnimationComplete={(target) => {
        // Core 3.2.0 (tour P6): with motion, the page behind is covered once the rise has landed (below), never mid-move.
        if (reducedMotion && centerPresent && typeof target === "object" && !Array.isArray(target) && target.opacity === 1) {
          container.current?.setAttribute("data-covers-background", "");
        }
      }}>
      {/* Opens like a phone's notification shade, from below: the content rises while it fades in,
          and on closing it sinks back down while it fades out. The scrim only fades. */}
      {/* Core 3.2.0 (tour P6): the rise is a CSS transform animation (control-center.css), so it runs on the compositor
          and a busy main thread can't stutter it; it leaves no transform behind once it has landed. */}
      <div className={`cc-rise${reducedMotion ? "" : centerPresent ? " core-cc-rising" : " core-cc-sinking"}`}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget && event.animationName === "core-cc-rise-in" && centerPresent) {
            container.current?.setAttribute("data-covers-background", "");
          }
        }}>
      <AnimatePresence initial={false} mode="wait" custom={preference}>
      <CenterScene key={widget ?? "dashboard"} news={news} preference={preference}
        restoreFocus={() => { if (!widget && at === "widgets") focusWidget(); }}>
        {!news && <header className="cc-top">
          <div className="cc-now">
            {!widget && <div className="cc-pages-row">
              {pages.length > 1 && <nav className="cc-pages" aria-label={t("Widget pages")}>
                {pages.map((_, index) => <button key={index} type="button" data-cc-page={index}
                  tabIndex={-1}
                  aria-current={currentPage === index ? "page" : undefined}
                  aria-label={t("Widget page {page} of {total}", { page: index + 1, total: pages.length })}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choosePage(index)} />)}
              </nav>}
              <BatteryChips where="cc" />{/* Core 3.1.0 (A3): Core's chip per pad; Aster mode keeps ControllerBatteries */}
              <PinnedPerformance />{/* Core: the Performance readout, when pinned */}
            </div>}
          </div>
          <div className="cc-status">
            <Activities active={centerPresent && !guiding && !draftOrder}
              center={{ priority: CENTER_PRIORITY, leave: (action) => leave(action, false, true) }} />
            {quick?.wifi && <WifiStatus wifi={quick.wifi} />}
            <ShellHeaderStatus now={now} weather={shellWeather} power={power} />
          </div>
        </header>}
        <div className={news ? "cc-workspace cc-news-workspace" : widget ? "cc-workspace" : "cc-workspace cc-dashboard-workspace"}>
          {widget ? <WidgetPageContent key={widget} id={widget} article={story} recentId={recentId} back={closeWidget} leave={leave}
            device={device} quickPage={quickPage} /> :
            widgets.length > 0 && <SetupScroll layoutScroll label={t("Widgets")} className="cc-dashboard-viewport" frameClassName="is-panel-list cc-dashboard-frame">
            <div className="cc-dashboard-pages" ref={dashboard}>
            <AnimatePresence initial={false} custom={movement}>
            <DashboardPage key={currentPage} movement={movement} orderLocked={!!draftOrder}
              className={"cc-widgets" + (draftOrder ? " is-reordering" : "") + (pages.length > 1 ? " is-paged" : "")}>
              {widgets.map((id, n) => (
                <motion.section key={id} data-widget={id} data-guide-target={n === 0 ? "cc-expand" : n === 1 ? "cc-order" : undefined} data-ui-click={draftOrder ? undefined : ""} tabIndex={-1} aria-label={t(id === "activity" ? activityTitle : WIDGET_TITLES[id])}
                  layout={!reducedMotion && draftOrder ? "position" : false}
                  animate={{ scale: !reducedMotion && draftOrder && n === wi ? 1.028 : 1, y: draftOrder && n === wi ? -lift : 0 }}
                  transition={{ layout: widgetMove, scale: widgetMove, y: widgetMove }}
                  className={`cc-widget cc-widget-${id} ${at === "widgets" && n === wi && (draftOrder || (widgetFocus?.id === id && widgetFocus.part === "card")) ? "is-focused" : ""}${draftOrder && n === wi ? " is-picked" : ""}${paging && inside.id === id ? " is-inside" : ""}${entered === id || (paging && inside.id === id) || (id === "activity" && slotEntered) ? " is-entered" : ""}${reorderHold.holding && !draftOrder && n === wi ? " core-reorder-holding" : ""}`}
                  onFocus={(event) => {
                    if (draftOrder) return;
                    const control = event.target.dataset.ccWidgetControl;
                    if (control) rememberedControls.current[id] = control;
                    if (control && !pagedWidget(id)) setEntered(id); // Core: a button reached any other way enters too
                    setWidgetFocus({ id, part: control ? "control" : "card" });
                    setWidgetIndex(n);
                    setZone("widgets");
                  }}
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setWidgetFocus((focus) => focus?.id === id ? null : focus);
                  }}
                  onMouseDown={(event) => {
                    if (id === "news" && !(event.target as Element).closest?.("button") && widgetControls(event.currentTarget).length) {
                      event.preventDefault();
                    }
                  }}
                  onClick={(event) => {
                    if (draftOrder || (event.target as Element).closest?.("button, a, input")) return;
                    if (id === "news") returnHeadline.current = currentHeadline(widgetControls(event.currentTarget))?.dataset.headlineKey ?? null;
                    setWidgetIndex(n);
                    setZone("widgets");
                    // Core: a click on a card with buttons enters it, as A does; the buttons don't answer the pointer until then.
                    if (!pagedWidget(id) && entered !== id && widgetControls(event.currentTarget).length) { setEntered(id); return; }
                    setWidget(id);
                  }}>
                  {id !== "weather" && <header className="cc-card-heading"><h2>{id === "activity" ? <SlotTitle fallback={t(activityTitle)} /> : t(WIDGET_TITLES[id])}</h2>{/* Core 2.4.0: the title follows the page */}
                    <CoreCardHeading id={id} showAll={() => openQuickPage(null)} />{/* Core: Show all ›, the notices' count */}</header>}
                  <div className="cc-widget-controls" inert={!!draftOrder}>
                    <WidgetPreview recentId={recentId} selectRecent={setRecentId}
                      openRecent={(id) => { setRecentId(id); setWidgetIndex(n); setZone("widgets"); setWidget("activity"); }} id={id} active={!draftOrder && !extended && at === "widgets" && n === wi && ((id !== "discord" && id !== "steamFriends" && id !== "lossless") || (!widget && centerPresent))} leave={leave}
                      inside={paging && inside.id === id} shownHeadline={shownHeadline}
                      onPaged={(value) => setPaged((known) => !!known[id] === value ? known : { ...known, [id]: value })}
                      expand={() => setWidget(id)} openArticle={openStory} device={device} openQuickPage={openQuickPage} />
                  </div>
                </motion.section>
              ))}
            </DashboardPage>
            </AnimatePresence>
            </div></SetupScroll>}
        </div>
        <footer className="cc-footer" data-overlay-options={overlayOpen || undefined}>
          <AnimatePresence>{overlayOpen && <motion.div className="section-navigation-scrim activity-scrim" aria-hidden="true"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? .16 : .23, ease }} />}</AnimatePresence>
          <div className="cc-control-band">
            {!widget && <div className="cc-row">
              {items.map((item, n) => {
                const button = <button type="button" key={item.id} data-guide-target={"cc-" + item.id} ref={item.id === "overlay" ? overlayButton : undefined}
                  className={`cc-item ${!widget && at === "actions" && n === i ? "is-focused" : ""} ${item.danger ? "danger" : ""} ${armed === item.id ? "is-armed" : ""} ${item.on ? "is-on" : ""}${item.id === "shutdown" && corePower.holding || item.id === "restart" && coreRestart.on && coreRestart.holding ? " core-power-holding" : ""}`}
                  aria-label={item.id === "shutdown" && corePower.on ? corePower.tooltip : item.id === "restart" && coreRestart.on ? coreRestart.tooltip : item.label} aria-pressed={item.on}
                  {...(item.id === "shutdown" && corePower.on ? corePower.pointer : item.id === "restart" && coreRestart.on ? coreRestart.pointer : {})}
                  onFocus={() => { setItemId(item.id); setZone("actions"); }}
                  onContextMenu={item.id === "overlay" ? (event) => { event.preventDefault(); if (!overlayOpen) openOverlayOptions(); } : undefined}
                  onClick={() => { setWidget(null); setZone("actions"); setItemId(item.id); activate(item); }}>
                  <span className="cc-icon">{item.mode ? <ModeIcon mode={item.mode} /> : <Icon id={item.icon ?? item.id} />}</span>
                  <span className="cc-action-tooltip" aria-hidden="true">{item.id === "shutdown" && corePower.on ? corePower.tooltip : item.id === "restart" && coreRestart.on ? coreRestart.tooltip : armed === item.id ? t("Press A again") : item.label}</span>
                  {item.id === "shutdown" && corePower.on && corePower.ring}
                  {item.id === "restart" && coreRestart.on && coreRestart.ring}
                  {item.id === "close" && coreCloseOn && coreCloseHold.ring()}
                </button>;
                return item.id !== "overlay" ? button : <div key={item.id} className="cc-item-anchor">{button}
                  <AnimatePresence>{overlayOpen && <PerformanceOverlayMenu key="options" id="cc-overlay-options" anchor={overlayButton} priority={CENTER_PRIORITY + 1.5}
                    close={(giveBack) => { setOverlayOptions(false); if (giveBack) overlayButton.current?.focus({ preventScroll: true }); }} />}</AnimatePresence>
                </div>;
              })}
            </div>}
            {(widget || !coreGrid) && <HintBar singleLine reserve={widget ? undefined : hintReserve} />}{/* Core 2.4.0: no hint line on the grid */}
          </div>
        </footer>
      </CenterScene>
      </AnimatePresence>
      </div>
      {extended && !widget && <ExtendedWidget id={extended.id} title={WIDGET_TITLES[extended.id]} from={extended.from} closing={extended.closing}
        reduced={!!reducedMotion} onClosed={() => { setExtended(null); focusWidget(); }}>{/* Core 2.0.0: Start on a widget */}
        <WidgetPageContent key={extended.id} id={extended.id} article={null} recentId={recentId} back={closeExtended} leave={leave}
          device={device} quickPage={null} extended />
      </ExtendedWidget>}
      <CoreReplyCard priority={CENTER_PRIORITY + 6} leave={leave} />{/* Core 3.2.0: Home, then A sends a spoken reply */}
    </motion.div>
    {guiding && <FirstVisitGuide hostDocument={hostDocument} priority={CENTER_PRIORITY + 1}
      steps={steps} index={step}
      onAdvance={() => step === steps.length - 1 ? guide.finish() : guide.setIndex(step + 1)}
      onBack={() => step === 0 ? guide.finish() : guide.setIndex(step - 1)} />}
    </>
  );
}
