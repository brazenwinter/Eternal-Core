// What Activities holds, shared by the drop-down from the clock (R3, ../shell/CoreActivities.tsx) and the full page
// (hold R3, ActivitiesPage.tsx), Core 2.0.0 (board T15Activities): downloads and updates sit in Now until they finish,
// notices fall into Today and Earlier, newest first. Moved here from CoreActivities.tsx (1.3.0 to 1.4.0), unchanged in
// what each row does: A opens the game or app, Y updates, X clears a notice (or cancels a download), hold X clears all.
import { useState, type ReactNode } from "react";
import { useActivityRows, type ActivityRow } from "../../activityRows";
import { openAsterUpdates } from "../../asterUpdate";
import { ActivityArt, ActivityTitle, LAUNCHER_HINT } from "../../components/Activities";
import { AsterIcon } from "../../components/AsterIcon";
import { AsterProgress } from "../../components/AsterProgress";
import { SourceIcon } from "../../components/Glyph";
import { NoticeIcon } from "../../components/NotificationHistory";
import { errorText, language, t } from "../../i18n";
import { clearNotificationHistory, noticeCategoryText, noticeText, removeNotification, useNotifications, type Notice } from "../../notifications";
import { sound } from "../../sound";
import { gameById, openGameDetails, startSteamUpdates, startStoreUpdate, toast, useStore } from "../../store";
import { useStoreUpdates, type StoreUpdate } from "../../storeUpdates";
import { SOURCE_NAME, speedText, timeLeft } from "../../util";
import { coreSteamRowPress } from "../devices/steamInstall";
import { steamPhase, steamRowPress } from "../devices/steamPhase";
import { agoText, collapseNotices, coreKeptNotice } from "../shell/notices";
import { runCoreNotice } from "../storefront/afterBuy";
import { openHealthPage } from "../system/health";

export const NOTICE_LIMIT = 40;
/** Notices that stand for an update (Core's own, the Steam client, the Radeon driver): holding X keeps them. */
export const updateNotice = (notice: Notice) => notice.media?.open === "aster-update" || coreKeptNotice(notice);
const stateLabels = {
  queued: "Queued", running: "In progress", processing: "In progress", paused: "Paused", stopping: "Canceling…",
};

export type Entry =
  | { kind: "activity"; id: string; row: ActivityRow }
  | { kind: "update"; id: string; game: StoreUpdate; at: number }
  | { kind: "notice"; id: string; notice: Notice; count: number; ids: string[]; at: number };
export type Timed = Extract<Entry, { at: number }>;
export type Group = "now" | "today" | "earlier";
export type Filter = "all" | "downloads" | "updates" | "notices";

// When each update was first seen: the list orders updates and notices by time, and Aster keeps none for updates.
const SEEN_KEY = "core.activityUpdatesSeen";
const SEEN_NOTICES_KEY = "core.activityNoticesSeen";
function readSeen(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") ?? {}; } catch { return {}; }
}
let updatesSeen = readSeen();
function updateSeenAt(updates: StoreUpdate[]) {
  const now = Date.now();
  let changed = false;
  const next: Record<string, number> = {};
  for (const update of updates) {
    next[update.id] = updatesSeen[update.id] ?? now;
    if (!updatesSeen[update.id]) changed = true;
  }
  if (changed || Object.keys(updatesSeen).length !== updates.length) {
    updatesSeen = next;
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* the session keeps them */ }
  }
  return updatesSeen;
}
/** Notices up to this time have been seen (the first time, everything already there counts). */
export function noticesSeenUntil() {
  return Number(localStorage.getItem(SEEN_NOTICES_KEY)) || (useNotifications.getState().history[0]?.at ?? 0);
}
export function markNoticesSeen(at: number) {
  try { localStorage.setItem(SEEN_NOTICES_KEY, String(at)); } catch { /* the session keeps it */ }
}

