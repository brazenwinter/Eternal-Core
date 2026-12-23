// Core Control's strip of a pad's controls (Core 2.5.0, board T24GameView). His 2.4.0 tour: "Menus on top of buttons": 17 chips
// wrapped to two lines and the band below covered the second. Now the strip is one line that scrolls with focus, and the rarer
// buttons (Core's own: View, Menu, Share or Create, Home, and the Steam Controller's ⋯) wait behind a "More buttons" chip.
// Pure, for node tests (strip.test.mjs).

export const MORE = "more";
/** Buttons most people never remap, shown only after "More buttons". */
export const RARE: readonly string[] = ["view", "menu", "capture", "home", "misc2"];

export type StripChip = { id: string; label: string; rare?: boolean };

/** The pad's controls in its own order, the four directions as one D-pad chip, the rarer ones last and only when `expanded`,
 *  and the chip that shows or hides them. */
export function stripOf(names: readonly (readonly [string, string])[], expanded: boolean): StripChip[] {
  const main: StripChip[] = [], rare: StripChip[] = [];
  for (const [id, label] of names) {
    if (["up", "down", "left", "right"].includes(id)) { if (!main.some((chip) => chip.id === "dpad")) main.push({ id: "dpad", label: "D-pad" }); continue; }
    (RARE.includes(id) ? rare : main).push({ id, label, rare: RARE.includes(id) || undefined });
  }
  if (!rare.length) return main;
  return [...main, ...(expanded ? rare : []), { id: MORE, label: expanded ? "Fewer buttons" : "More buttons" }];
}

/** Where the strip should scroll so the focused chip shows whole, with `margin` to spare on either side (px). */
export function stripScroll(scroll: number, view: number, left: number, width: number, margin: number): number {
  if (left - margin < scroll) return Math.max(0, left - margin);
  if (left + width + margin > scroll + view) return left + width + margin - view;
  return scroll;
}
