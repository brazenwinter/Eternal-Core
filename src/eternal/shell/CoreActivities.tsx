// Core's Activities drop-down. History: Aster's own panel, updated (1.2.0); a panel down the left side (1.3.0); a drop
// from the clock with X clear / hold X clear all and Y update / hold Y update all (1.4.0, T13Activities, T13Hold).
// Core 2.1.0 (Vonn's 2.0.0 tour, board T20Activities): R3 drops it straight down from under the time and date, one card of
// its own glass with its left and right edges on theirs, 12 px below (no glass across the bar any more); it unrolls top
// edge first, the page behind dims and the rows settle in after it. Rows are two lines, every icon in one 40 px column.
// R3 opens it on every screen outside a game, empty or not (../controls). The first row is the Canon Events countdowns when there are any, then Now (downloads and updates
// until they finish), Today and Earlier. A new notice drops from the same spot as 1.4.0's card and folds back up
// (NoticeDrop.tsx); with Activities open it joins the top of the list, marked new. Hold R3 opens the full page
// (../activities/ActivitiesPage.tsx). Aster's panel (components/Activities.tsx) comes back with Aster mode.
// Core 2.3.0 (the controls map; board T22Activities): X opens the row's options (Clear, Clear all, then Update, Start now or
// Cancel), a sideways flick of the right stick or a finger's swipe clears a notice, A on an update updates, Start updates
// everything, Y is search and hold Y Jarvis; hold X, hold Y and View no longer do anything here. The drop, the notices and
// the download hang from one right edge and one top under the clock; the download's bar runs along the drop's top.
// Core 2.4.0 (2.3.0 tour, T23Activities): the clock opens up. R3 slides the bar's time and date down into the drop as its
// header (../activities/ClockHeader.tsx: big time, weekday and date, weather, the Christmas line) while the bar's clock
// fades, so it's never shown twice; the drop is centred on where the clock was, kept inside the bar. Rows show real times
// under Today, Yesterday and the day; only the focused row's title scrolls; the footer is one line, "32 more · Hold R3 for all".
// Core 2.5.0 (2.4.0 tour: "it feels like it is going on top of [the time and date] … it is also too big now"; his correction
// 22 Dec; board T24Activities): the clock keeps its exact size and place and becomes the box's header. On R3 the box's
// edge appears round the clock and draws down from it (the bar's clock hides under an exact copy, so it never moves);
// the box is notice-narrow (470 px at 1080p) with its right edge on the notices' (the clock's plus 22 px); one small
// line under the clock; five rows, then "N more · Hold R3 for all". Reduced motion: it appears and goes, no unroll.
// Opening is one of the logo's big moments (moon.ts).
// Core 3.1.0 (3.0.0 tour M4): a soft mask unroll; both moves write a [motion] kind=drop line on his PC (look/motionTrace.ts).
// Core 3.2.0 (3.1.0 tour P5, board Tour31Activities, redrawn): 2.4.0's design kept (the clock heads the box, raised cards
// with game art and a time on each row), seen from the first frame: a gunmetal plate lights round the clock and the surface
// under it slides down carrying its outline and shadow on the moving edge, rows 30 ms apart; transform and opacity only.
// R3 opens it on the press (controls/shellButtons.ts), and from Search one press opens and the next closes.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { activityOriginVersion, subscribeActivityOrigins, takeActivityOrigin } from "../../activityFlights";
import { FlyingActivity, type Flight } from "../../components/Activities";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { useHints, type Hint } from "../../components/Hints";
import { useScrollFocus } from "../../hooks";
import { api } from "../../api";
import { t } from "../../i18n";
import { Layer, useInput, useRightStickFlick } from "../../input";
import { useNotifications } from "../../notifications";
import { sound } from "../../sound";
import { gameById } from "../../store";
import { useCoreActivitiesToggle } from "./CoreBrand";
import { FooterHoldRing } from "../controls/ring";
import { pressOrHold } from "../controls/hold";
import { hint } from "../controls/map";
import { OptionsSheet } from "../controls/OptionsSheet";
import { activitySheetRows, useNoticeLeave, useSwipe } from "../activities/controls";
import { runShell } from "../controls/shortcuts";
import { clockBar } from "./clockProgressRules";
import { coreNoticeAction } from "../storefront/afterBuy";
import { EntryContent, importantNotice, markNoticesSeen, noticesSeenUntil, rowLabel, updateNotice, useActivityModel,
  type Entry } from "../activities/model";
