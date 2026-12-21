// Core's Activities drop-down. History: Aster's own panel, updated (1.2.0); a panel down the left side (1.3.0); a drop
// from the clock with X clear / hold X clear all and Y update / hold Y update all (1.4.0, T13Activities, T13Hold).
// Core 2.1.0 (Vonn's 2.0.0 tour, board T20Activities): R3 drops it straight down from under the time and date, one card of
// its own glass with its left and right edges on theirs, 12 px below (no glass across the bar any more); it unrolls top
// edge first, the page behind dims and the rows settle in after it. Rows are two lines, every icon in one 40 px column.
// R3 opens it on every screen outside a game, empty or not (../controls). The first row is the Canon Events countdowns when there are any, then Now (downloads and updates
// until they finish), Today and Earlier. A new notice drops from the same spot as 1.4.0's card and folds back up
// (NoticeDrop.tsx); with Activities open it joins the top of the list, marked new. Hold R3 opens the full page
// (../activities/ActivitiesPage.tsx). Aster's panel (components/Activities.tsx) comes back with Aster mode.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { activityOriginVersion, subscribeActivityOrigins, takeActivityOrigin } from "../../activityFlights";
import { FlyingActivity, type Flight } from "../../components/Activities";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { useHints, type Hint } from "../../components/Hints";
import { SetupScroll } from "../../components/SetupScroll";
import { useScrollFocus } from "../../hooks";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useNotifications } from "../../notifications";
import { sound } from "../../sound";
import { gameById } from "../../store";
import { useCoreActivitiesToggle } from "./CoreBrand";
import { HoldRing, usePressHold, type HoldState } from "../hold";
import { coreNoticeAction } from "../storefront/afterBuy";
import { EntryContent, GROUP_LABEL, groupOf, importantNotice, markNoticesSeen, noticesSeenUntil, rowLabel, Section, updateNotice, useActivityModel,
  type Entry } from "../activities/model";
import { pressSteamRow, steamRowAction } from "../activities/model"; // 2.1.0: Start now on a queued Steam download
import { useActivitiesPage } from "../activities/open";
import { CanonCountdownRow } from "../motion/canon";
import { useCoreShell } from "../controls/state";
import { placeUnderClock, useDropState } from "./NoticeDrop";
import "./core-activities.css";

const priority = Layer.modal + 3;
const ease = [0.2, 0.8, 0.2, 1] as const;
/** Holding X this long clears every notice; holding Y as long updates everything. */
const CLEAR_ALL_MS = 1200;
/** How long the footer says what a hold did ("All cleared", "Updating all"). */
const DONE_WORDS_MS = 1400;
const QUIET_LINES = ["All quiet, sir. Nothing running, nothing new.", "Nothing to report. Enjoy it while it lasts.", "Not a thing going on. I'll say when there is."];

/** The time turns crimson for unseen notices and pulses for important ones (theme of the top bar's clock). */
function useClockState(state: "unseen" | "important" | null) {
  useEffect(() => {
    const root = document.documentElement;
    if (state) root.setAttribute("data-core-clock", state);
    else root.removeAttribute("data-core-clock");
  }, [state]);
  useEffect(() => () => document.documentElement.removeAttribute("data-core-clock"), []);
}

