// The Activities page (Core 2.0.0, Vonn's 1.4.0 tour, board T15Activities): hold R3 from any screen outside a game.
// Renamed from notification history and rebuilt: Now (downloads and updates stay until they finish), Today and Earlier,
// with All, Downloads, Updates and Notices on L1/R1, each with its count, L2/R2 the list's ends. B goes back. It opens over
// whatever tab is showing, on the stars.
// 2.3.0 (the controls map): A opens (on an update: updates), X opens the row's options (Clear, Clear all in this filter,
// Update, Start now, Cancel), Start updates everything, a sideways flick of the right stick or a finger's swipe clears a
// notice. Y is search and hold Y Jarvis, as everywhere (CoreControls); no hold X or hold Y any more.
// 2.4.0 (T23Activities): the same clock header as the drop at its top left (big time, date, weather, the Christmas line),
// rows with real times under Today, Yesterday and the day, and only the focused row's title scrolls.
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { useHints, type Hint } from "../../components/Hints";
import { useScrollFocus } from "../../hooks";
import { t } from "../../i18n";
import { Layer, useInput, useRightStickFlick } from "../../input";
import { useNotifications } from "../../notifications";
import { sound } from "../../sound";
import { gameById } from "../../store";
import { CoreStarfield } from "../Starfield";
import { hint } from "../controls/map";
import { OptionsSheet } from "../controls/OptionsSheet";
import { activitySheetRows, useNoticeLeave, useSwipe } from "./controls";
import { coreNoticeAction } from "../storefront/afterBuy";
import { EntryContent, filterOf, headingOf, headingText, markNoticesSeen, noticesSeenUntil, rowLabel, steamRowAction, updateNotice, useActivityModel, type Entry, type Filter } from "./model";
import { closeActivitiesPage } from "./open";
import { steamClearHint } from "../devices/steamPhase";
import { ClockHeader } from "./ClockHeader";
import { saveTourReport, useTourReport } from "../system/tourReport"; // Core 2.5.0: Start › Save a tour report
import "../shell/core-activities.css";
import "./activities-page.css";
import { SEC } from "../look/motion";
import { holdToMove } from "../ui/holdToMove"; // Core 3.3.0 (T25Queue): hold A picks a waiting download up
import { queueAct, say } from "../downloads/queue";
import { queueSummary } from "../downloads/queueRules";

const PRIORITY = Layer.page + 2;
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" }, { id: "downloads", label: "Downloads" }, { id: "updates", label: "Updates" }, { id: "notices", label: "Notices" },
];
const NOTES: Record<string, string> = { now: "Downloads and updates stay until they finish" };

