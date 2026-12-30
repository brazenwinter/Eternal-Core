// What Activities holds, shared by the drop-down from the clock (R3, ../shell/CoreActivities.tsx) and the full page
// (hold R3, ActivitiesPage.tsx), Core 2.0.0 (board T15Activities): downloads and updates sit in Now until they finish,
// notices fall into Today and Earlier, newest first. Moved here from CoreActivities.tsx (1.3.0 to 1.4.0), unchanged in
// what each row does: A opens the game or app, Y updates, X clears a notice (or cancels a download), hold X clears all.
import { useEffect, useState, type ReactNode } from "react";
import { useActivityRows, type ActivityRow } from "../../activityRows";
import { openAsterUpdates } from "../../asterUpdate";
import { ActivityArt, ActivityTitle, LAUNCHER_HINT } from "../../components/Activities";
import { AsterIcon } from "../../components/AsterIcon";
import { AsterProgress } from "../../components/AsterProgress";
import { SourceIcon } from "../../components/Glyph";
import { NoticeIcon } from "../../components/NotificationHistory";
import { Img } from "../../components/Img";
import { errorText, language, t } from "../../i18n";
import { clearNotificationHistory, noticeCategoryText, noticeText, removeNotification, useNotifications, type Notice } from "../../notifications";
import { sound } from "../../sound";
import { gameById, openGameDetails, startSteamUpdates, startStoreUpdate, toast, useStore } from "../../store";
import { useStoreUpdates, type StoreUpdate } from "../../storeUpdates";
import { SOURCE_NAME, speedText, timeLeft } from "../../util";
import { coreSteamRowPress } from "../devices/steamInstall";
import { steamPhase, steamRowPress } from "../devices/steamPhase";
import { agoText, collapseNotices, coreKeptNotice } from "../shell/notices";
import { downloadLines, installPhase } from "./downloadRules";
import { say, useQueueRows, type QueueRow } from "../downloads/queue"; // Core 3.3.0 (T25Queue): one queue for every store
import { downloadAside, downloadLine } from "../downloads/queueRules";
import { updateArtSources } from "./updateArt"; // 3.0.0 (review L6)
import { dayKey, dayLabel, rowWhen, type ClockFormat } from "./timeRules";
import { runCoreNotice } from "../storefront/afterBuy";
import { runProblemAction } from "../notices/problem"; // Core 3.0.0: A on a problem notice runs its fix
import { liveNoticeAction, runLiveNotice } from "../livetv/gameNotice"; // Core 3.5.0 (tour 32): A on a game notice plays its channel
import { openHealthPage } from "../system/health";
import { asNumber, asNumberRecord, readChoice, writeChoice } from "../system/pageChoices"; // Core 2.4.0
import { ServiceMark } from "../friends/icon"; // Core 3.3.0 (T25FriendsChat): the small mark says where a message came from
import { noticeService, openFriendsFor, opensFriends } from "../friends/noticeOpen"; // Core 3.3.0
import { usePlayingDiscs } from "../emulation/discs"; // Core 3.1.0 (board M31Disc)
import { needsYou } from "./sortRules"; // Core 3.4.0 (tour 20, board M34Activities)

export const NOTICE_LIMIT = 40;
/** Notices that stand for an update (Core's own, the Steam client, the Radeon driver): holding X keeps them. */
export const updateNotice = (notice: Notice) => notice.media?.open === "aster-update"
  || (coreKeptNotice(notice) && notice.media?.brand !== "saves"); // 3.3.0: what happened to a save is kept, but he can clear it
const stateLabels = {
  queued: "Queued", running: "In progress", processing: "In progress", paused: "Paused", stopping: "Canceling…",
};

export type Entry =
  | { kind: "activity"; id: string; row: QueueRow }
  | { kind: "update"; id: string; game: StoreUpdate; at: number }
  | { kind: "notice"; id: string; notice: Notice; count: number; ids: string[]; at: number };
export type Timed = Extract<Entry, { at: number }>;
export type Group = "now" | "today" | "earlier";
export type Filter = "all" | "downloads" | "updates" | "notices";

