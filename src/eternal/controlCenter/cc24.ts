// Core 2.4.0, the Control Center's small rules with no imports (tested by cc24.test.mjs). His 2.3.0 tour, signed off 22 Dec.

/** The Control Center weather card's hours (board T23Jarvis: "4 AM" beside a 12-hour clock, never "04:00").
 *  Open-Meteo writes the place's own wall clock ("2026-12-22T04:00"), so it's read and written in UTC to keep the hour.
 *  `format` is Core's clock setting: "12", "24" or "system" (the locale's own). Aster's card printed the raw hour. */
export function weatherHour(stamp: string, format?: string, localeName?: string): string {
  const date = new Date(stamp.length === 10 ? stamp + "T00:00:00Z" : stamp + "Z");
  if (!Number.isFinite(date.getTime())) return stamp.slice(11, 16);
  const cycle = format === "12" ? "h12" : format === "24" ? "h23"
    : new Intl.DateTimeFormat(localeName, { hour: "numeric" }).resolvedOptions().hourCycle ?? "h23";
  const twelve = cycle === "h12" || cycle === "h11";
  const onHour = date.getUTCMinutes() === 0;
  return new Intl.DateTimeFormat(localeName, twelve && onHour ? { hour: "numeric", hourCycle: cycle, timeZone: "UTC" }
    : { hour: "2-digit", minute: "2-digit", hourCycle: cycle, timeZone: "UTC" }).format(date);
}

export type SlotTitleKind = "resume" | "recent" | "playing";

/** The game slot's names (board T23QuickResume): the game you're in, a suspended game, one played lately. */
export const SLOT_TITLES: Record<SlotTitleKind, string> = { resume: "Quick Resume", recent: "Recently played", playing: "Now Playing" };

/** Which name a page goes under; no page at all reads as Quick Resume (its empty state). */
export function slotTitleKind(page: { playing?: boolean; suspended: boolean } | null): SlotTitleKind {
  if (!page) return "resume";
  if (page.playing) return "playing";
  return page.suspended ? "resume" : "recent";
}

export type Box = { left: number; top: number; width: number; height: number };

/** Where picture in picture waits while an extended view is open (board T23NowPlaying: "the corner the panel leaves
 *  free"): the biggest box of the video's shape, up to the size of a medium picture (340 px wide at 1080p), in the strip
 *  beside or under the panel, nearest the corner it lives in. Null when no strip has room for a useful picture. */
export function freeCorner(view: { width: number; height: number }, panel: { left: number; top: number; right: number; bottom: number },
  aspect: number, corner = "bottom-right"): Box | null {
  const ratio = aspect > 0 && Number.isFinite(aspect) ? aspect : 16 / 9;
  const margin = Math.round(view.height * .022);
  const most = view.width * .177;
  const least = view.width * .08;
  const right = !corner.endsWith("left");
  const bottom = !corner.startsWith("top");
  // Beside the panel (the side the video lives on first), then above or below it.
  const side = right ? view.width - panel.right : panel.left;
  const other = right ? panel.left : view.width - panel.right;
  const tall = bottom ? view.height - panel.bottom : panel.top;
  const tallOther = bottom ? panel.top : view.height - panel.bottom;
  const options: Box[] = [];
  const beside = (room: number, onRight: boolean) => {
    const width = Math.min(most, room - margin * 2, (view.height - margin * 2) * ratio);
    if (width < least) return;
    const height = width / ratio;
    options.push({ left: onRight ? view.width - margin - width : margin, top: bottom ? view.height - margin - height : margin, width, height });
  };
  const under = (room: number, below: boolean) => {
    const height = Math.min(most / ratio, room - margin * 2);
    const width = height * ratio;
    if (width < least) return;
    options.push({ left: right ? view.width - margin - width : margin, top: below ? view.height - margin - height : margin, width, height });
  };
  beside(side, right);
  under(tall, bottom);
  beside(other, !right);
  under(tallOther, !bottom);
  if (!options.length) return null;
  // The first box at full size wins; otherwise the biggest.
  const full = options.find((box) => box.width >= most - .5);
  return full ?? options.reduce((best, box) => box.width > best.width ? box : best);
}

/** The Jarvis card's one row of three buttons (board T23Jarvis): Talk, then the two picks that matter here. The others
 *  stay in X's sheet. At rest: Surprise me and Finish one; in a game: Where am I? and How long left?. */
export function jarvisCardTiles<T extends { id: string }>(tiles: readonly T[], inGame: boolean): T[] {
  const keep = inGame ? ["talk", "where", "left"] : ["talk", "surprise", "finish"];
  return keep.map((id) => tiles.find((tile) => tile.id === id)).filter((tile): tile is T => !!tile);
}