/** The ring that fills round a footer hint's button while it's held, drawn into the footer's own hint. */
export function FooterHoldRing({ action, state }: { action: "x" | "y"; state: HoldState }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!state.holding) { setTarget(null); return; }
    const hint = [...document.querySelectorAll<HTMLElement>(`.hintbar .hint[data-hint-action="${action}"]`)].at(-1);
    const glyph = hint?.querySelector<HTMLElement>(".glyph") ?? hint?.firstElementChild as HTMLElement | null;
    if (!hint || !glyph) return;
    const host = document.createElement("span");
    host.className = "core-hint-hold";
    const place = () => {
      const a = hint.getBoundingClientRect(), b = glyph.getBoundingClientRect();
      const side = Math.max(b.width, b.height) * 1.5;
      host.style.left = `${b.left - a.left + b.width / 2 - side / 2}px`;
      host.style.top = `${b.top - a.top + b.height / 2 - side / 2}px`;
      host.style.width = host.style.height = `${side}px`;
    };
    place();
    hint.classList.add("core-hint-held");
    hint.append(host);
    setTarget(host);
    return () => { host.remove(); hint.classList.remove("core-hint-held"); };
  }, [action, state.holding]);
  return target ? createPortal(<HoldRing state={state} />, target) : null;
}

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
  const canCancel = model.canCancel(selected);
  const label = t("Activities");
  const shown = opened && active;
  useEffect(() => { useDropState.setState({ activitiesOpen: shown }); }, [shown]);
  useEffect(() => () => useDropState.setState({ activitiesOpen: false }), []);

  const open = () => { sound.activitiesOpen(); setFocused(undefined); previousIndex.current = 0; setOpened(true); };
  const toggle = () => {
    if (opened) close();
    else if (active) open();
    else waitingToOpen.current = performance.now(); // Orbit is folding away: open as soon as it has
  };
  // The logo was pressed, or R3.
  useEffect(() => {
    if (presses === lastPresses.current && r3 === lastR3.current) return;
    lastPresses.current = presses;
    lastR3.current = r3;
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

  // What a finished hold did stays in the footer for a moment.
  const [done, setDone] = useState<"x" | "y" | null>(null);
  const doneTimer = useRef(0);
  const showDone = (button: "x" | "y") => {
    window.clearTimeout(doneTimer.current);
    setDone(button);
    doneTimer.current = window.setTimeout(() => setDone(null), DONE_WORDS_MS);
  };
  useEffect(() => () => window.clearTimeout(doneTimer.current), []);
  const hold = usePressHold({ action: "x", ms: CLEAR_ALL_MS, onTap: () => model.clearEntry(selected), onDone: () => { if (model.clearAll()) showDone("x"); } });
  const holdY = usePressHold({ action: "y", ms: CLEAR_ALL_MS, onTap: () => model.updateEntry(selected), onDone: () => { if (model.updateAll()) showDone("y"); } });
  useEffect(() => { if (!opened || !active || confirmation) { hold.cancel(); holdY.cancel(); } }, [opened, active, confirmation]); // eslint-disable-line react-hooks/exhaustive-deps

  useInput((action, repeat, phase, origin, key) => {
    if (confirmation) return false;
    if (action === "x") return hold.handle(repeat, phase, origin, key);
    if (action === "y" && selected?.kind === "activity" && steamRowAction(selected.row) === "start") { if (!repeat) pressSteamRow(selected.row); return "silent"; } // 2.1.0: Start now
    if (action === "y") return model.actionable.length || selected?.kind === "update" ? holdY.handle(repeat, phase, origin, key) : "silent";
    if (!repeat && (action === "r3" || action === "b" || action === "view")) { close(); return "silent"; }
    if (action === "up" || action === "down") {
      const next = entries[selectedIndex + (action === "up" ? -1 : 1)];
      if (!next) return "edge";
      setFocused(next.id);
      return;
    }
    if (action === "a" && !repeat && selected) return model.activate(selected);
    return "silent";
  }, priority, shown, (pressed) => hold.holdRepeat(pressed) || holdY.holdRepeat(pressed));
  // One hint per button (T13Hold): a held button's words open out into what the hold does.
  const hints: Hint[] = [];
  if (selectedActivity?.resume) hints.push(["a", "Resume"]);
  else if (selected?.kind === "notice" && coreNoticeAction(selected.notice)) hints.push(["a", coreNoticeAction(selected.notice)!]);
  else if (selectedActivity || (selected?.kind === "update" && gameById(selected.game.id))
    || (selected?.kind === "notice" && model.opensNotice(selected.notice))) hints.push(["a", "Open"]);
  if (selected?.kind === "activity" && steamRowAction(selected.row) === "start") hints.push(["y", "Start now"]); // 2.1.0
  else if (model.actionable.length || done === "y") {
    hints.push(["y", done === "y" ? "Updating all" : holdY.holding ? "Hold to update all" : "Update"]);
  }
  if (canCancel && !hold.holding && done !== "x") hints.push(["x", "Cancel activity"]);
  else if (selected?.kind === "notice" || model.clearable.length || done === "x") {
    hints.push(["x", done === "x" ? "All cleared" : hold.holding ? "Hold to clear all" : "Clear"]);
  }
  hints.push(["b", "Close"]);
  useHints(hints, priority, shown && !confirmation);

  const host = document.querySelector(".app");
  return <>
    <AnimatePresence>{shown && <motion.div className="section-navigation-scrim activity-scrim core-drop-scrim" aria-hidden="true"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? .16 : .26, ease }} />}</AnimatePresence>
    <AnimatePresence>{shown && <motion.section id={id} ref={panel} className="core-drop core-activity-drop" role="dialog" aria-label={label}
      initial={reduced ? { opacity: 0 } : { opacity: 1, clipPath: "inset(0 0 100% 0 round 1.375rem)" }}
      animate={reduced ? { opacity: 1, transition: { duration: .16 } } : { opacity: 1, clipPath: "inset(0 0 0% 0 round 1.375rem)", transition: { duration: .28, ease } }}
      exit={reduced ? { opacity: 0, transition: { duration: .12 } } : { clipPath: "inset(0 0 100% 0 round 1.375rem)", transition: { duration: .2, ease: "easeIn" } }}>
      <motion.div className="core-drop-body" initial={reduced ? false : { opacity: 0, y: "-.875rem" }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduced ? 0 : .26, delay: reduced ? 0 : .08, ease }}>
        <CanonCountdownRow />
        {entries.length ? <SetupScroll viewportRef={list} label={label} className="activity-list" frameClassName="is-panel-list">
          {entries.map((entry, index) => {
            const group = groupOf(entry);
            const heading = index === 0 || groupOf(entries[index - 1]) !== group;
            const fresh = entry.kind === "notice" && entry.notice.at > seenUntil;
            return <div key={entry.id} className="activity-row-frame">
              {heading && <Section aside={group === "now" && model.pinned.length ? t("Stay until they finish") : undefined}>{t(GROUP_LABEL[group])}</Section>}
              <button type="button" data-id={entry.id}
                className={`activity-row aster-row core-activity-row${selected?.id === entry.id ? " is-focused" : ""}${fresh ? " is-new" : ""}${hold.holding && entry.kind === "notice" && !updateNotice(entry.notice) ? " is-clearing" : ""}`}
                aria-label={rowLabel(entry)} aria-disabled={entry.kind === "update" && !entry.game.actionable || undefined}
                onFocus={() => setFocused(entry.id)} onClick={() => model.activate(entry)}>
                <EntryContent entry={entry} seenUntil={seenUntil} twoLine />
              </button>
            </div>;
          })}
        </SetupScroll> : <p className="core-drop-quiet">{t(quiet)}</p>}
      </motion.div>
    </motion.section>}</AnimatePresence>
    {shown && <FooterHoldRing action="x" state={hold} />}
    {shown && <FooterHoldRing action="y" state={holdY} />}
    {host && flights.length > 0 && createPortal(flights.map((flight) => <FlyingActivity key={flight.key} flight={flight}
      onLand={() => setFlights((current) => current.filter((item) => item.key !== flight.key))} />), host)}
    <AnimatePresence>{opened && pending?.action?.kind === "cancel" && <ActionConfirmation key={pending.id} showCancel cancelLabel={t("No")}
      title={pending.action.confirmation?.title ?? t("Cancel this activity?")}
      description={pending.action.confirmation?.description ?? pending.title} confirmLabel={t("Yes")} priority={Layer.modal + 4}
      close={() => model.setConfirmation(undefined)} confirm={() => { model.setConfirmation(undefined); model.run(pending.action!.run); }} />}</AnimatePresence>
  </>;
}