// When each update was first seen: the list orders updates and notices by time, and Aster keeps none for updates.
// Core 2.4.0: both marks live in the settings file (system/pageChoices.ts), so a wiped page storage doesn't make
// everything look new.
function readSeen(): Record<string, number> {
  return readChoice("activityUpdatesSeen", asNumberRecord) ?? {};
}
function updateSeenAt(updates: StoreUpdate[]) {
  const updatesSeen = readSeen();
  const now = Date.now();
  let changed = false;
  const next: Record<string, number> = {};
  for (const update of updates) {
    next[update.id] = updatesSeen[update.id] ?? now;
    if (!updatesSeen[update.id]) changed = true;
  }
  if (changed || Object.keys(updatesSeen).length !== updates.length) {
    writeChoice("activityUpdatesSeen", next);
    return next;
  }
  return updatesSeen;
}
/** Notices up to this time have been seen (the first time, everything already there counts). */
export function noticesSeenUntil() {
  return readChoice("activityNoticesSeen", asNumber) || (useNotifications.getState().history[0]?.at ?? 0);
}
export function markNoticesSeen(at: number) {
  if (readChoice("activityNoticesSeen", asNumber) === at) return;
  writeChoice("activityNoticesSeen", at);
}

/** Important enough for the clock to pulse: a failed install or download, and Core's own update. */
export const importantNotice = (notice: Notice) => notice.media?.open === "aster-update"
  || (notice.category === "installs" && notice.tone === "warn");

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
export function groupOf(entry: Entry): Group {
  if (entry.kind === "activity" || entry.kind === "update") return "now";
  return entry.at >= startOfToday() ? "today" : "earlier";
}
/** 2.4.0 (T23Activities): the heading a row sits under: Now, Today, Yesterday, then the day ("Sun, Dec 20").
 *  3.3.0 (T25Queue): downloads under Now, Next (in the queue's order) and Paused; updates not asked for yet under their own. */
export function headingOf(entry: Entry, now = Date.now()): string {
  return entry.kind === "activity" ? entry.row.queue?.place.section ?? "now" : entry.kind === "update" ? "updates" : dayKey(entry.at, now);
}
const SECTIONS: Record<string, string> = { now: "Now", next: "Next", paused: "Paused", updates: "Updates ready" };
export function headingText(key: string, now = Date.now()): string {
  return SECTIONS[key] ? t(SECTIONS[key]) : key === "today" || key === "yesterday" ? t(dayLabel(key, now)) : dayLabel(key, now, language());
}

/** His clock (Settings › General › Time format), and a minute tick so "1 min ago" stays true. */
export function useRowClock(): { format: ClockFormat; now: number } {
  const format = useStore((state) => state.settings?.aster?.timeFormat);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);
  return { format, now };
}
/** "3:00 AM", or for the focused row of today "3:00 AM · 1 min ago". 4.0.0: `short` (the drop) keeps the clock time only. */
function RowWhen({ at, focused, short }: { at: number; focused?: boolean; short?: boolean }) {
  const { format, now } = useRowClock();
  return <span className="core-activity-when">{rowWhen(at, now, { format, focused, short, ago: (when) => agoText(when, now), locale: language() })}</span>;
}
export function filterOf(entry: Entry): Exclude<Filter, "all"> {
  if (entry.kind === "activity") return "downloads";
  if (entry.kind === "update" || updateNotice(entry.notice)) return "updates";
  if (entry.notice.category === "installs" && entry.notice.tone === "good") return "downloads";
  return "notices";
}

/** The Steam row Core started that waits on a press of its own (Start now, Retry, 2.2.0: Open Steam, 2.3.0: Sign in), or
 *  undefined. */
export function steamRowAction(row: ActivityRow | undefined): ReturnType<typeof steamRowPress> {
  return row?.kind === "install" && row.gameId ? steamRowPress(row.gameId) : undefined;
}

/** Y on a Steam download queued behind others: Steam starts it now. A on one Steam didn't answer: tries again. */
export function pressSteamRow(row: ActivityRow): boolean {
  if (!row.gameId) return false;
  const game = gameById(row.gameId);
  return coreSteamRowPress(game ?? { id: row.gameId, name: row.title });
}