/** Important enough for the clock to pulse: a failed install or download, and Core's own update. */
export const importantNotice = (notice: Notice) => notice.media?.open === "aster-update"
  || (notice.category === "installs" && notice.tone === "warn");

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
export function groupOf(entry: Entry): Group {
  if (entry.kind === "activity" || entry.kind === "update") return "now";
  return entry.at >= startOfToday() ? "today" : "earlier";
}
export function filterOf(entry: Entry): Exclude<Filter, "all"> {
  if (entry.kind === "activity") return "downloads";
  if (entry.kind === "update" || updateNotice(entry.notice)) return "updates";
  if (entry.notice.category === "installs" && entry.notice.tone === "good") return "downloads";
  return "notices";
}

/** 2.1.0 (board T20Library): a download under way reads "42% · 12.3 MB/s · 8 min left", as on the tile. */
function transferLine(row: ActivityRow, update: boolean): string | undefined {
  if (row.kind !== "install" || row.state !== "running" || update || row.progress?.unit !== "bytes" || !row.speed) return undefined;
  const { done, total } = row.progress;
  if (total <= 0 || done >= total) return undefined;
  return [`${Math.round(100 * done / total)}%`, speedText(row.speed), timeLeft((total - done) / row.speed)].join(" · ");
}

/** The Steam row Core started that waits on a press of its own (Start now, Retry, 2.2.0: Open Steam, 2.3.0: Sign in), or
 *  undefined. */
export function steamRowAction(row: ActivityRow | undefined): "start" | "retry" | "open" | "sign_in" | undefined {
  return row?.kind === "install" && row.gameId ? steamRowPress(row.gameId) : undefined;
}

/** Y on a Steam download queued behind others: Steam starts it now. A on one Steam didn't answer: tries again. */
export function pressSteamRow(row: ActivityRow): boolean {
  if (!row.gameId) return false;
  const game = gameById(row.gameId);
  return coreSteamRowPress(game ?? { id: row.gameId, name: row.title });
}

export function PinnedRow({ row }: { row: ActivityRow }) {
  const update = useStore((state) => !!(row.gameId && state.installs[row.gameId]?.update));
  const line = transferLine(row, update);
  const coreSteam = row.kind === "install" && !!row.gameId && !!steamPhase(row.gameId);
  return <>
    <ActivityArt item={row} />
    <span className="activity-row-information">
      <span className="activity-row-heading"><ActivityTitle title={row.title} />
        <span className="activity-speed core-activity-pinned">
          {row.progress ? `${Math.round(100 * row.progress.done / Math.max(1, row.progress.total))}%`
            : row.speed ? speedText(row.speed) : row.state === "queued" && !coreSteam ? t("Next") : null}
        </span>
      </span>
      {row.download ? <span className="activity-row-heading activity-row-detail">
        <ActivityTitle title={row.download.title} />
        {!!row.download.speed && <span className="activity-speed">{speedText(row.download.speed)}</span>}
      </span> : <span className="activity-row-detail">{line ?? <>{row.secondary ?? t(stateLabels[row.state])}{row.speed ? ` · ${speedText(row.speed)}` : ""}</>}</span>}
      {row.state === "queued" && !row.progress
        ? <span className="activity-no-progress" aria-hidden="true" />
        : <AsterProgress label={row.title} value={row.progress?.done} total={row.progress?.total} />}
    </span>
  </>;
}

export function UpdateRow({ game, twoLine }: { game: StoreUpdate; twoLine?: boolean }) {
  const storeIcon = <SourceIcon source={game.source} />;
  const when = game.scheduledAt ? ` · ${t("Steam scheduled it for {date}", { date: new Intl.DateTimeFormat(language(),
    { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(game.scheduledAt * 1000) })}` : "";
  const hint = !game.actionable && LAUNCHER_HINT[game.source] ? ` · ${t(LAUNCHER_HINT[game.source]!)}` : "";
  return <>
    <span className="activity-art" aria-hidden="true">{game.coverUrl
      ? <img className="activity-art-image" src={game.coverUrl} alt="" /> : storeIcon}
    </span>
    <span className="activity-row-information">
      {!twoLine && <span className="core-activity-kind">{t("Update ready")} · {SOURCE_NAME[game.source]}</span>}
      <ActivityTitle title={game.title} />
      {twoLine ? <span className="activity-row-detail">{t("Update ready")} · {SOURCE_NAME[game.source]}{when + hint}</span>
        : (when || hint) && <span className="activity-row-detail">{(when + hint).replace(/^ · /, "")}</span>}
    </span>
    {game.actionable && <span className="core-activity-update" role="img" aria-label={t("Update")}><AsterIcon name="libraryRefresh" /></span>}
  </>;
}