import { useActivitiesPage } from "../activities/open";
import { DropClockHead } from "../activities/ClockHeader";
import { useCoreShell } from "../controls/state";
import { placeUnderClock, useDropState } from "./NoticeDrop";
import { coreMoment } from "./moon";
import "./core-activities.css";
import { SEC, fillStyle } from "../look/motion";
import { traceMove } from "../look/motionTrace";

const priority = Layer.modal + 3;
const ease = [0.2, 0.8, 0.2, 1] as const;
/** How long the footer says what Update all or Clear all did ("All cleared", "Updating all"). */
const DONE_WORDS_MS = 1400;
/** 2.2.0 (T21Activities): five rows show; the rest is "3 more", and hold R3 opens all of it. */
const VISIBLE_ROWS = 5;
/** 2.5.0: how far into the roll-up the box has rolled back up to the clock, and the bar's clock shows again. 3.2.0
 *  (Tour31Activities): the surface slides up under the plate in 220 ms, then the plate fades from 180 ms to 250 ms.
 *  3.3.0 (his 3.2.0 tour A1, "still bugged"): no timer brings the clock back any more. The bar's clock is un-hidden the
 *  moment the close starts, under the opaque plate that holds its exact copy, so the plate's own fade reveals it frame
 *  for frame. This is only when the clock probe looks again (CLOCK_LOOKS_MS). */
const CLOCK_BACK_MS = 180;
/** 3.3.0 (A1): when, after a close starts, the log notes what the bar's clock shows (opacity, text, size). His frames
 *  were fine while the clock blanked for about a second, so the next tour has to show what was drawn. */
const CLOCK_LOOKS_MS = [0, CLOCK_BACK_MS, 400, 1000];
/** 3.2.0 (Tour31Activities): how long the opening's moves run (the surface 300 ms; the fifth row from 120 ms for 180 ms);
 *  after it the box drops .is-opening, so rows that come into the five later (a move down, a new notice) simply appear,
 *  and nothing is clipped. */
const ENTER_MS = 300 + 30;
/** The close's own length (250 ms), and a little more: if its animationend never comes (a hidden window), it ends anyway. */
const CLOSE_MS = 250 + 120;
const QUIET_LINES = ["All quiet, sir. Nothing running, nothing new.", "Nothing to report. Enjoy it while it lasts.", "Not a thing going on. I'll say when there is."];

/** 3.3.0 (A1): one line on what the top bar's clock shows a given time after the drop starts closing. */
function logClockLook(at: number) {
  const clock = document.querySelector<HTMLElement>(".topbar .topbar-clock");
  if (!clock) { void api.log("info", `[core:activities] clock after close +${at} ms: no clock in the bar`); return; }
  const style = getComputedStyle(clock);
  const box = clock.getBoundingClientRect();
  const text = (clock.textContent ?? "").replace(/\s+/g, " ").trim();
  void api.log("info", `[core:activities] clock after close +${at} ms: opacity ${style.opacity}, visibility ${style.visibility}, `
    + `${Math.round(box.width)}x${Math.round(box.height)} px, text ${text ? `"${text.slice(0, 40)}"` : "empty"}`);
}

/** The time turns crimson for unseen notices and pulses for important ones (theme of the top bar's clock). */
function useClockState(state: "unseen" | "important" | null) {
  useEffect(() => {
    const root = document.documentElement;
    if (state) root.setAttribute("data-core-clock", state);
    else root.removeAttribute("data-core-clock");
  }, [state]);
  useEffect(() => () => document.documentElement.removeAttribute("data-core-clock"), []);
}

export { FooterHoldRing }; // 2.3.0: moved to ../controls/ring.tsx, shared with useMeanings