export function PinnedRow({ row, focused }: { row: QueueRow; focused?: boolean }) {
  if (row.id.startsWith("core-playing:")) return <PlayingDiscsRow row={row} focused={focused} />; // Core 3.1.0 (board M31Disc)
  return <TransferRow row={row} focused={focused} />;
}

/** Core 3.1.0 (board M31Disc): "Playing · Disc 1 of 3", no bar; A opens its discs (emulation/discs.tsx). */
function PlayingDiscsRow({ row, focused }: { row: ActivityRow; focused?: boolean }) {
  return <>
    <ActivityArt item={row} />
    <span className="activity-row-information">
      <span className="activity-row-heading"><ActivityTitle title={row.title} still={!focused} /></span>
      <span className="activity-row-detail">{row.secondary}</span>
    </span>
  </>;
}

function TransferRow({ row, focused }: { row: QueueRow; focused?: boolean }) {
  // 3.3.0 (T25Queue): who downloads it and how far, how long is left at the right, or its number in the queue.
  const queue = row.queue;
  const line = queue && downloadLine(queue.download, say);
  const coreSteam = row.kind === "install" && !!row.gameId && !!steamPhase(row.gameId);
  // 2.5.0 (T24Activities): every byte down, not installed yet: the bar breathes and the line says what it waits for.
  const phase = installPhase(row);
  const phaseLine = phase && !row.id.startsWith("core-staged:") ? phase.waiting ?? t("Installing") : null;
  const aside = queue && !phase ? downloadAside(queue.download, timeLeft) : undefined;
  return <>
    <ActivityArt item={row} />
    <span className="activity-row-information">
      <span className="activity-row-heading"><ActivityTitle title={row.title} still={!focused} />
        <span className={`activity-speed core-activity-pinned${queue?.place.number ? " core-queue-number" : ""}`}>
          {queue ? aside : row.progress ? `${Math.round(100 * row.progress.done / Math.max(1, row.progress.total))}%`
            : row.speed ? speedText(row.speed) : row.state === "queued" && !coreSteam ? t("Next") : null}
        </span>
      </span>
      {row.download ? <span className="activity-row-heading activity-row-detail">
        <ActivityTitle title={row.download.title} still={!focused} />
        {!!row.download.speed && <span className="activity-speed">{speedText(row.download.speed)}</span>}
      </span> : <span className="activity-row-detail">{phaseLine ?? line ?? <>{row.secondary ?? t(stateLabels[row.state])}{row.speed ? ` · ${speedText(row.speed)}` : ""}</>}</span>}
      {(row.state === "queued" || queue && queue.place.section !== "now") && !row.progress
        ? <span className="activity-no-progress" aria-hidden="true" />
        : <span className="core-activity-bar" data-installing={phase ? "" : undefined}>
          <AsterProgress label={row.title} value={row.progress?.done} total={row.progress?.total} />
        </span>}
    </span>
  </>;
}

export function UpdateRow({ game, twoLine, focused }: { game: StoreUpdate; twoLine?: boolean; focused?: boolean }) {
  const storeIcon = <SourceIcon source={game.source} />;
  const when = game.scheduledAt ? ` · ${t("Steam scheduled it for {date}", { date: new Intl.DateTimeFormat(language(),
    { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(game.scheduledAt * 1000) })}` : "";
  const hint = !game.actionable && LAUNCHER_HINT[game.source] ? ` · ${t(LAUNCHER_HINT[game.source]!)}` : "";
  // 3.0.0 (review L6): real art through Core's loader (local covers too), the store's icon as the fallback; never a blank square.
  const art = updateArtSources(game, gameById(game.id));
  return <>
    <span className="activity-art" aria-hidden="true">{art.length
      ? <Img className="activity-art-image" srcs={art} fallback={storeIcon} edge={160} cacheLocalCover decodeBeforeReveal /> : storeIcon}
    </span>
    <span className="activity-row-information core-update-info">
      {!twoLine && <span className="core-activity-kind">{t("Update ready")} · {SOURCE_NAME[game.source]}</span>}
      <ActivityTitle title={game.title} still={!focused} />
      {twoLine ? <span className="activity-row-detail">{t("Update ready")} · {SOURCE_NAME[game.source]}{when + hint}</span>
        : (when || hint) && <span className="activity-row-detail">{(when + hint).replace(/^ · /, "")}</span>}
    </span>
    {game.actionable && <span className="core-activity-update" role="img" aria-label={t("Update")}><AsterIcon name="libraryRefresh" /></span>}
  </>;
}

