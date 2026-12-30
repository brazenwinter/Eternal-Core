// Core 4.0.0 (drawings 43 M35YouTube and 45 M35Skip): the pure rules of Core's YouTube page. No imports with values, so
// node tests load it as it is (youtube.test.mjs).

/** A video as the list reader gives it (src-tauri/src/eternal/youtube_lists.rs `Video`). */
export type YtVideo = {
  id: string; title: string; channel: string; seconds: number; published: string;
  progress: number | null; thumb: string | null; section: string;
};
export type YtLists = { keep: YtVideo[]; subscriptions: YtVideo[]; later: YtVideo[] };
export type YtTab = "home" | "subscriptions" | "later" | "all";
export const YT_TABS: { id: YtTab; label: string }[] = [
  { id: "home", label: "Home" }, { id: "subscriptions", label: "Subscriptions" }, { id: "later", label: "Watch later" }, { id: "all", label: "All of YouTube" },
];

/** YouTube's terms: stored data 30 days at most. What he hid is forgotten after that. */
export const HIDE_DAYS = 30;

/** "12:36", "1:02:03". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

/** Minutes left of a video he started ("7 min left"), from its length and how far he got. */
export function minutesLeft(video: Pick<YtVideo, "seconds" | "progress">): number {
  const left = video.seconds * (1 - (video.progress ?? 0));
  return Math.max(1, Math.round(left / 60));
}

/** Where he left off, in seconds (a few seconds back, so the sentence he stopped on plays again). */
export function leftAt(video: Pick<YtVideo, "seconds" | "progress">): number {
  return Math.max(0, Math.floor(video.seconds * (video.progress ?? 0)) - 3);
}

/** The line under a new video: "Desk Hours · Today". */
export const channelLine = (video: Pick<YtVideo, "channel" | "published">) => [video.channel, video.published].filter(Boolean).join(" · ");

/** The videos he said aren't of interest, less any older than 30 days. */
export function freshHidden(hidden: Readonly<Record<string, number>> | undefined, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, at] of Object.entries(hidden ?? {})) if (now - at < HIDE_DAYS * 86_400_000) out[id] = at;
  return out;
}

/** The lists as the page shows them: hidden videos left out, a video already in Keep watching not again as new. */
export function shown(lists: YtLists, hidden: Readonly<Record<string, number>>): YtLists {
  const keep = lists.keep.filter((video) => !hidden[video.id]);
  const started = new Set(keep.map((video) => video.id));
  return { keep, subscriptions: lists.subscriptions.filter((video) => !hidden[video.id] && !started.has(video.id)),
    later: lists.later.filter((video) => !hidden[video.id]) };
}

/** Home's rows, in the drawing's order: unfinished first, then what's new, then Watch later. Empty rows are left out. */
export function homeRows(lists: YtLists, max = 12): { id: keyof YtLists; title: string; videos: YtVideo[]; big: boolean }[] {
  return ([
    { id: "keep", title: "Keep watching", videos: lists.keep.slice(0, max), big: true },
    { id: "subscriptions", title: "New from your subscriptions", videos: lists.subscriptions.slice(0, max), big: false },
    { id: "later", title: "Watch later", videos: lists.later.slice(0, max), big: false },
  ] as const).filter((row) => row.videos.length > 0).map((row) => ({ ...row, videos: [...row.videos] }));
}

/** How far a row slides so the card in focus stays in view (the cards a row shows at once: 3 big, 4 small). */
export function rowShift(index: number, big: boolean): number {
  const visible = big ? 3 : 4;
  return Math.max(0, index - (visible - 1));
}

/** One step on the page's focus: rows of cards (Home) or a grid of `columns` (Subscriptions, Watch later). */
export function step(at: { row: number; col: number }, move: "up" | "down" | "left" | "right", lengths: readonly number[]): { row: number; col: number } | null {
  const { row, col } = at;
  if (move === "left") return col > 0 ? { row, col: col - 1 } : null;
  if (move === "right") return col < (lengths[row] ?? 0) - 1 ? { row, col: col + 1 } : null;
  const next = move === "up" ? row - 1 : row + 1;
  if (next < 0 || next >= lengths.length || !lengths[next]) return null;
  return { row: next, col: Math.min(col, lengths[next] - 1) };
}

/** A flat list as rows of `columns`. */
export function gridRows<T>(list: readonly T[], columns = 4): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < list.length; i += columns) rows.push(list.slice(i, i + columns));
  return rows;
}

/** Keep watching's videos for Home's Continue watching, with an approximate "when" from the history's day headings, so they
 *  sort among Stremio's titles: Today, Yesterday, a weekday this week, then older. */
export function watchedAt(section: string, position: number, now: number): number {
  const day = 86_400_000;
  const words = section.trim().toLowerCase();
  const days = words === "today" ? 0 : words === "yesterday" ? 1
    : ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].includes(words) ? 3 : 8;
  return now - days * day - position * 60_000;
}

/** "1 min 7 s", "45 s": how long a skipped part was. */
export function partLength(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  const m = Math.floor(s / 60);
  return m ? (s % 60 ? `${m} min ${s % 60} s` : `${m} min`) : `${s} s`;
}

/** The sheet's "Skipped so far": "1 sponsor, 1 min 7 s", "3 parts, 4 min", or "Nothing yet". */
export function skippedLine(parts: readonly { category: string; seconds: number }[]): string {
  if (!parts.length) return "Nothing yet";
  const total = parts.reduce((sum, part) => sum + part.seconds, 0);
  const sponsors = parts.every((part) => part.category === "sponsor");
  const what = sponsors ? (parts.length === 1 ? "1 sponsor" : `${parts.length} sponsors`) : (parts.length === 1 ? "1 part" : `${parts.length} parts`);
  return `${what}, ${partLength(total)}`;
}

/** The sheet's "This video": what YouTube sends ("1080p") and what he sees after Core's picture settings. */
export function pictureLines(height: number, picture: { hdr: boolean; sharper: boolean }): { arrives: string; sees: string } {
  const arrives = height >= 2000 ? "4K" : height > 0 ? `${height}p` : "Not known yet";
  const sharpened = picture.sharper && height > 0 && height < 2000;
  const sees = [sharpened ? "4K, sharpened" : height >= 2000 ? "4K" : arrives, picture.hdr ? "in HDR" : ""].filter(Boolean).join(" ");
  return { arrives, sees: height > 0 ? sees : "As it arrives" };
}

/** Where the video sits while X's sheet is open: the sheet takes the right of the screen (OptionsSheet: 6.5rem + 42.5rem of
 *  120rem), the video keeps playing whole and 16:9 on the left, as fractions of the window. YouTube's player is not changed:
 *  the page is only shown smaller, as the window dashboard's card already does. */
export function besideSheet(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const rem = Math.min(width / 120, height / 67.5);
  const w = Math.min(width - 51 * rem, 66 * rem);
  const h = w * 9 / 16;
  return { x: 2 * rem, y: Math.max(0, (height - h) / 2), width: w, height: h };
}
