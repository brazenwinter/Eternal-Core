// Core 3.4.0 (his 3.3.0 tour 20, "Might need a better sorting system"; board M34Activities, signed off 27 Dec): Activities in
// three groups. Needs you first (a friend asking to join, a save that differs, a problem with a fix), until he answers it,
// never by itself. Then Now (downloads, installs, the song playing). Then the rest by day, newest first, with similar
// notices folded into one row ("4 achievements in Harbor Lights", "3 games updated"); A opens a fold, and nothing is
// dropped. Pure (erasable types only), so sortRules.test.mjs runs it.

/** What these rules read of a notice. */
export type SortNotice = {
  id: string; text: string; category: string; tone: string; at: number;
  media?: { kind?: string; brand?: string; gameId?: string; gameTitle?: string; detail?: string; open?: string } | null;
};
export type NoticeItem = { notice: SortNotice; count: number; ids: string[]; at: number };
export type Fold<I extends NoticeItem = NoticeItem> = { key: string; kind: "achievements" | "installed" | "friends"; at: number; items: I[]; subject: string | null };
export type DayRow<I extends NoticeItem = NoticeItem> = { type: "notice"; item: I } | { type: "fold"; fold: Fold<I> };

/** Core 3.5.0 (his 3.4.0 tour 7, the suggestion he agreed on 28 Dec, board T34Activities "Still shown, no longer kept:
 *  battery, controller and save notices"): what Activities keeps after its banner. A battery notice, a controller coming on
 *  and what happened to a save show and go; a save that differs still waits in Needs you, since it asks him something. */
export function keptInActivities(notice: SortNotice & { media?: SortNotice["media"] & { controller?: unknown } }): boolean {
  const media = notice.media ?? {};
  if (media.brand === "battery" || media.kind === "controller" || media.controller) return false;
  if (media.brand === "saves") return needsYou(notice);
  return true;
}

/** A notice that waits for his answer: Needs you. */
export function needsYou(notice: SortNotice): boolean {
  const media = notice.media ?? {};
  if (media.kind === "invite") return true;
  if (media.brand === "problem") return true;
  // Core 3.5.0 (tour 32, drawing 55): a game of his teams on TV waits for his Watch (A), or until the game is over.
  if (media.brand === "liveGame") return true;
  // A save conflict (components/SaveConflict.tsx) asks which save to keep; it's a warning under the saves brand.
  if (media.brand === "saves" && notice.tone === "warn" && /differ|conflict|which save/i.test(notice.text)) return true;
  return false;
}

/** The fold a notice joins on its day, or null when it stands alone. */
export function foldKey(notice: SortNotice): { key: string; kind: Fold["kind"]; subject: string | null } | null {
  const media = notice.media ?? {};
  if (notice.category === "achievements") {
    const subject = media.gameTitle ?? media.detail ?? null;
    return { key: `achievements:${media.gameId ?? subject ?? ""}`, kind: "achievements", subject };
  }
  if (notice.category === "installs" && notice.tone === "good") return { key: "installed", kind: "installed", subject: null };
  if ((notice.category === "steamFriends" || notice.category === "discord") && media.kind === "friend") return { key: "friends", kind: "friends", subject: null };
  return null;
}

/** Notices into Needs you and day rows (in day order, newest first); two or more alike on one day fold into one row. */
export function arrangeNotices<I extends NoticeItem>(items: readonly I[], dayOf: (at: number) => string):
  { needs: I[]; days: { key: string; rows: DayRow<I>[] }[] } {
  const needs: I[] = [];
  const days: { key: string; rows: DayRow<I>[] }[] = [];
  const folds = new Map<string, Fold<I>>();
  for (const item of items) {
    if (needsYou(item.notice)) { needs.push(item); continue; }
    const day = dayOf(item.at);
    let bucket = days[days.length - 1];
    if (!bucket || bucket.key !== day) { bucket = days.find((entry) => entry.key === day) ?? { key: day, rows: [] }; if (!days.includes(bucket)) days.push(bucket); }
    const fold = foldKey(item.notice);
    if (!fold) { bucket.rows.push({ type: "notice", item }); continue; }
    const id = `${day}|${fold.key}`;
    const existing = folds.get(id);
    if (existing) { existing.items.push(item); continue; }
    const made: Fold<I> = { key: id, kind: fold.kind, at: item.at, items: [item], subject: fold.subject };
    folds.set(id, made);
    bucket.rows.push({ type: "fold", fold: made });
  }
  // A fold of one is just that notice.
  for (const bucket of days) bucket.rows = bucket.rows.map((row): DayRow<I> => row.type === "fold" && row.fold.items.length === 1 ? { type: "notice", item: row.fold.items[0] } : row);
  return { needs, days };
}

/** How many notices a fold stands for (repeats inside it count too). */
export const foldCount = <I extends NoticeItem>(fold: Fold<I>) => fold.items.reduce((sum, item) => sum + Math.max(1, item.count), 0);

/** "Neon Courier, Glasswing and 1 more". */
export function namesLine(names: readonly string[], words: { and: string; more: string }): string {
  const list = names.filter(Boolean);
  if (list.length <= 2) return list.join(` ${words.and} `);
  return `${list.slice(0, 2).join(", ")} ${words.and} ${words.more.replace("{n}", String(list.length - 2))}`;
}

/** Clear all leaves Needs you and Now alone: only day notices that are clearable go. */
export const clearsWithAll = (notice: SortNotice, kept: (notice: SortNotice) => boolean) => !needsYou(notice) && !kept(notice);
