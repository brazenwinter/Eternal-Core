// Core 4.0.0 (his 3.5.0 tour 19, drawing 72 T35Extras, left half). Picture in picture over a game:
// - Its own place in each game: a corner and a size kept per game, so it never sits on that game's map ("Its place in
//   Ember Reach / Place: Kept for Ember Reach, Top left, small"). A new game starts with the place used last. Until 4.0.0
//   there was one corner for every game (eternal.pipCorners.game) and one size for everything.
// - Film or game, one line decides which is louder ("Which is louder", Film … Game). In the middle both play as they
//   are; toward the film the game gets quieter, toward the game the film does. It replaces the fixed lowering of the
//   game (pip.rs DUCKED, 30 %). Kept per game.
// Pure, no imports (pipGames.test.mjs).

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type Size = "small" | "medium" | "large";
export type Place = { corner: Corner; size: Size };
export type Places = Record<string, Place> | null | undefined;

const CORNERS: Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
const SIZES: Size[] = ["small", "medium", "large"];
const goodPlace = (value: unknown): value is Place => !!value && CORNERS.includes((value as Place).corner) && SIZES.includes((value as Place).size);
/** The key of the place used last (a game id never looks like it). */
export const LAST = "last";

/** The place for `game`: its own (`kept`), else the one used last, else `fallback`. */
export function placeFor(game: string | null, places: Places, fallback: Place): Place & { kept: boolean } {
  const own = game ? places?.[game] : undefined;
  if (goodPlace(own)) return { ...own, kept: true };
  const last = places?.[LAST];
  if (goodPlace(last)) return { ...last, kept: false };
  return { ...fallback, kept: false };
}

/** The places after he chose `place` in `game`: kept for that game, and as the one used last. */
export function keepPlace(places: Places, game: string, place: Place): Record<string, Place> {
  return { ...(places ?? {}), [game]: { corner: place.corner, size: place.size }, [LAST]: { corner: place.corner, size: place.size } };
}

// ---- Which is louder ----

/** 0 is all the film, 100 all the game, 50 the middle. A game with no choice of its own starts a little toward the film
 *  (the drawing's "The film, a little"), close to the game's lowering before 4.0.0. */
export const BALANCE_DEFAULT = 35;
export const BALANCE_STEP = 5;
/** The middle band where both play as they are. */
const MIDDLE_LOW = 45;
const MIDDLE_HIGH = 55;

export const clampBalance = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(100, Math.round(number / BALANCE_STEP) * BALANCE_STEP)) : BALANCE_DEFAULT;
};

/** The balance for `game` (its own, else the default). */
export function balanceFor(game: string | null, balances: Record<string, number> | null | undefined): number {
  const own = game ? balances?.[game] : undefined;
  return own === undefined ? BALANCE_DEFAULT : clampBalance(own);
}

export type Zone = "film" | "both" | "game";
export function balanceZone(value: number): Zone {
  const at = clampBalance(value);
  return at < MIDDLE_LOW ? "film" : at > MIDDLE_HIGH ? "game" : "both";
}

/** Each side's share of its own level (1: as it is). The quieter side follows a curve, so each step sounds even;
 *  it never goes fully silent (2 %). */
export function balanceLevels(value: number): { film: number; game: number } {
  const at = clampBalance(value);
  const curve = (distance: number) => Math.max(0.02, Math.round((distance / MIDDLE_LOW) ** 2 * 1000) / 1000);
  if (at < MIDDLE_LOW) return { film: 1, game: curve(at) };
  if (at > MIDDLE_HIGH) return { film: curve(100 - at), game: 1 };
  return { film: 1, game: 1 };
}

/** What the card says under the line (the drawing: "The film, a little"). */
export function balanceLine(value: number): string {
  const at = clampBalance(value);
  if (at < 25) return "The film";
  if (at < MIDDLE_LOW) return "The film, a little";
  if (at <= MIDDLE_HIGH) return "Both as they are";
  if (at <= 75) return "The game, a little";
  return "The game";
}

/** The place's words on the card: "Kept for Ember Reach" (or "The place you used last" for a new game). */
export function placeWords(place: Place, kept: boolean, gameName: string | null): { title: string; value: string } {
  const corner = { "top-left": "Top left", "top-right": "Top right", "bottom-left": "Bottom left", "bottom-right": "Bottom right" }[place.corner];
  const size = place.size;
  return { title: kept ? (gameName ? `Kept for ${gameName}` : "Kept for this game") : "The place you used last", value: `${corner}, ${size}` };
}