export function NoticeRow({ notice, count, fresh, twoLine, focused, now }: { notice: Notice; count: number; fresh: boolean; twoLine?: boolean; focused?: boolean;
  /** 2.5.0: the notice dropping under the clock says "Now" instead of its time (NoticeDrop.tsx). */
  now?: boolean }) {
  // 2.4.0 (T23Activities): a download notice names the game, with its cover, over one plain line.
  const download = downloadLines(notice, (id) => gameById(id)?.name);
  const game = download && notice.media?.gameId ? gameById(notice.media.gameId) : undefined;
  const title = download?.title ?? noticeText(notice);
  // 3.3.0: a friend's notice doesn't say its name or game twice ("Rhea is online" over "Rhea").
  const repeats = !!noticeService(notice) && !!notice.media?.detail && noticeText(notice).includes(notice.media.detail);
  const detail = download?.detail ?? (notice.media?.detail && !repeats && notice.media.detail !== noticeText(notice) ? notice.media.detail : noticeCategoryText(notice));
  const art = game ? [...(game.art.squareCover ?? []), ...game.art.cover] : [];
  const icon = art.length
    ? <span className="activity-art" aria-hidden="true"><Img className="activity-art-image" srcs={art} fallback={<NoticeIcon notice={notice} />} edge={160} cacheLocalCover decodeBeforeReveal /></span>
    : <span className="activity-art core-activity-notice-art" aria-hidden="true"><NoticeIcon notice={notice} /></span>;
  // 2.1.0, the drop-down under the clock (T20Activities): the title over one line of detail, the time at the right; the
  // row's own tint and crimson edge say it's new.
  if (twoLine) return <>
    {icon}
    <span className="activity-row-information">
      <ActivityTitle title={title} still={!focused} />
      <span className="activity-row-detail">{detail}{count > 1 ? ` · ${t("{n} times", { n: count })}` : ""}</span>
    </span>
    {liveNoticeAction(notice) ? <span className="core-activity-when is-action">{t(liveNoticeAction(notice)!)}</span>
      : notice.media?.kind === "invite" && !now ? <span className="core-activity-when is-action">{t("Answer")}</span>
      : now ? noticeService(notice) ? <ServiceMark service={noticeService(notice)!} /> : <span className="core-activity-when">{t("Now")}</span> : <RowWhen at={notice.at} focused={focused} short />}
  </>;
  return <>
    {icon}
    <span className="activity-row-information">
      <span className="core-activity-kind">{fresh && <span className="core-activity-new" role="img" aria-label={t("New")} />}{noticeCategoryText(notice)}</span>
      <ActivityTitle title={title} still={!focused} />
      <span className="activity-row-detail">{detail !== noticeCategoryText(notice) ? `${detail} · ` : ""}{count > 1 ? t("{n} times", { n: count }) : ""}</span>
    </span>
    <RowWhen at={notice.at} focused={focused} />
  </>;
}

