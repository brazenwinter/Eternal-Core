// Core 3.2.0 (3.1.0 tour M2, "Bottom bar at top" and "Didn't scroll past listen again"): the Music page's player card
// sat at the top over Speed dial and the list never scrolled, most likely because the page lost its bottom edge. The
// card is now pinned to the screen's foot (bar.css) and the page has a bottom that can't vanish. This line proves it on
// his PC: where the card and the page end and whether the list box is shorter than its content (it has to be, to
// scroll). Pure, so a node test reads it (src/eternal/music/barLayout.test.mjs).

export type BarBox = { top: number; bottom: number };
export type BarLayout = { card: BarBox | null; page: BarBox | null; list: { height: number; content: number } | null; screen: number };

const px = (value: number) => `${Math.round(value)}`;

/** The log line, without the [core:music] prefix. */
export function barLayoutLine(layout: BarLayout): string {
  const card = layout.card ? `card top=${px(layout.card.top)}, bottom=${px(layout.card.bottom)}` : "no card";
  const page = layout.page ? `page top=${px(layout.page.top)}, bottom=${px(layout.page.bottom)}` : "no page";
  const list = layout.list ? `list box h=${px(layout.list.height)}, content h=${px(layout.list.content)}` : "no list";
  return `bar: ${card}; ${page}; ${list}; screen h=${px(layout.screen)}; ${barLayoutVerdict(layout).ok ? "ok" : barLayoutVerdict(layout).why}`;
}

/** The two checks: the card's foot within a tenth of the screen of its foot (and in the lower half; 3.3.0: was a flat
 *  80 px, and Tour32MusicCard's card sits 84 px up at 1080), the list box no taller
 *  than the screen. A list shorter than its content is noted, but a short list is fine. */
export function barLayoutVerdict(layout: BarLayout): { ok: boolean; why: string } {
  if (!layout.card) return { ok: true, why: "no card" };
  const fromFoot = layout.screen - layout.card.bottom;
  if (fromFoot < 0 || fromFoot > layout.screen / 10 || layout.card.top < layout.screen / 2) return { ok: false, why: `the card isn't at the foot (${px(fromFoot)} px from it)` };
  if (layout.page && layout.page.bottom > layout.screen + 2) return { ok: false, why: "the page runs past the screen (no bottom edge)" };
  if (layout.list && layout.list.height > layout.screen + 2) return { ok: false, why: "the list box is taller than the screen, so it can't scroll" };
  return { ok: true, why: "" };
}
