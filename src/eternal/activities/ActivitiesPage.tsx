// The Activities page (Core 2.0.0, Vonn's 1.4.0 tour, board T15Activities): hold R3 from any screen outside a game.
// Renamed from notification history and rebuilt: Now (downloads and updates stay until they finish), Today and Earlier,
// with All, Downloads, Updates and Notices on L1/R1, each with its count. A opens, Y updates (hold: all), X clears one
// notice (hold: every notice in the filter), B goes back. It opens over whatever tab is showing, on the stars.
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { useHints, type Hint } from "../../components/Hints";
import { useScrollFocus } from "../../hooks";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useNotifications } from "../../notifications";
import { sound } from "../../sound";
import { gameById } from "../../store";
import { usePressHold } from "../hold";
import { CoreStarfield } from "../Starfield";
import { FooterHoldRing } from "../shell/CoreActivities";
import { coreNoticeAction } from "../storefront/afterBuy";
import { EntryContent, filterOf, GROUP_LABEL, groupOf, markNoticesSeen, noticesSeenUntil, pressSteamRow, rowLabel, steamRowAction, updateNotice, useActivityModel, type Entry, type Filter } from "./model";
import { closeActivitiesPage } from "./open";
import "../shell/core-activities.css";
import "./activities-page.css";

const PRIORITY = Layer.page + 2;
const HOLD_MS = 1200;
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" }, { id: "downloads", label: "Downloads" }, { id: "updates", label: "Updates" }, { id: "notices", label: "Notices" },
];
const NOTES: Record<string, string> = { now: "Downloads and updates stay until they finish", earlier: "Yesterday and before" };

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
  const clearAllHere = () => model.clearAll(filter === "all" ? undefined : (entry) => filterOf(entry) === filter);
  const hold = usePressHold({ action: "x", ms: HOLD_MS, onTap: () => model.clearEntry(selected), onDone: clearAllHere });
  const holdY = usePressHold({ action: "y", ms: HOLD_MS, onTap: () => model.updateEntry(selected), onDone: () => { model.updateAll(); } });
  useEffect(() => { if (!active || model.confirmation) { hold.cancel(); holdY.cancel(); } }, [active, model.confirmation]); // eslint-disable-line react-hooks/exhaustive-deps

  useInput((action, repeat, phase, origin, key) => {
    if (model.confirmation) return false;
    if (action === "x") return hold.handle(repeat, phase, origin, key);
    // 2.1.0: Y on a Steam download queued behind others starts it now (board T20Library).
    if (action === "y" && selected?.kind === "activity" && steamRowAction(selected.row) === "start") {
      if (!repeat) { sound.success(); pressSteamRow(selected.row); }
      return "silent";
    }
    if (action === "y") return model.actionable.length || selected?.kind === "update" ? holdY.handle(repeat, phase, origin, key) : "silent";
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
      case "a": return !repeat && selected ? model.activate(selected) : "silent";
      default: return "silent";
    }
  }, PRIORITY, active, (pressed) => hold.holdRepeat(pressed) || holdY.holdRepeat(pressed));

  const hints: Hint[] = [];
  const steamPress = selected?.kind === "activity" ? steamRowAction(selected.row) : undefined;
  if (selected?.kind === "activity" && selected.row.resume) hints.push(["a", "Resume"]);
  else if (steamPress === "retry") hints.push(["a", "Retry"]);
  else if (selected?.kind === "notice" && coreNoticeAction(selected.notice)) hints.push(["a", coreNoticeAction(selected.notice)!]);
  else if (selected?.kind === "activity" || (selected?.kind === "update" && gameById(selected.game.id))
    || (selected?.kind === "notice" && model.opensNotice(selected.notice))) hints.push(["a", "Open"]);
  if (steamPress === "start") hints.push(["y", "Start now"]);
  else if (model.actionable.length) hints.push(["y", holdY.holding ? "Hold to update all" : "Update"]);
  if (model.canCancel(selected)) hints.push(["x", "Cancel activity"]);
  else if (selected?.kind === "notice" || model.clearable.length) hints.push(["x", hold.holding ? "Hold to clear all" : "Clear"]);
  hints.push(["lb", "Filter"], ["b", "Back"]);
  useHints(hints, PRIORITY, active && !model.confirmation);

  const pending = model.pending;
  return <motion.section className="core-activities-page" aria-label={t("Activities")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: .2 }}>
    <CoreStarfield />
    <div className="core-ap-main">
      <h1 className="core-ap-h1">{t("Activities")}</h1>
      <div className="core-ap-filters" role="tablist">
        {FILTERS.map((entry) => <button key={entry.id} type="button" role="tab" aria-selected={filter === entry.id}
          className={`core-pill core-ap-filter${filter === entry.id ? " is-active" : ""}`} onClick={() => { setFilter(entry.id); setFocused(undefined); }}>
          {t(entry.label)}<span className="core-ap-count">{counts[entry.id]}</span>
        </button>)}
      </div>
      <div ref={list} className="core-ap-list">
        {!shown.length && <p className="core-ap-empty" role="status">{filter === "all" ? t("Nothing here yet, sir. Downloads, updates and notices will gather here.")
          : t("None of these right now.")}</p>}
        {shown.map((entry, i) => {
          const group = groupOf(entry);
          const heading = i === 0 || groupOf(shown[i - 1]) !== group;
          const groupCount = heading ? shown.filter((item) => groupOf(item) === group).length : 0;
          const fresh = entry.kind === "notice" && entry.notice.at > seenUntil;
          return <div key={entry.id} className="core-ap-frame">
            {heading && <div className="core-ap-section" role="presentation"><b>{t(GROUP_LABEL[group])}</b><span>{NOTES[group] ? t(NOTES[group]) : groupCount}</span></div>}
            <button type="button" data-sk={entry.id}
              className={`activity-row aster-row core-activity-row${selected?.id === entry.id ? " is-focused" : ""}${fresh ? " is-new" : ""}${hold.holding && entry.kind === "notice" && !updateNotice(entry.notice) && (filter === "all" || filterOf(entry) === filter) ? " is-clearing" : ""}`}
              aria-label={rowLabel(entry)} onFocus={() => setFocused(entry.id)} onClick={() => model.activate(entry)}>
              <EntryContent entry={entry} seenUntil={seenUntil} />
            </button>
          </div>;
        })}
      </div>
    </div>
    {active && <FooterHoldRing action="x" state={hold} />}
    {active && <FooterHoldRing action="y" state={holdY} />}
    {pending?.action?.kind === "cancel" && <ActionConfirmation key={pending.id} showCancel cancelLabel={t("No")}
      title={pending.action.confirmation?.title ?? t("Cancel this activity?")}
      description={pending.action.confirmation?.description ?? pending.title} confirmLabel={t("Yes")} priority={Layer.modal + 4}
      close={() => model.setConfirmation(undefined)} confirm={() => { model.setConfirmation(undefined); model.run(pending.action!.run); }} />}
  </motion.section>;
}