/** A section's small heading (Now, Today, Earlier); not a stop for the D-pad. */
export function Section({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="core-activity-section" role="presentation"><span>{children}</span>{aside && <span className="core-activity-section-aside">{aside}</span>}</div>;
}

export const GROUP_LABEL: Record<Group, string> = { now: "Now", today: "Today", earlier: "Earlier" };

export function rowLabel(entry: Entry) {
  if (entry.kind === "notice") {
    const download = downloadLines(entry.notice, (id) => gameById(id)?.name);
    return download ? `${download.title}, ${download.detail}` : noticeText(entry.notice);
  }
  return entry.kind === "activity" ? entry.row.title : entry.game.actionable ? t("Update {name}", { name: entry.game.title }) : entry.game.title;
}

/** Everything in Activities, in order (Now, then Today, then Earlier), and what each button does on a row. */
export function useActivityModel(_active: boolean, close: () => void) {
  const playing = usePlayingDiscs(close); // Core 3.1.0 (board M31Disc): the game you're playing, with its discs
  const transfers = useQueueRows(useActivityRows()); // 3.3.0: downloads first, in the queue's order
  const rows = playing.length ? [...playing, ...transfers] : transfers;
  const updates = useStoreUpdates((state) => state.list); // 3.5.0: Aster 1.3 scans in the top bar (useStoreUpdateScan)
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
  // 3.5.0 (his 3.4.0 tour 7, board T34Activities "Everything can be cleared, also health, backup and driver notices. The
  // problem itself stays in Health."): every notice can be cleared, Needs you and Core's own kept ones too (3.4.0 left them).
  const clearable = noticeEntries;
  const pending = rows.find((row) => row.id === confirmation);
  // 3.4.0 (code check N0291, N0971): the question closes, and the page answers the controller again, once that download
  // can no longer be cancelled (it finished, failed or moved on) while "Cancel?" was open.
  useEffect(() => {
    if (confirmation && pending?.action?.kind !== "cancel") setConfirmation(undefined);
  }, [confirmation, pending?.action?.kind]);

  const run = (action: NonNullable<ActivityRow["action"]>["run"]) => {
    void Promise.resolve().then(action).catch((error) => toast(errorText(error), "warn"));
  };
  const opensNotice = (notice: Notice) => !!liveNoticeAction(notice) || opensFriends(notice) || notice.media?.open === "aster-update" || notice.media?.open === "core-health" || !!(notice.media?.gameId && gameById(notice.media.gameId));
  const activate = (entry: Entry) => {
    if (entry.kind === "update") {
      const game = gameById(entry.game.id);
      if (!game) return "edge" as const;
      close();
      openGameDetails(game);
      return;
    }
    if (entry.kind === "notice") {
      // 3.4.0 (M34Activities): a Needs you notice is answered by this press, so it leaves the list.
      if (needsYou(entry.notice)) window.setTimeout(() => entry.ids.forEach(removeNotification), 0);
      if (runCoreNotice(entry.notice) || runProblemAction(entry.notice)) return "silent" as const;
      if (runLiveNotice(entry.notice, close)) return; // 3.5.0 (tour 32)
      if (entry.notice.media?.open === "aster-update") { close(); openAsterUpdates(); return; }
      if (entry.notice.media?.open === "core-health") { close(); openHealthPage(); return; }
      if (opensFriends(entry.notice)) { close(); openFriendsFor(entry.notice); return; } // 3.3.0
      const game = entry.notice.media?.gameId ? gameById(entry.notice.media.gameId) : undefined;
      if (!game) return "edge" as const;
      close();
      openGameDetails(game);
      return;
    }
    if (entry.row.resume) { entry.row.resume(); return "silent" as const; }
    // 2.1.0: A on a Steam row Steam didn't answer tries again (Start now is Y). 2.2.0: A on "Steam needs you" opens Steam.
    // 2.3.0: A on a held row tries again; A on "Sign in to Steam in Settings" goes there.
    // 2.4.0: A closes the game in the way of the quiet restart (his press), or checks why after 20 s without change.
    const steamPress = steamRowAction(entry.row);
    if ((steamPress === "retry" || steamPress === "open" || steamPress === "sign_in" || steamPress === "clear" || steamPress === "check") && pressSteamRow(entry.row)) {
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
    if (!only) clearNotificationHistory();
    else targets.forEach((entry) => entry.ids.forEach(removeNotification));
    return true;
  };
  return { rows, pinned, updateEntries, noticeEntries, entries, history, actionable, updating, clearable, pending, confirmation, setConfirmation,
    run, opensNotice, activate, updateAll, updateEntry, canCancel, clearEntry, clearAll };
}

/** The row's button content, whatever its kind. */
/** 2.4.0: only the focused row's title scrolls (after a pause); the others end in an ellipsis. */
export function EntryContent({ entry, seenUntil, twoLine, focused }: { entry: Entry; seenUntil: number; twoLine?: boolean; focused?: boolean }) {
  return entry.kind === "activity" ? <PinnedRow row={entry.row} focused={focused} /> : entry.kind === "update" ? <UpdateRow game={entry.game} twoLine={twoLine} focused={focused} />
    : <NoticeRow notice={entry.notice} count={entry.count} fresh={entry.notice.at > seenUntil} twoLine={twoLine} focused={focused} />;
}
