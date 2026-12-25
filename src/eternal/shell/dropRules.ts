// Where things hang from the clock. Pure, so the tests can run it.
// Core 2.4.0 (2.3.0 tour, T23Activities) centred everything on the clock. It never landed: a 600 px drop and Aster's
// 650 px banners can't be centred on a clock at the top right of a 1280 px page, so they were pinned to the edge and
// their middles fell 200 to 300 px left of the time ("off to the side", 2.4.0 tour).
// Core 2.5.0 (2.4.0 tour, his correction 22 Dec, board T24Activities): one box, notice-narrow, that holds the clock.
// The clock keeps its size and place and becomes the box's header; the box's edges sit 22 px (1.375 rem) round it, so
// its right edge is the clock's right edge plus that margin, and it starts 18 px (1.125 rem) above the clock's top.
// Notices and the volume pill are the box's width, on the same right edge, 12 px (.75 rem) under the clock.

/** The box's sizes at 1080p (1 rem = 16 px), from the board: 470 px wide, 22 px round the clock, 18 px above it. */
export const DROP = { widthRem: 29.375, padRem: 1.375, aboveRem: 1.125, belowRem: .75, edge: 8 } as const;

export type ClockRect = { left: number; right: number; width: number; top: number; bottom: number };
export type DropBox = {
  /** The box's left and width (also every notice's). */
  left: number; width: number;
  /** The x of the right edge every card shares: the clock's right edge plus the margin, kept on screen. */
  right: number;
  /** The box's middle (no longer used to centre anything; logged). */
  center: number;
  /** The box's top: the clock is inside it, its header. */
  top: number;
  /** Where notices and the volume pill start: just under the clock. */
  noticeTop: number;
};

/** 2.5.0 (pure): the Activities box, and where notices hang. Without a clock (over a game), the bar's usual top right. */
export function dropBox(screen: number, rem: number, clock: ClockRect | null | undefined): DropBox {
  const pad = DROP.padRem * rem;
  const clockRight = clock ? clock.right : screen - 4.5 * rem;
  const right = Math.min(screen - DROP.edge, clockRight + pad);
  const wanted = Math.max(DROP.widthRem * rem, clock ? clock.width + 2 * pad : 0);
  const width = Math.max(0, Math.min(right - DROP.edge, wanted));
  const left = right - width;
  const top = clock ? Math.max(4, clock.top - DROP.aboveRem * rem) : 1.5 * rem;
  const noticeTop = clock ? clock.bottom + DROP.belowRem * rem : 7 * rem;
  return { left, width, right, center: left + width / 2, top, noticeTop };
}

/** 2.5.0 (pure): a card of this width hung from the shared right edge, kept on screen. */
export function hungLeft(right: number, width: number) {
  return Math.max(DROP.edge, right - width);
}

/** 2.5.0 (pure): the log line for where a notice dropped against the clock ("[core:notices] …"). */
export function dropLine(card: { left: number; right: number; top: number }, clock: ClockRect | null | undefined) {
  const round = (value: number) => Math.round(value);
  if (!clock) return `drop at x=${round(card.left)}..${round(card.right)}, y=${round(card.top)}, no clock (top right)`;
  const gap = card.right - clock.right;
  return `drop at x=${round(card.left)}..${round(card.right)}, y=${round(card.top)}; clock ${round(clock.left)}..${round(clock.right)}, `
    + `bottom ${round(clock.bottom)}; right edge ${gap >= 0 ? "+" : ""}${round(gap)} px from the clock's, ${round(card.top - clock.bottom)} px under it`;
}

/** 3.1.0 (pure, 3.0.0 tour A1): the log line for where the volume pill sat against the notices' box ("[core:volume] …").
 *  The pill is centred in the box, so its middle should be the box's middle (0 px off). */
export function pillLine(pill: { left: number; right: number }, box: { left: number; width: number }) {
  const round = (value: number) => Math.round(value);
  const off = (pill.left + pill.right) / 2 - (box.left + box.width / 2);
  return `pill at x=${round(pill.left)}..${round(pill.right)}; notices' box ${round(box.left)}..${round(box.left + box.width)}, `
    + `middle ${round(off) === 0 ? "on" : `${round(off) > 0 ? "+" : ""}${round(off)} px from`} the notices' middle`;
}

/** 3.3.0 (pure): the notices whose time runs. Aster 1.2 starts a banner's time (its sound, its hand-over to the window above
 *  a game, its end) only once the banner is measured and has room in Aster's corner (src/noticeQueue.ts). Core's notices are
 *  never in that corner, so the ones Core takes always have room: their time starts as they arrive, as it always did. */
export function withCoreNotices<T extends { id: string }>(visible: ReadonlySet<string>, banners: readonly T[], takes: (banner: T) => boolean): ReadonlySet<string> {
  const ours = banners.filter(takes);
  return ours.length ? new Set([...visible, ...ours.map((banner) => banner.id)]) : visible;
}
