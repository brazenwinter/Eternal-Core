// The Activities page (Core 2.0.0, Vonn's 1.4.0 tour, board T15Activities): hold R3 from any screen outside a game.
// Renamed from notification history and rebuilt: Now (downloads and updates stay until they finish), Today and Earlier,
// with All, Downloads, Updates and Notices on L1/R1, each with its count, L2/R2 the list's ends. B goes back. It opens over
// whatever tab is showing, on the stars.
// 2.3.0 (the controls map): A opens (on an update: updates), X opens the row's options (Clear, Clear all in this filter,
// Update, Start now, Cancel), Start updates everything, a sideways flick of the right stick or a finger's swipe clears a
// notice. Y is search and hold Y Jarvis, as everywhere (CoreControls); no hold X or hold Y any more.
// 2.4.0 (T23Activities): the same clock header as the drop at its top left (big time, date, weather, the Christmas line),
// rows with real times under Today, Yesterday and the day, and only the focused row's title scrolls.
// 3.4.0 (his 3.3.0 tour 19 and 20, board M34Activities, "Hold R3 for everything"): the same three groups as the drop, under the
// same clock: Needs you first (until he answers), Now (downloads, installs, updates, the song playing), then the rest by day with
// alike notices folded into one row; A opens a fold and nothing is dropped. The filters on L1/R1 narrow what the groups hold.
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { useHints, type Hint } from "../../components/Hints";
import { useScrollFocus } from "../../hooks";
import { t } from "../../i18n";
import { Layer, useInput, useRightStickFlick } from "../../input";
import { useNotifications } from "../../notifications";
import { sound } from "../../sound";
import { gameById, useStore } from "../../store";
import { usePlayerState } from "../music/playerEngine";
import { foldCount } from "./sortRules";
import { FoldContent, foldTitle, groupHeading, groupRows, MusicContent, type NoticeEntry } from "./groups";
import { CoreStarfield } from "../Starfield";
import { hint } from "../controls/map";
import { OptionsSheet } from "../controls/OptionsSheet";
import { activitySheetRows, useNoticeLeave, useSwipe } from "./controls";
import { coreNoticeAction } from "../storefront/afterBuy";
import { liveNoticeAction } from "../livetv/gameNotice"; // Core 3.5.0 (tour 32): "Watch" on a game notice
import { EntryContent, filterOf, markNoticesSeen, noticesSeenUntil, rowLabel, steamRowAction, useActivityModel, type Entry, type Filter } from "./model";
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
  const counts: Record<Filter, number> = { all: all.length, downloads: 0, updates: 0, notices: 0 };
  all.forEach((entry) => { counts[filterOf(entry)] += 1; });
  // 3.4.0 (M34Activities): the three groups, as in the drop.
  const keep = (entry: Entry) => filter === "all" || filterOf(entry) === filter;
  const song = usePlayerState(active).current;
  const [openFolds, setOpenFolds] = useState<readonly string[]>([]);
  const now = Date.now();
  const { rows: shown, needsCount } = groupRows({ notices: model.noticeEntries.filter((entry): entry is NoticeEntry => entry.kind === "notice" && keep(entry)),
    pinned: model.pinned.filter(keep), updates: model.updateEntries.filter(keep), song: filter === "all" && !!song, openFolds, now });
  const found = shown.findIndex((row) => row.id === focused);
  const index = Math.max(0, Math.min(found < 0 ? previous.current : found, shown.length - 1));
  const selectedRow = shown[index];
  const selected: Entry | undefined = selectedRow?.entry;
  useLayoutEffect(() => { previous.current = index; }, [index]);
  useScrollFocus(list, selectedRow?.id, { enabled: active });
  const toggleFold = (id: string) => { sound.open(); setOpenFolds((list) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id]); };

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
  const foldIds = new Set(selectedRow?.fold?.items.map((item) => item.id) ?? []);
  const sheetRows = selectedRow?.fold ? [
    { id: "open-fold", label: t(openFolds.includes(selectedRow.id) ? "Fold" : "Open"), detail: foldTitle(selectedRow.fold), run: () => toggleFold(selectedRow.id) },
    { id: "clear-fold", label: t("Clear these"), detail: t("{n} notices", { n: foldCount(selectedRow.fold) }), run: () => { model.clearAll((entry) => foldIds.has(entry.id)); } },
    ...activitySheetRows(model, undefined, clearAllHere, model.clearable.filter(inFilter).length),
  ] : activitySheetRows(model, selected, clearAllHere, model.clearable.filter(inFilter).length);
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
  const queued = shown.flatMap((row) => row.entry?.kind === "activity" && row.entry.row.queue ? [row.entry.row.queue] : []);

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
        if (!repeat && selectedRow?.fold) { toggleFold(selectedRow.id); return; }
        if (!repeat && selectedRow?.music) { sound.open(); close(); useStore.setState({ view: "music", detailsId: null }); return; }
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
  if (selectedRow?.fold) hints.push(["a", openFolds.includes(selectedRow.id) ? "Fold" : "Open"]);
  else if (selectedRow?.music) hints.push(["a", "Open"]);
  const steamPress = selected?.kind === "activity" ? steamRowAction(selected.row) : undefined;
  if (!selected) { /* a fold or the song: its A is above */ }
  else if (selected.kind === "activity" && selected.row.resume) hints.push(["a", selected.row.id.startsWith("core-playing:") ? "Discs" : "Resume"]); // 3.1.0 (M31Disc)
  else if (selected?.kind === "update" && selected.game.actionable) hints.push(["a", "Update"]);
  else if (steamPress === "retry") hints.push(["a", "Retry"]);
  else if (steamPress === "open") hints.push(["a", "Open Steam"]); // 2.2.0
  else if (steamPress === "sign_in") hints.push(["a", "Sign in"]); // 2.3.0
  else if (steamPress === "clear") hints.push(["a", steamClearHint(selected?.kind === "activity" ? selected.row.gameId ?? "" : "")]); // 2.4.0; 2.5.0: or finish installing
  else if (steamPress === "check") hints.push(["a", "Check why"]); // 2.4.0
  else if (selected?.kind === "notice" && coreNoticeAction(selected.notice)) hints.push(["a", coreNoticeAction(selected.notice)!]);
  else if (selected?.kind === "notice" && liveNoticeAction(selected.notice)) hints.push(["a", liveNoticeAction(selected.notice)!]); // 3.5.0
  else if (selected?.kind === "activity" || (selected?.kind === "update" && gameById(selected.game.id))
    || (selected?.kind === "notice" && model.opensNotice(selected.notice))) hints.push(["a", "Open"]);
  if (movable) hints.push(hint("move", "Reorder")); // 3.3.0
  if (sheetRows.length) hints.push(hint("options"));
  if (selected?.kind === "notice") hints.push(hint("clear")); // 3.5.0 (T34Activities): every notice clears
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
        {shown.map((row, i) => {
          const heading = i === 0 || shown[i - 1].heading !== row.heading;
          const groupCount = heading ? row.heading === "needs" ? needsCount : shown.filter((item) => item.heading === row.heading && !item.member).length : 0;
          const focusedHere = selectedRow?.id === row.id;
          const entry = row.entry;
          const section = heading && <div className="core-ap-section" role="presentation"><b>{groupHeading(row.heading, now)}</b>
            <span className={row.heading === "needs" ? "core-ap-needs" : undefined}>{NOTES[row.heading] ? t(NOTES[row.heading]) : groupCount}</span></div>;
          if (!entry) {
            const opened = !!row.fold && openFolds.includes(row.id);
            return <div key={row.id} className="core-ap-frame">
              {section}
              <button type="button" data-sk={row.id} className={`activity-row aster-row core-activity-row${row.fold ? " is-fold" : " is-music"}${opened ? " is-open" : ""}${focusedHere ? " is-focused" : ""}`}
                aria-label={row.fold ? foldTitle(row.fold) : song ? `${song.title}, ${song.artist ?? ""}` : t("Music")} aria-expanded={row.fold ? opened : undefined}
                onFocus={() => setFocused(row.id)} onClick={() => { if (row.fold) toggleFold(row.id); else { close(); useStore.setState({ view: "music", detailsId: null }); } }}>
                {row.fold ? <FoldContent fold={row.fold} /> : song ? <MusicContent title={song.title} artist={song.artist ?? ""} art={song.art ?? null}
                  position={song.position} paused={song.state === "paused"} /> : null}
              </button>
            </div>;
          }
          const fresh = entry.kind === "notice" && entry.notice.at > seenUntil;
          return <div key={row.id} className={`core-ap-frame${row.member ? " is-member" : ""}`}>
            {section}
            <button type="button" data-sk={row.id}
              className={`activity-row aster-row core-activity-row${focusedHere ? " is-focused" : ""}${fresh ? " is-new" : ""}${moving === entry.id ? " is-moving" : ""}${leaveClass(entry)}`}
              data-notice={entry.kind === "notice" || undefined} aria-label={rowLabel(entry)} onFocus={() => setFocused(row.id)}
              onClick={() => { if (!swipe.swiped()) model.activate(entry); }} {...swipe.handlers(entry)}>
              <EntryContent entry={entry} seenUntil={seenUntil} focused={focusedHere} />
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
