// Core 4.0.0 (guide slice): what the main window sends the monitor's Guide page on channel "core-dock-guide", and the
// actions the page asks for. Types and small pure helpers only: the page (screens/dock/pages/Guide.tsx) and the feeder
// (guides/dockFeeder.ts) both import it, and the page may import nothing that calls Tauri.
import type { GuidePart } from "./markdown.ts";

export const GUIDE_CHANNEL = "core-dock-guide";

/** One line of "What there is for this game". */
export type GuideOption = {
  kind: "ra" | "manual" | "video" | "link";
  title: string;
  detail: string;
  /** The figure on the right: "62%", "24 pages". */
  value: string | null;
  /** For a link: the site's name (it opens on the TV). */
  site?: string;
};

export type GuideView = {
  page: string;
  title: string;
  /** "Guide by …" with a link, on every page (GPL-3.0: each guide names its author and links to it). */
  author: string;
  link: string;
  /** Matched by title only, or with the console not known: "This guide may be for another version". */
  unsure: boolean;
  /** GitHub didn't answer: an older copy is shown. */
  stale: boolean;
  /** Every heading, for the dots on the right. */
  headings: string[];
  /** The parts sent: `parts[0]` is part `from`. */
  from: number;
  parts: GuidePart[];
  /** The place: the part and the stop in focus, and how far it is scrolled (px at 1080p). */
  part: number;
  spoiler: string | null;
  offset: number;
};

export type ManualView = {
  pages: number;
  /** The left page of the spread (0-based). */
  page: number;
  /** Pictures of the left and right pages (addresses the page can load), null while being drawn. */
  left: string | null;
  right: string | null;
};

export type GuideFeed = {
  gameId: string;
  game: string;
  view: "guide" | "manual" | "list" | "empty";
  list: GuideOption[];
  guide: GuideView | null;
  manual: ManualView | null;
  /** Goes up when the main window moves the place itself (Jarvis, "Jump to this part?", the missable page): the page follows. */
  moved: number;
  /** A short line from Jarvis under the page, for a few seconds ("It's in this part. Here."). */
  said: string | null;
};

/** The actions the Guide page asks for ("guide:" + name). `guide:open` with `{ gameId, part }` is fixed: the play slice's
 *  missable page asks it ("Open the guide at this part"). */
export const GUIDE_ACTIONS = {
  open: "guide:open",
  heading: "guide:heading",
  spoiler: "guide:spoiler",
  page: "guide:page",
  zoom: "guide:zoom",
  jump: "guide:jump",
  pick: "guide:pick",
  list: "guide:list",
} as const;

export type GuideOpenPayload = { gameId: string; part?: number | string | null };
export type GuidePlacePayload = { part: number; spoiler?: string | null; offset?: number };

// A manual reads like the booklet: the cover alone, then two pages side by side ("6 and 7 of 24").

/** The left page of the spread a page is on (0-based: the cover 0 alone, then 1 and 2, 3 and 4…). */
export const spreadOf = (page: number) => page <= 0 ? 0 : page % 2 === 1 ? page : page - 1;
/** The right page of a spread, if there is one. */
export const rightOf = (left: number, pages: number) => left === 0 || left + 1 >= pages ? null : left + 1;
/** "6 and 7 of 24", or "1 of 24" for the cover. */
export function spreadLine(page: number, pages: number): string {
  if (pages <= 0) return "";
  const left = spreadOf(page);
  const right = rightOf(left, pages);
  return right === null ? `${left + 1} of ${pages}` : `${left + 1} and ${right + 1} of ${pages}`;
}
/** The left page after turning one spread (Left or Right). */
export function turnSpread(page: number, pages: number, step: -1 | 1): number {
  const left = spreadOf(page);
  const next = step > 0 ? (left === 0 ? 1 : left + 2) : (left <= 1 ? 0 : left - 2);
  return next >= pages ? left : Math.max(0, next);
}
