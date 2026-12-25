// Start (Menu) on a Control Center widget, Core 2.0.0 (Vonn's decision after the Mark II sign-off):
// - press Start: the widget's extended view, a larger card over the Control Center that grows out of the focused card
//   (Core's ease-out, about 280 ms) and shrinks back into it on close; with Reduce Motion it only fades. B closes it.
// - hold Start: the widget's full-screen page (Core's own page where the widget has one, otherwise its page in the
//   Control Center, which fills the screen).
// QuickMenu.tsx keeps the state and draws <ExtendedWidget> with the widget's page inside; this file holds the press
// and hold, the card and its motion, and which page is each widget's full page.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { chooseActiveSession } from "../../components/ControlCenterSession";
import type { WidgetId } from "../../types";
import { openAchievementsPage } from "../achievements/open";
import { openActivitiesPage } from "../activities/open";
import { openClubTab } from "../club/open";
import { openControlPage } from "../control/open";
import { usePressHold } from "../hold";
import { HOLD_MS } from "../controls/map";
import { openMedia } from "./media";
import { openCardPage } from "../friends/FriendsCard"; // Core 3.3.0
import { FreePipCorner } from "./pipFree"; // Core 2.4.0
import { DUR, EASE as CORE_EASE } from "../look/motion";

type Leave = (action?: () => void, restore?: boolean, showMain?: boolean) => void;
type AnyWidget = WidgetId | string;

/** Held this long, Start opens the full page instead: the controls map's HOLD_MS. */
export const START_HOLD_MS = HOLD_MS;
/** Core's ease-out (the Control Center's own curve) and the extended view's length. */
// 3.0.0 (M3): on the motion tokens. The card grows out of its widget on the travel speed and ease-out, and Back plays the
// same path in reverse on ease-in, starting from wherever the card is drawn at that moment (a quick B mid-grow reverses
// from there, never jumps to full size first).
const EASE = CORE_EASE.out;
const GROW_MS = DUR.move;
const FADE_MS = DUR.fast;

/**
 * Press and hold Start on a widget. Call `take` from the Control Center's useInput for every "menu"; pass `holdRepeat`
 * on in its padRepeat so the held button's repeats and its release come back.
 */
export function useWidgetStartHold({ open, full }: { open: () => void; full: () => void }) {
  const hold = usePressHold({ action: "menu", ms: START_HOLD_MS, onTap: open, onDone: full, where: "Start on a widget" });
  return {
    holding: hold.holding,
    take: hold.handle,
    holdRepeat: hold.holdRepeat,
    cancel: hold.cancel,
  };
}

/**
 * The widget's full-screen page (hold Start). Returns true when it left for a Core page; false means the widget's own
 * page in the Control Center is its full page (the caller opens that).
 */
export function openWidgetFullPage(id: AnyWidget, leave: Leave): boolean {
  const show = (patch: Record<string, unknown>) => leave(() => useStore.setState({ overlay: null, detailsId: null, ...patch }), false, true);
  switch (id) {
    case "music": show({ view: "music" }); return true;
    case "jarvis": show({ view: "tonight" }); return true;
    case "discord": openCardPage(leave as (action: () => void, restore?: boolean, showMain?: boolean) => void); return true; // Core 2.3.0: hold Start, the tab; 3.3.0: on the service the card shows
    // Core 2.1.0 (§12.2): showMain, so from a game the page comes to the front instead of opening behind the game.
    case "club": leave(() => openClubTab(), false, true); return true;
    case "achievements": leave(openAchievementsPage, false, true); return true;
    case "notifications": leave(openActivitiesPage, false, true); return true;
    case "media": openMedia(leave as (action: () => void, restore?: boolean, showMain?: boolean) => void); return true;
    case "control": leave(() => openControlPage(), false, true); return true;
    // 2.3.0 (T22Controls: "hold Start is always a real page"): Now Playing's is the game's own page, Quick Resume's is Home,
    // where Quick Resume's games lead the rows.
    case "activity": {
      const state = useStore.getState();
      const session = chooseActiveSession(state.running, state.games);
      if (session) show({ detailsId: session.game.id, selectedId: session.game.id }); else show({ view: "home" });
      return true;
    }
    default: return false; // News, Performance, Weather, Quick settings, Sound, Tools, Apps, Discord
  }
}

/**
 * The extended view: the card grows out of `from` (the focused card's box) to its own place in the middle of the Control
 * Center, and goes back into it when `closing` turns true; `onClosed` then takes it away.
 */
export function ExtendedWidget({ title, from, closing, reduced, onClosed, children, id }: {
  title: string; from: DOMRect | null; closing: boolean; reduced: boolean; onClosed: () => void; children: ReactNode;
  /** 2.4.0: which widget; any but the Player's sends picture in picture to the free corner while open (pipFree.tsx). */
  id?: string;
}) {
  const card = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const done = useRef(onClosed);
  done.current = onClosed;

  // The transform that puts the card exactly over the widget it came from.
  const startFrame = (): Keyframe => {
    const el = card.current;
    if (!el || !from || reduced) return { opacity: 0 };
    const to = el.getBoundingClientRect();
    if (!to.width || !to.height || !from.width || !from.height) return { opacity: 0 };
    const dx = (from.left + from.width / 2) - (to.left + to.width / 2);
    const dy = (from.top + from.height / 2) - (to.top + to.height / 2);
    return { transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: .35 };
  };

  // Opening: drawn in place first (no flash), then grown from the card before the first frame is shown.
  useLayoutEffect(() => {
    const el = card.current;
    if (!el?.animate) return;
    el.animate([startFrame(), { transform: "none", opacity: 1 }], { duration: reduced ? FADE_MS : GROW_MS, easing: EASE, fill: "backwards" });
    scrim.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduced ? FADE_MS : GROW_MS, easing: CORE_EASE.out, fill: "backwards" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Closing: the same motion in reverse.
  useLayoutEffect(() => {
    if (!closing) return;
    const el = card.current;
    if (!el?.animate) { done.current(); return; }
    const duration = reduced ? FADE_MS : Math.round(GROW_MS * .85);
    // Where the card is drawn now (mid-grow if B came early), read before the grow is stopped.
    const drawn = getComputedStyle(el);
    const now: Keyframe = { transform: drawn.transform === "none" ? "none" : drawn.transform, opacity: Number(drawn.opacity) };
    const scrimNow = scrim.current ? Number(getComputedStyle(scrim.current).opacity) : 1;
    for (const running of el.getAnimations()) running.cancel();
    for (const running of scrim.current?.getAnimations() ?? []) running.cancel();
    const motion = el.animate([now, startFrame()], { duration, easing: CORE_EASE.in, fill: "forwards" });
    scrim.current?.animate([{ opacity: scrimNow }, { opacity: 0 }], { duration, easing: CORE_EASE.in, fill: "forwards" });
    let finished = false;
    const finish = () => { if (!finished) { finished = true; done.current(); } };
    motion.onfinish = finish;
    motion.oncancel = finish;
    const fallback = window.setTimeout(finish, duration + 120);
    return () => window.clearTimeout(fallback);
  }, [closing]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="core-cc-extended" role="dialog" aria-modal="true" aria-label={t(title)}>
    <div ref={scrim} className="core-cc-extended-scrim" aria-hidden="true" />
    <section ref={card} className="core-cc-extended-card" inert={closing}>
      {children}
    </section>
    {id && id !== "music" && !closing && <FreePipCorner panel={card} />}
  </div>;
}
