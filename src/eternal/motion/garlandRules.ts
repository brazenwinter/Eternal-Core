// Core 3.0.0 (2.5.0 tour, review L6: "the Christmas decoration seems to be making things look off in animations", board
// Tour25Small (b)): the garland hung 6 px under the bar's clock, exactly where the Activities drop unrolls and where
// notices and the volume pill drop, so it popped in and out mid-animation and crossed the clock line. Now it strings along
// the bar itself, level with the clock and to its left, ending clear of the drop's left edge, so nothing that drops from
// the clock ever passes over it. Pure, so the node tests run it.
import { dropBox, type ClockRect } from "../shell/dropRules.ts";

/** At 1080p (1 rem = 16 px), from the board: about 384 px of garland, 24 px clear of the drop, 16 px deep. */
export const GARLAND = { widthRem: 24, gapRem: 1.5, minLeftRem: 4, heightRem: 1, dropRem: .25 } as const;

export type GarlandBox = { left: number; top: number; width: number };

/** What else sits on the bar: the left edge of the status group the clock belongs to (the running-game pill sits there,
 *  left of the clock) and the right edge of the section tabs. The garland stays between them. */
export type GarlandRoom = { statusLeft?: number | null; tabsRight?: number | null };

/** Where the garland goes: on the bar, its right end 24 px left of the clock, the status group beside it and the drop's
 *  left edge, at the clock's height, never over the section tabs. Null when there is no clock or not enough room for a
 *  short garland (a narrow window, or a long row of tabs). */
export function garlandBox(screen: number, rem: number, clock: ClockRect | null | undefined, room: GarlandRoom = {}): GarlandBox | null {
  if (!clock || clock.width <= 0) return null;
  const drop = dropBox(screen, rem, clock);
  const status = room.statusLeft != null && room.statusLeft > 0 ? room.statusLeft : clock.left;
  const right = Math.min(clock.left, status, drop.left) - GARLAND.gapRem * rem;
  const floor = Math.max(GARLAND.minLeftRem * rem, room.tabsRight != null && room.tabsRight > 0 ? room.tabsRight + GARLAND.gapRem * rem : 0);
  const left = Math.max(floor, right - GARLAND.widthRem * rem);
  const width = Math.round(right - left);
  if (width < 8 * rem) return null;
  return { left: Math.round(left), top: Math.round(clock.top + GARLAND.dropRem * rem), width };
}