export function NoticeRow({ notice, count, fresh, twoLine }: { notice: Notice; count: number; fresh: boolean; twoLine?: boolean }) {
  const detail = notice.media?.detail && notice.media.detail !== noticeText(notice) ? notice.media.detail : noticeCategoryText(notice);
  // 2.1.0, the drop-down under the clock (T20Activities): the title over one line of detail, the time at the right; the
  // row's own tint and crimson edge say it's new.
  if (twoLine) return <>
    <span className="activity-art core-activity-notice-art" aria-hidden="true"><NoticeIcon notice={notice} /></span>
    <span className="activity-row-information">
      <ActivityTitle title={noticeText(notice)} />
      <span className="activity-row-detail">{detail}{count > 1 ? ` · ${t("{n} times", { n: count })}` : ""}</span>
    </span>
    <span className="core-activity-when">{agoText(notice.at)}</span>
  </>;
  return <>
    <span className="activity-art core-activity-notice-art" aria-hidden="true"><NoticeIcon notice={notice} /></span>
    <span className="activity-row-information">
      <span className="core-activity-kind">{fresh && <span className="core-activity-new" role="img" aria-label={t("New")} />}{noticeCategoryText(notice)}</span>
      <ActivityTitle title={noticeText(notice)} />
      <span className="activity-row-detail">{detail !== noticeCategoryText(notice) ? `${detail} · ` : ""}{count > 1 ? t("{n} times", { n: count }) : ""}</span>
    </span>
    <span className="core-activity-when">{agoText(notice.at)}</span>
  </>;
}

