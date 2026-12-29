// Core 3.4.0 (his 3.3.0 tour 19 and 20, board M34Activities): Activities in three groups, shared by the drop (R3,
// shell/CoreActivities.tsx) and the page (hold R3, ActivitiesPage.tsx). Needs you first (until he answers), then Now
// (downloads, installs, updates, the song playing), then the rest by day with alike notices folded into one row that A opens.
// Nothing is dropped: a fold opens to show every notice in it.
import { t, language } from "../../i18n";
import { NoticeIcon } from "../../components/NotificationHistory";
import { noticeText } from "../../notifications";
import { gameById } from "../../store";
import type { Entry } from "./model";
import { dayKey, dayLabel } from "./timeRules";
import { arrangeNotices, foldCount, namesLine, type Fold } from "./sortRules";

/** 3.4.0 (board M34Activities): one row of the drop: a notice, download or update (entry), a fold of alike notices, or the
 *  song playing. `heading`: "needs", "now" or the day's key. */
export type NoticeEntry = Extract<Entry, { kind: "notice" }>;
export type DropRow = { id: string; heading: string; entry?: Entry; fold?: Fold<NoticeEntry>; music?: true; member?: boolean };

const clockOf = (at: number) => new Intl.DateTimeFormat(language(), { hour: "numeric", minute: "2-digit" }).format(at);

/** "4 achievements in Harbor Lights", "3 games updated", "2 friends came online". */
export function foldTitle(fold: Fold<NoticeEntry>): string {
  const n = foldCount(fold);
  if (fold.kind === "achievements") return fold.subject ? t("{n} achievements in {game}", { n, game: fold.subject }) : t("{n} achievements", { n });
  if (fold.kind === "friends") return t("{n} friends came online", { n });
  const updated = fold.items.every((item) => /updat/i.test(noticeText(item.notice)));
  return updated ? t("{n} games updated", { n }) : t("{n} games ready", { n });
}

export function FoldContent({ fold }: { fold: Fold<NoticeEntry> }) {
  const newest = fold.items[0].notice;
  const detail = fold.kind === "achievements" ? t("Last: {name}, {time}", { name: noticeText(newest), time: clockOf(newest.at) })
    : namesLine(fold.items.map((item) => (item.notice.media?.gameId && gameById(item.notice.media.gameId)?.name) || item.notice.media?.detail || noticeText(item.notice)),
      { and: t("and"), more: t("{n} more") });
  return <>
    <span className="activity-art core-activity-notice-art" aria-hidden="true"><NoticeIcon notice={newest} /></span>
    <span className="activity-row-information">
      <span className="activity-title">{foldTitle(fold)}</span>
      <span className="activity-row-detail">{detail}</span>
    </span>
    <span className="core-activity-when">{fold.kind === "achievements" ? String(foldCount(fold)) : clockOf(fold.at)}</span>
  </>;
}

export function MusicContent({ title, artist, art, position, paused }: { title: string; artist: string; art: string | null; position: number; paused: boolean }) {
  const seconds = Math.max(0, Math.floor(position || 0));
  return <>
    <span className="activity-art" aria-hidden="true">{art ? <img className="activity-art-image" src={art} alt="" draggable={false} /> : null}</span>
    <span className="activity-row-information">
      <span className="activity-title">{title}</span>
      <span className="activity-row-detail">{paused ? `${artist ? `${artist} · ` : ""}${t("Paused")}` : artist}</span>
    </span>
    <span className="core-activity-when">{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}</span>
  </>;
}

/** The three groups as rows. `notices`: every notice to show (the drop adds banners still passing); `pinned`: what's
 *  running now; `updates`: updates waiting; `song`: the song playing; `openFolds`: the folds A has opened. */
export function groupRows(input: { notices: readonly NoticeEntry[]; pinned: readonly Entry[]; updates: readonly Entry[]; song: boolean;
  openFolds: readonly string[]; now: number }): { rows: DropRow[]; needsCount: number } {
  const arranged = arrangeNotices(input.notices, (at) => dayKey(at, input.now));
  const rows: DropRow[] = [
    ...arranged.needs.map((entry): DropRow => ({ id: entry.id, heading: "needs", entry })),
    ...input.pinned.map((entry): DropRow => ({ id: entry.id, heading: "now", entry })),
    ...(input.song ? [{ id: "music:now", heading: "now", music: true } as DropRow] : []),
    ...input.updates.map((entry): DropRow => ({ id: entry.id, heading: "now", entry })),
    ...arranged.days.flatMap((day) => day.rows.flatMap((row): DropRow[] => {
      if (row.type === "notice") return [{ id: row.item.id, heading: day.key, entry: row.item }];
      const id = `fold:${row.fold.key}`;
      const members = input.openFolds.includes(id) ? row.fold.items.map((item): DropRow => ({ id: item.id, heading: day.key, entry: item, member: true })) : [];
      return [{ id, heading: day.key, fold: row.fold }, ...members];
    })),
  ];
  return { rows, needsCount: arranged.needs.length };
}

/** A group's heading: "Needs you", "Now", "Earlier today", "Yesterday", "Sat, Jan 9". */
export function groupHeading(key: string, now: number): string {
  return key === "needs" ? t("Needs you") : key === "now" ? t("Now") : key === "today" ? t("Earlier today")
    : key === "yesterday" ? t("Yesterday") : dayLabel(key, now, language());
}
