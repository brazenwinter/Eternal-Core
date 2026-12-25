// Core's Notifications widget folds repeats (Vonn's tour, 19 Dec: "Couldn't update Marvel's Midnight
// Suns…" five times): the same notice, in the same category, shows once, newest first, with a count.
import { noticeText, type Notice } from "../../notifications";

export type FoldedNotice = { notice: Notice; count: number };

export function foldNotices(notices: readonly Notice[]): FoldedNotice[] {
  const rows = new Map<string, FoldedNotice>();
  for (const notice of notices) {
    // Discord messages are each their own, even with the same words (3.3.0: Steam friends' too).
    const key = notice.category === "discord" || notice.category === "steamFriends" ? notice.id
      : `${notice.category}\u0000${noticeText(notice)}\u0000${typeof notice.media?.detail === "string" ? notice.media.detail : ""}`;
    const row = rows.get(key);
    if (row) row.count++;
    else rows.set(key, { notice, count: 1 });
  }
  return [...rows.values()];
}
