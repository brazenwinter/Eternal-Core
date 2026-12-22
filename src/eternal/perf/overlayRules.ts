// Core 2.3.0, the FPS overlay's one switch (his 2.2.0 tour: "fps never turns off even when toggled off"; signed off 22 Dec:
// "One setting decides: Off turns it off for the game in front too"). Pure, so overlayRules.test.mjs runs it as written.
//
// What went wrong in 2.2.0: the overlay over a game followed that game's own level (Game settings › Performance overlay)
// before the Control Center's pin, so Off in the widget only cleared the pin and the game's own level kept it on, while
// the widget read the pin alone and said "Off". Now:
// - what's shown is read in one place (overlayShown), by the overlay window and by every list and tile alike;
// - a choice from the Control Center sets the pin, and when the game in front has its own entry, that entry takes the same
//   choice ("off" included), so the game's own setting can never override Off.

export type OverlayChoice = "off" | "fps" | "graph" | "compact" | "full";
export type SavedOverlay = { level?: string; style?: string; position?: string; colour?: string; games?: Record<string, string> };

/** Whether the overlay shows over `game` (the game in front, or null), and at which level (undefined: the default). */
export function overlayShown(saved: SavedOverlay | undefined, pinned: boolean, game: string | null): { on: boolean; level: string | undefined } {
  const own = game ? saved?.games?.[game] : undefined;
  return { on: own ? own !== "off" : pinned, level: own && own !== "off" ? own : saved?.level };
}

/** The settings after choosing `choice` in the Control Center with `game` in front. */
export function chooseOverlay(saved: SavedOverlay | undefined, game: string | null, choice: OverlayChoice): { overlay: SavedOverlay; pinned: boolean } {
  const before = saved ?? {};
  const own = game ? before.games?.[game] : undefined;
  const overlay: SavedOverlay = { ...before };
  if (game && own !== undefined) overlay.games = { ...before.games, [game]: choice };
  else if (choice !== "off") overlay.level = choice;
  return { overlay, pinned: choice !== "off" };
}

/** The level a tile or a list shows as chosen: "off" while it isn't showing. */
export function overlayChoice(saved: SavedOverlay | undefined, pinned: boolean, game: string | null, fallback: string): string {
  const shown = overlayShown(saved, pinned, game);
  return shown.on ? shown.level ?? fallback : "off";
}