export function CoreActivities({ active: fallbackActive }: { active: boolean }) {
  // 2.0.0: Core's controls say when Activities can open (every screen outside a game); before they report, the top bar's own idea.
  const shellActive = useCoreShell((state) => state.ready ? state.available && !state.navigationBusy : null);
  const active = shellActive ?? fallbackActive;
  const history = useNotifications((state) => state.history);
  const banners = useNotifications((state) => state.banners);
  const presses = useCoreActivitiesToggle((state) => state.presses);
  const r3 = useCoreShell((state) => state.activities);
  const pageOpen = useActivitiesPage((state) => state.open);
  const version = useSyncExternalStore(subscribeActivityOrigins, activityOriginVersion);
  const reduced = useReducedMotion();
  const [opened, setOpened] = useState(false);
  useEffect(() => { useCoreShell.setState({ dropOpen: opened }); }, [opened]); // Core 3.1.0: the R3 log line names a close
  const [focused, setFocused] = useState<string>();
  const [flights, setFlights] = useState<Flight[]>([]);
  const [seenUntil, setSeenUntil] = useState(noticesSeenUntil);
  const [quiet] = useState(() => QUIET_LINES[Math.floor(Math.random() * QUIET_LINES.length)]);
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const previousIndex = useRef(0);
  const sequence = useRef(0);
  const lastPresses = useRef(presses);
  const lastR3 = useRef(r3);
  const waitingToOpen = useRef(0);
  const windowStart = useRef(0); // 2.2.0: the first of the five rows showing
  const id = useId();

  const close = () => {
    if (opened) sound.activitiesClose();
    setOpened(false);
    model.setConfirmation(undefined);
  };
  const model = useActivityModel(active, close);
  // A banner that isn't kept in the history (System's are not, by default) still joins the open list while it shows.
  const passing = banners.filter((banner) => !history.some((notice) => notice.id === banner.id) && !banner.media?.controller && banner.id !== "volume")
    .map((banner): Entry => ({ kind: "notice", id: `notice:${banner.id}`, notice: banner, count: 1, ids: [banner.id], at: banner.at }));
  const entries = [...model.pinned, ...model.updateEntries, ...passing, ...model.noticeEntries];
  const unseen = history.filter((notice) => notice.at > seenUntil);
  useClockState(unseen.some(importantNotice) ? "important" : unseen.length ? "unseen" : null);
  const currentIndex = entries.findIndex((entry) => entry.id === focused);
  const selectedIndex = currentIndex < 0 ? Math.min(previousIndex.current, entries.length - 1) : currentIndex;
  const selected = entries[selectedIndex];
  const selectedActivity = selected?.kind === "activity" ? selected.row : undefined;
  const confirmation = model.confirmation;
  const pending = model.pending;
  const label = t("Activities");
  const shown = opened && active;
  useEffect(() => { useDropState.setState({ activitiesOpen: shown }); }, [shown]);
  useEffect(() => () => useDropState.setState({ activitiesOpen: false }), []);
  // 2.5.0: the box is drawn until its roll-up ends; the bar's clock hides under the box's copy of it while the box holds
  // it (core-activities.css), and comes back as the box rolls up to the clock, so the time never moves or doubles.
  const [drawn, setDrawn] = useState(false);
  const [closing, setClosing] = useState(false);
  const [entering, setEntering] = useState(false);
  useLayoutEffect(() => {
    if (shown) { setDrawn(true); setClosing(false); setEntering(!reduced); }
    else if (drawn) { setEntering(false); if (reduced) setDrawn(false); else setClosing(true); }
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!entering) return;
    const timer = window.setTimeout(() => setEntering(false), ENTER_MS);
    return () => window.clearTimeout(timer);
  }, [entering]);
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => { setDrawn(false); setClosing(false); }, CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);
  // 3.1.0 (M4/M5): the drop in the [motion] probe, opening and closing (nothing is logged off his PC or with Reduce Motion).
  useLayoutEffect(() => {
    if (!drawn || reduced) return;
    traceMove("drop", { el: panel.current, what: closing ? "close" : "open" });
  }, [drawn, closing]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (drawn && !closing) { root.setAttribute("data-core-clock-open", ""); return; }
    // 3.3.0 (A1): closing or gone, the bar's clock is back at once; while closing it sits under the plate's exact copy.
    root.removeAttribute("data-core-clock-open");
  }, [drawn, closing]);
  useEffect(() => {
    if (!closing) return;
    const timers = CLOCK_LOOKS_MS.map((at) => window.setTimeout(() => logClockLook(at), at));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [closing]);
  useEffect(() => () => document.documentElement.removeAttribute("data-core-clock-open"), []);

  const open = () => {
    placeUnderClock();
    sound.activitiesOpen(); setFocused(undefined); previousIndex.current = 0; windowStart.current = 0; setOpened(true);
    // The logo's moment; its sparks mark the box's corner under the clock.
    const root = getComputedStyle(document.documentElement);
    const x = parseFloat(root.getPropertyValue("--core-drop-left")) + parseFloat(root.getPropertyValue("--core-drop-width"));
    const y = parseFloat(root.getPropertyValue("--core-drop-top"));
    coreMoment("activities", Number.isFinite(x) && Number.isFinite(y) ? { x: x - 24, y } : null);
  };
  const toggle = () => {
    if (opened) close();
    else if (active) open();
    else waitingToOpen.current = performance.now(); // Orbit is folding away: open as soon as it has
  };
  // The logo was pressed, or R3. 3.2.0 (tour P5): R3 says whether it opens or closes (the shell reads what is on screen),
  // so an R3 never toggles the wrong way when this thought it was open while nothing showed (3.1.0, from Search).
  useEffect(() => {
    if (presses === lastPresses.current && r3 === lastR3.current) return;
    const fromR3 = r3 !== lastR3.current;
    lastPresses.current = presses;
    lastR3.current = r3;
    const intent = fromR3 ? useCoreShell.getState().activitiesIntent : undefined;
    if (intent) useCoreShell.setState({ activitiesIntent: undefined });
    if (intent === "open") { if (!shown) { if (active) open(); else waitingToOpen.current = performance.now(); } return; }
    if (intent === "close") { if (opened) close(); return; }
    toggle();
  }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (active && !opened && performance.now() - waitingToOpen.current < 1200) { waitingToOpen.current = 0; open(); }
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  // The full page takes over from the drop-down.
  useEffect(() => { if (pageOpen && opened) { setOpened(false); model.setConfirmation(undefined); } }, [pageOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opening marks every notice as seen once the panel closes again (the dot shows while it's open).
  useEffect(() => {
    if (opened) return;
    const latest = history[0]?.at ?? 0;
    if (latest > seenUntil) { setSeenUntil(latest); markNoticesSeen(latest); }
  }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!active && opened) { setOpened(false); model.setConfirmation(undefined); }
  }, [active, opened]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (confirmation && !pending) model.setConfirmation(undefined);
  }, [confirmation, pending]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (!opened) return;
    const place = () => placeUnderClock();
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [opened]);

  // Something that starts elsewhere flies into the logo, as it flew into Aster's pill.
  useLayoutEffect(() => {
    const end = document.querySelector(".topbar .core-brand")?.getBoundingClientRect();
    const incoming = model.rows.flatMap((item) => {
      const from = takeActivityOrigin(item.id);
      if (!from || reduced || !end?.width) return [];
      return [{ key: ++sequence.current, item, from, to: { x: end.left + end.width / 2, y: end.top + end.height / 2 } }];
    });
    if (incoming.length) setFlights((current) => [...current, ...incoming]);
  }, [model.rows, reduced, version]);

  // A click outside closes it.
  useEffect(() => {
    if (!active || !opened || confirmation) return;
    const dismiss = (event: MouseEvent) => {
      if (!event.detail || !(event.target instanceof Node)) return;
      if (panel.current?.contains(event.target)) return;
      if (event.target instanceof Element && event.target.closest(".hintbar [data-hint-action], .topbar .core-brand, .topbar .topbar-clock")) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("click", dismiss, true);
    return () => document.removeEventListener("click", dismiss, true);
  }, [active, confirmation, opened]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (!opened || !selected || confirmation) return;
    previousIndex.current = selectedIndex;
    panel.current?.querySelector<HTMLButtonElement>(`.activity-row[data-id="${CSS.escape(selected.id)}"]`)?.focus({ preventScroll: true });
  }, [opened, selected?.id, selectedIndex, confirmation]); // eslint-disable-line react-hooks/exhaustive-deps
  useScrollFocus(list, selected?.id, { enabled: opened });

  // What Update all or Clear all did stays in the footer for a moment.
  const [done, setDone] = useState<"x" | "y" | null>(null);
  const doneTimer = useRef(0);
  const showDone = (button: "x" | "y") => {
    window.clearTimeout(doneTimer.current);
    setDone(button);
    doneTimer.current = window.setTimeout(() => setDone(null), DONE_WORDS_MS);
  };
  useEffect(() => () => window.clearTimeout(doneTimer.current), []);

  // 2.3.0 (the controls map, his 22 Dec "Use all your fixes but allow swipe to clear notifications"): X opens the focused row's
  // options (Clear and Clear all first, then Update, Start now or Cancel); a sideways flick of the right stick, or a finger's
  // swipe, clears a notice, which slides out that way; A on an update updates; Start updates everything; Y is search and
  // hold Y Jarvis, as everywhere. No hold X or hold Y any more, and View closes nothing.
  const [sheet, setSheet] = useState(false);
  const { clearNotice, leaveClass } = useNoticeLeave(model, reduced);
  const sheetRows = activitySheetRows(model, selected, () => { if (model.clearAll()) showDone("x"); }, model.clearable.length);

  useInput((action, repeat, _phase, origin) => {
    if (confirmation || sheet) return false;
    if (action === "l3" || action === "home" || action === "view") return action === "view" ? "silent" : false;
    if (action === "x") { if (!repeat) { if (sheetRows.length) { sound.open(); setSheet(true); } else sound.edge(); } return "silent"; }
    if (action === "y" || action === "search") {
      if (!repeat) pressOrHold(action, origin, {
        tap: () => { close(); runShell("search"); },
        hold: () => { close(); runShell("jarvis"); },
      });
      return "silent";
    }
    if (action === "menu") { if (!repeat && model.updateAll()) showDone("y"); return "silent"; }
    if (!repeat && (action === "r3" || action === "b")) { close(); return "silent"; }
    if (action === "up" || action === "down") {
      const next = entries[selectedIndex + (action === "up" ? -1 : 1)];
      if (!next) return "edge";
      setFocused(next.id);
      return;
    }
    if (action === "a" && !repeat && selected) {
      if (selected.kind === "update" && selected.game.actionable) { model.updateEntry(selected); return; }
      return model.activate(selected);
    }
    return "silent";
  }, priority, shown);
  useRightStickFlick((side) => clearNotice(selected, side), priority, shown && !confirmation && !sheet && selected?.kind === "notice");
  // One hint per button, from the controls map (map.ts).
  const hints: Hint[] = [];
  if (selectedActivity?.resume) hints.push(["a", selectedActivity.id.startsWith("core-playing:") ? "Discs" : "Resume"]); // 3.1.0: the game you're playing (M31Disc)
  else if (selected?.kind === "update" && selected.game.actionable) hints.push(["a", "Update"]);
  else if (selected?.kind === "notice" && coreNoticeAction(selected.notice)) hints.push(["a", coreNoticeAction(selected.notice)!]);
  else if (selectedActivity || (selected?.kind === "update" && gameById(selected.game.id))
    || (selected?.kind === "notice" && model.opensNotice(selected.notice))) hints.push(["a", "Open"]);
  if (sheetRows.length) hints.push(hint("options", done === "x" ? "All cleared" : undefined));
  if (selected?.kind === "notice" && !updateNotice(selected.notice)) hints.push(hint("clear"));
  if (model.actionable.length || done === "y") hints.push(["menu", done === "y" ? "Updating all" : "Update all"]);
  hints.push(hint("back", "Close"));
  useHints(hints, priority, shown && !confirmation && !sheet);

  // 2.3.0: with Activities open, the download bar under the time moves inside the drop's top edge (T22Activities).
  const bar = clockBar(model.rows);

  // 2.2.0: the five rows showing follow the focus, as a list scrolls; no scroll bar.
  let start = windowStart.current;
  if (selectedIndex >= 0 && selectedIndex < start) start = selectedIndex;
  if (selectedIndex >= start + VISIBLE_ROWS) start = selectedIndex - VISIBLE_ROWS + 1;
  start = Math.max(0, Math.min(start, entries.length - VISIBLE_ROWS));
  windowStart.current = start;
  const showing = entries.slice(start, start + VISIBLE_ROWS);
  const more = entries.length - start - showing.length;

  // A finger's sideways swipe on a notice (touch screen, or two fingers on a trackpad) clears it, like the flick.
  const swipe = useSwipe((entry, side) => { setFocused(entry.id); clearNotice(entry, side); });

  const host = document.querySelector(".app");
  return <>
    <AnimatePresence>{shown && <motion.div className="section-navigation-scrim activity-scrim core-drop-scrim" aria-hidden="true"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base, ease }} />}</AnimatePresence>
    {drawn && <section id={id} ref={panel} className={`core-drop core-activity-drop${closing ? " is-closing" : entering ? " is-opening" : ""}`}
      role="dialog" aria-label={label} aria-hidden={closing || undefined}
      onAnimationEnd={(event) => {
        // The box's own fade ends the close (its layers' and rows' animations end here too, under other names).
        if (event.target === event.currentTarget && closing && event.animationName === "core-drop-close") { setDrawn(false); setClosing(false); }
      }}>
      {/* 3.2.0 (Tour31Activities): the plate lights round the clock; the surface under it slides down in a fixed window
          carrying its own edge, while its content slides up as much, so only the edge moves (core-activities.css). */}
      <div className="core-drop-plate" aria-hidden="true" />
      <DropClockHead part="clock" />
      <div className="core-drop-window"><div className="core-drop-roll"><div className="core-drop-unroll">
      <DropClockHead part="lines" />
      <span className={`core-drop-progress${bar ? "" : " is-rule"}`} data-paused={bar?.paused || undefined} data-installing={bar?.installing || undefined}
        role={bar ? "progressbar" : "presentation"} aria-label={bar?.title}
        aria-valuemin={bar ? 0 : undefined} aria-valuemax={bar ? 100 : undefined} aria-valuenow={bar ? Math.round(bar.fraction * 100) : undefined}>
        {bar && <b style={fillStyle(bar.fraction)} />}
      </span>
      <div className="core-drop-body">
        {entries.length ? <div ref={list} role="list" aria-label={label} className="activity-list core-activity-list">
          {showing.map((entry) => {
            const fresh = entry.kind === "notice" && entry.notice.at > seenUntil;
            return <div key={entry.id} className="activity-row-frame">
              <button type="button" data-id={entry.id} data-notice={entry.kind === "notice" || undefined}
                className={`activity-row aster-row core-activity-row${selected?.id === entry.id ? " is-focused" : ""}${fresh ? " is-new" : ""}${leaveClass(entry)}`}
                aria-label={rowLabel(entry)} aria-disabled={entry.kind === "update" && !entry.game.actionable || undefined}
                onFocus={() => setFocused(entry.id)} onClick={() => { if (!swipe.swiped()) model.activate(entry); }} {...swipe.handlers(entry)}>
                <EntryContent entry={entry} seenUntil={seenUntil} twoLine focused={selected?.id === entry.id} />
              </button>
            </div>;
          })}
          {more > 0 && <div className="core-activity-more is-one-line">
            {t("{n} more", { n: more })} · {t("Hold")} <span className="core-activity-more-key">R3</span> {t("for all")}
          </div>}
        </div> : <p className="core-drop-quiet">{t(quiet)}</p>}
      </div>
      </div></div></div>
    </section>}
    <OptionsSheet open={shown && sheet} title="Options" subject={selected ? rowLabel(selected) : undefined} rows={sheetRows}
      priority={priority + 1} onClose={() => setSheet(false)} />
    {host && flights.length > 0 && createPortal(flights.map((flight) => <FlyingActivity key={flight.key} flight={flight}
      onLand={() => setFlights((current) => current.filter((item) => item.key !== flight.key))} />), host)}
    <AnimatePresence>{opened && pending?.action?.kind === "cancel" && <ActionConfirmation key={pending.id} showCancel cancelLabel={t("No")}
      title={pending.action.confirmation?.title ?? t("Cancel this activity?")}
      description={pending.action.confirmation?.description ?? pending.title} confirmLabel={t("Yes")} priority={Layer.modal + 4}
      close={() => model.setConfirmation(undefined)} confirm={() => { model.setConfirmation(undefined); model.run(pending.action!.run); }} />}</AnimatePresence>
  </>;
}