/** A section's small heading (Now, Today, Earlier); not a stop for the D-pad. */
export function Section({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="core-activity-section" role="presentation"><span>{children}</span>{aside && <span className="core-activity-section-aside">{aside}</span>}</div>;
}

export const GROUP_LABEL: Record<Group, string> = { now: "Now", today: "Today", earlier: "Earlier" };

export function rowLabel(entry: Entry) {
  return entry.kind === "activity" ? entry.row.title : entry.kind === "update"
    ? entry.game.actionable ? t("Update {name}", { name: entry.game.title }) : entry.game.title : noticeText(entry.notice);
}

/** Everything in Activities, in order (Now, then Today, then Earlier), and what each button does on a row. */
export function useActivityModel(active: boolean, close: () => void) {
  const rows = useActivityRows();
  const updates = useStoreUpdates(active);
  const installs = useStore((state) => state.installs);
  const history = useNotifications((state) => state.history);
  const [confirmation, setConfirmation] = useState<string>();

  // Updates already running show as pinned transfers, not as updates waiting.
  const updating = new Set(rows.filter((row) => {
    if (row.kind !== "install" || !row.gameId) return false;
    const game = gameById(row.gameId);
    return !!installs[row.gameId]?.update || !!game?.installed && (game.source === "steam" || game.source === "xbox");
  }).map((row) => row.gameId));
  const waiting = updates.filter((game) => !updating.has(game.id));
  const actionable = waiting.filter((game) => game.actionable);
  const seen = updateSeenAt(updates);
  const updateEntries: Timed[] = waiting.map((game): Timed => ({ kind: "update", id: `update:${game.id}`, game, at: seen[game.id] ?? Date.now() }))
    .sort((a, b) => b.at - a.at);
  const noticeEntries = collapseNotices(history.slice(0, NOTICE_LIMIT * 2)).slice(0, NOTICE_LIMIT)
    .map(({ notice, count, ids }): Extract<Entry, { kind: "notice" }> => ({ kind: "notice", id: `notice:${notice.id}`, notice, count, ids, at: notice.at }));
  const pinned: Entry[] = rows.map((row) => ({ kind: "activity", id: row.id, row }));
  const entries: Entry[] = [...pinned, ...updateEntries, ...noticeEntries];
  const clearable = noticeEntries.filter((entry) => !updateNotice(entry.notice));
  const pending = rows.find((row) => row.id === confirmation);

  const run = (action: NonNullable<ActivityRow["action"]>["run"]) => {
    void Promise.resolve().then(action).catch((error) => toast(errorText(error), "warn"));
  };
  const opensNotice = (notice: Notice) => notice.media?.open === "aster-update" || notice.media?.open === "core-health" || !!(notice.media?.gameId && gameById(notice.media.gameId));
  const activate = (entry: Entry) => {
    if (entry.kind === "update") {
      const game = gameById(entry.game.id);
      if (!game) return "edge" as const;
      close();
      openGameDetails(game);
      return;
    }
    if (entry.kind === "notice") {
      if (runCoreNotice(entry.notice)) return "silent" as const;
      if (entry.notice.media?.open === "aster-update") { close(); openAsterUpdates(); return; }
      if (entry.notice.media?.open === "core-health") { close(); openHealthPage(); return; }
      const game = entry.notice.media?.gameId ? gameById(entry.notice.media.gameId) : undefined;
      if (!game) return "edge" as const;
      close();
      openGameDetails(game);
      return;
    }
    if (entry.row.kind === "install" && entry.row.state === "queued" && entry.id.startsWith("install:") && updating.has(entry.row.gameId)) return "silent" as const;
    if (entry.row.resume) { entry.row.resume(); return "silent" as const; }
    // 2.1.0: A on a Steam row Steam didn't answer tries again (Start now is Y). 2.2.0: A on "Steam needs you" opens Steam.
    // 2.3.0: A on a held row tries again; A on "Sign in to Steam in Settings" goes there.
    const steamPress = steamRowAction(entry.row);
    if ((steamPress === "retry" || steamPress === "open" || steamPress === "sign_in") && pressSteamRow(entry.row)) {
      if (steamPress === "sign_in") close();
      return "silent" as const;
    }
    close();
    entry.row.open();
  };
  const updateAll = () => {
    if (!actionable.length) { sound.edge(); return false; }
    sound.success();
    void startSteamUpdates(actionable.filter((game) => game.source === "steam"));
    actionable.filter((game) => game.source !== "steam").forEach(startStoreUpdate);
    return true;
  };
  const updateEntry = (entry: Entry | undefined) => {
    if (entry?.kind !== "update" || !entry.game.actionable) { sound.edge(); return; }
    startStoreUpdate(entry.game);
  };
  const canCancel = (entry: Entry | undefined) => entry?.kind === "activity" && entry.row.action?.kind === "cancel";
  const clearEntry = (entry: Entry | undefined) => {
    if (entry?.kind === "activity" && canCancel(entry)) { setConfirmation(entry.id); return; }
    if (entry?.kind !== "notice") { sound.edge(); return; }
    sound.erase();
    entry.ids.forEach(removeNotification);
  };
  const clearAll = (only?: (entry: Extract<Entry, { kind: "notice" }>) => boolean) => {
    const targets = only ? clearable.filter(only) : clearable;
    if (!targets.length) { sound.edge(); return false; }
    sound.success();
    if (!only && clearable.length === noticeEntries.length && history.every((notice) => !updateNotice(notice))) clearNotificationHistory();
    else if (!only) history.filter((notice) => !updateNotice(notice)).forEach((notice) => removeNotification(notice.id));
    else targets.forEach((entry) => entry.ids.forEach(removeNotification));
    return true;
  };
  return { rows, pinned, updateEntries, noticeEntries, entries, history, actionable, updating, clearable, pending, confirmation, setConfirmation,
    run, opensNotice, activate, updateAll, updateEntry, canCancel, clearEntry, clearAll };
}

/** The row's button content, whatever its kind. */
export function EntryContent({ entry, seenUntil, twoLine }: { entry: Entry; seenUntil: number; twoLine?: boolean }) {
  return entry.kind === "activity" ? <PinnedRow row={entry.row} /> : entry.kind === "update" ? <UpdateRow game={entry.game} twoLine={twoLine} />
    : <NoticeRow notice={entry.notice} count={entry.count} fresh={entry.notice.at > seenUntil} twoLine={twoLine} />;
}