export function ActivitiesPage({ active }: { active: boolean }) {
  const close = () => closeActivitiesPage();
  const model = useActivityModel(active, close);
  const history = useNotifications((state) => state.history);
  const [filter, setFilter] = useState<Filter>("all");
  const [focused, setFocused] = useState<string>();
  const [seenUntil] = useState(noticesSeenUntil);
  const list = useRef<HTMLDivElement>(null);
  const previous = useRef(0);

  // Everything here counts as seen once the page is open.
  useEffect(() => { const latest = history[0]?.at ?? 0; if (latest > noticesSeenUntil()) markNoticesSeen(latest); }, [history]);

  const all = model.entries;
  const shown = filter === "all" ? all : all.filter((entry) => filterOf(entry) === filter);
  const counts: Record<Filter, number> = { all: all.length, downloads: 0, updates: 0, notices: 0 };
  all.forEach((entry) => { counts[filterOf(entry)] += 1; });
  const index = Math.max(0, Math.min(shown.findIndex((entry) => entry.id === focused) < 0 ? previous.current : shown.findIndex((entry) => entry.id === focused), shown.length - 1));
  const selected: Entry | undefined = shown[index];
  useLayoutEffect(() => { previous.current = index; }, [index]);
  useScrollFocus(list, selected?.id, { enabled: active });

  const stepFilter = (by: -1 | 1) => {
    const at = FILTERS.findIndex((entry) => entry.id === filter) + by;
    if (at < 0 || at >= FILTERS.length) return "edge" as const;
    setFilter(FILTERS[at].id);
    setFocused(undefined);
    previous.current = 0;
  };
  const reduced = useReducedMotion();
  const inFilter = (entry: Extract<Entry, { kind: "notice" }>) => filter === "all" || filterOf(entry) === filter;
  const clearAllHere = () => model.clearAll(filter === "all" ? undefined : inFilter);
  const [sheet, setSheet] = useState(false);
  useEffect(() => { if (!active) setSheet(false); }, [active]);
  const { clearNotice, leaveClass } = useNoticeLeave(model, reduced);
  const swipe = useSwipe((entry, side) => { setFocused(entry.id); clearNotice(entry, side); });
  const sheetRows = activitySheetRows(model, selected, clearAllHere, model.clearable.filter(inFilter).length);
  // Core 2.5.0 (his "Add all three"): Start is "more of this screen": Update all (when there is something to update) and
  // Save a tour report, in one sheet from the right.
  const [more, setMore] = useState(false);
  useEffect(() => { if (!active) setMore(false); }, [active]);
  const reportSaving = useTourReport((state) => state.saving);
  const moreRows = [
    ...(model.actionable.length ? [{ id: "update-all", label: t("Update all"), detail: t("{n} waiting", { n: model.actionable.length }),
      run: () => { setMore(false); model.updateAll(); } }] : []),
    { id: "tour-report", label: reportSaving ? t("Saving a tour report…") : t("Save a tour report"),
      detail: t("Logs and checks in one file on this PC, accounts and keys taken out"),
      run: () => { setMore(false); sound.success(); void saveTourReport(); } },
  ];

  // 3.3.0 (board T25Queue): a waiting download picked up with hold A: up and down move it in the queue, A or B puts it down.
  const [moving, setMoving] = useState<string>();
  const movable = selected?.kind === "activity" && !!selected.row.queue?.place.number;
  useEffect(() => { if (moving && (!active || selected?.id !== moving || !movable)) setMoving(undefined); }, [active, moving, movable, selected?.id]);
  const queued = shown.flatMap((entry) => entry.kind === "activity" && entry.row.queue ? [entry.row.queue] : []);

  useInput((action, repeat, _phase, origin) => {
    if (model.confirmation || sheet || more) return false;
    if (moving && selected?.kind === "activity") {
      if (action === "up" || action === "down") {
        if (!selected.row.gameId || !selected.row.queue?.place.acts.includes(action)) return "edge";
        queueAct(selected.row.gameId, action);
        return;
      }
      if ((action === "a" || action === "b") && !repeat) { sound.success(); setMoving(undefined); }
      return "silent";
    }
    if (movable && !repeat) {
      const held = holdToMove(action, origin, { tap: () => { if (selected) model.activate(selected); }, hold: () => { sound.open(); setMoving(selected?.id); } });
      if (held) return held;
    }
    if (action === "x") { if (!repeat) { if (sheetRows.length) { sound.open(); setSheet(true); } else sound.edge(); } return "silent"; }
    if (action === "menu") { if (!repeat) { sound.open(); setMore(true); } return "silent"; } // meaning: more
    switch (action) {
      case "b": if (!repeat) { sound.back(); close(); } return "silent";
      case "lb": return stepFilter(-1);
      case "rb": return stepFilter(1);
      case "up": case "down": {
        const next = shown[index + (action === "up" ? -1 : 1)];
        if (!next) return "edge";
        setFocused(next.id);
        return;
      }
      case "lt": if (shown.length) setFocused(shown[0].id); return;
      case "rt": if (shown.length) setFocused(shown[shown.length - 1].id); return;
      case "a":
        if (repeat || !selected) return "silent";
        if (selected.kind === "update" && selected.game.actionable) { model.updateEntry(selected); return; }
        return model.activate(selected);
      case "y": case "search": case "l3": case "r3": case "home": return false; // the shell's (search, Jarvis, Orbit, Activities)
      default: return "silent";
    }
  }, PRIORITY, active);
  useRightStickFlick((side) => clearNotice(selected, side), PRIORITY, active && !model.confirmation && !sheet && !more && selected?.kind === "notice");

  const hints: Hint[] = [];
  if (moving) hints.push(["dpad", "Move"], ["a", "Done"]);
  const steamPress = selected?.kind === "activity" ? steamRowAction(selected.row) : undefined;
  if (selected?.kind === "activity" && selected.row.resume) hints.push(["a", selected.row.id.startsWith("core-playing:") ? "Discs" : "Resume"]); // 3.1.0 (M31Disc)
  else if (selected?.kind === "update" && selected.game.actionable) hints.push(["a", "Update"]);
  else if (steamPress === "retry") hints.push(["a", "Retry"]);
  else if (steamPress === "open") hints.push(["a", "Open Steam"]); // 2.2.0
  else if (steamPress === "sign_in") hints.push(["a", "Sign in"]); // 2.3.0
  else if (steamPress === "clear") hints.push(["a", steamClearHint(selected?.kind === "activity" ? selected.row.gameId ?? "" : "")]); // 2.4.0; 2.5.0: or finish installing
  else if (steamPress === "check") hints.push(["a", "Check why"]); // 2.4.0
  else if (selected?.kind === "notice" && coreNoticeAction(selected.notice)) hints.push(["a", coreNoticeAction(selected.notice)!]);
  else if (selected?.kind === "activity" || (selected?.kind === "update" && gameById(selected.game.id))
    || (selected?.kind === "notice" && model.opensNotice(selected.notice))) hints.push(["a", "Open"]);
  if (movable) hints.push(hint("move", "Reorder")); // 3.3.0
  if (sheetRows.length) hints.push(hint("options"));
  if (selected?.kind === "notice" && !updateNotice(selected.notice)) hints.push(hint("clear"));
  hints.push(hint("more")); // 2.5.0: Update all and Save a tour report
  hints.push(["lb", "Filter"], hint("back"));
  useHints(moving ? hints.slice(0, 2) : hints, PRIORITY, active && !model.confirmation && !sheet && !more);

  const pending = model.pending;
  return <motion.section className="core-activities-page" aria-label={t("Activities")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: SEC.base }}>
    <CoreStarfield />
    <div className="core-ap-main">
      <ClockHeader size="page" />
      <div className="core-ap-filters" role="tablist">
        {FILTERS.map((entry) => <button key={entry.id} type="button" role="tab" aria-selected={filter === entry.id}
          className={`core-pill core-ap-filter${filter === entry.id ? " is-active" : ""}`} onClick={() => { setFilter(entry.id); setFocused(undefined); }}>
          {t(entry.label)}<span className="core-ap-count">{counts[entry.id]}</span>
        </button>)}
      </div>
      {filter === "downloads" && queued.length > 0 && <p className="core-ap-queue-sum" role="status">{queueSummary(queued, say)}</p>}
      <div ref={list} className="core-ap-list">
        {!shown.length && <p className="core-ap-empty" role="status">{filter === "all" ? t("Nothing here yet, sir. Downloads, updates and notices will gather here.")
          : t("None of these right now.")}</p>}
        {shown.map((entry, i) => {
          const group = headingOf(entry);
          const heading = i === 0 || headingOf(shown[i - 1]) !== group;
          const groupCount = heading ? shown.filter((item) => headingOf(item) === group).length : 0;
          const fresh = entry.kind === "notice" && entry.notice.at > seenUntil;
          return <div key={entry.id} className="core-ap-frame">
            {heading && <div className="core-ap-section" role="presentation"><b>{headingText(group)}</b><span>{NOTES[group] ? t(NOTES[group]) : groupCount}</span></div>}
            <button type="button" data-sk={entry.id}
              className={`activity-row aster-row core-activity-row${selected?.id === entry.id ? " is-focused" : ""}${fresh ? " is-new" : ""}${moving === entry.id ? " is-moving" : ""}${leaveClass(entry)}`}
              data-notice={entry.kind === "notice" || undefined} aria-label={rowLabel(entry)} onFocus={() => setFocused(entry.id)}
              onClick={() => { if (!swipe.swiped()) model.activate(entry); }} {...swipe.handlers(entry)}>
              <EntryContent entry={entry} seenUntil={seenUntil} focused={selected?.id === entry.id} />
            </button>
          </div>;
        })}
      </div>
    </div>
    <OptionsSheet open={active && sheet} title="Options" subject={selected ? rowLabel(selected) : undefined} rows={sheetRows}
      priority={PRIORITY + 1} onClose={() => setSheet(false)} />
    <OptionsSheet open={active && more} title={t("More")} rows={moreRows} priority={PRIORITY + 1} onClose={() => setMore(false)} />
    {pending?.action?.kind === "cancel" && <ActionConfirmation key={pending.id} showCancel cancelLabel={t("No")}
      title={pending.action.confirmation?.title ?? t("Cancel this activity?")}
      description={pending.action.confirmation?.description ?? pending.title} confirmLabel={t("Yes")} priority={Layer.modal + 4}
      close={() => model.setConfirmation(undefined)} confirm={() => { model.setConfirmation(undefined); model.run(pending.action!.run); }} />}
  </motion.section>;
}
