// Notices as Core shows them: repeats of the same notice fold into one row with a count (Notification
// history and the Activities panel), and a few of Core's own notices are always kept in the history so they
// reach Activities whatever the System category's "keep in history" says.
import { language, t } from "../../i18n";
import { noticeText, type Notice } from "../../notifications";

/** `ids`: every notice folded into the row, newest first (Activities clears them together). */
export type NoticeGroup = { notice: Notice; count: number; ids: string[] };

/**
 * Notices that `notify()` keeps in the history whatever the category's choice (hook in src/notifications.ts).
 * By `media.brand`: "amd" for a big Radeon driver update, "steamClient" for a Steam client update; 1.4.0 adds
 * "setupChecklist" for Health and "restore" for backups and a rolled-back update (src/eternal/system); 3.3.0 adds "saves"
 * for what happened to a game's saves (cloud, the home server, a copy brought back), so it can be found later.
 */
export const CORE_KEPT_BRANDS = ["amd", "steamClient", "setupChecklist", "restore", "problem", "saves"]; // 3.0.0: "problem", notices/problem.ts
export function coreKeptNotice(notice: Pick<Notice, "media">): boolean {
  return !!notice.media?.brand && CORE_KEPT_BRANDS.includes(notice.media.brand);
}

/** The same notice: the same words, category and game (achievements differ by their own words). */
function repeatKey(notice: Notice) {
  return [notice.category, noticeText(notice), notice.media?.gameId ?? "", notice.media?.detail ?? "", notice.media?.provider ?? ""].join("\u0000");
}

/** Folds repeats into the newest of them, keeping the list's order (newest first). */
export function collapseNotices(notices: Notice[]): NoticeGroup[] {
  const groups = new Map<string, NoticeGroup>();
  const out: NoticeGroup[] = [];
  for (const notice of notices) {
    const key = repeatKey(notice);
    const group = groups.get(key);
    if (group) { group.count += 1; group.ids.push(notice.id); continue; }
    const added = { notice, count: 1, ids: [notice.id] };
    groups.set(key, added);
    out.push(added);
  }
  return out;
}

/** "12 min ago", "1 hr ago", "Yesterday", then the date. */
export function agoText(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60000));
  if (minutes < 1) return t("Just now");
  if (minutes < 60) return t("{n} min ago", { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("{n} hr ago", { n: hours });
  if (hours < 48) return t("Yesterday");
  return new Intl.DateTimeFormat(language(), { month: "short", day: "numeric" }).format(at);
}
