// Core 3.5.0 (drawing 61): the Store's rows and deals never offer an adult game; Store search still finds it. A leaf (no
// imports), so store.ts can ask it without loading the rest of Core. Steam's store items carry an "adult" tag from Rust
// (steam_store.rs game_of, eternal/adult.rs `store_item_adult`); a game of his library is asked through the shared check,
// which adult.ts registers here at start.
type StoreGame = { id: string; steamAppId?: number | null; tags?: string[] };

let libraryCheck: (appid: number) => boolean = () => false;
let gameCheck: (game: { id: string }) => boolean = () => false;
/** The shared check for files that must stay light (tonight.ts, whose node tests load it alone); adult.ts registers it. */
export function setLeafAdultCheck(check: (game: { id: string }) => boolean) { gameCheck = check; }
export function leafIsAdult(game: { id: string }): boolean { return gameCheck(game); }
export function setStoreAdultCheck(check: (appid: number) => boolean) { libraryCheck = check; }

export function storeRowAdult(game: StoreGame): boolean {
  if (game.tags?.includes("adult")) return true;
  return typeof game.steamAppId === "number" && libraryCheck(game.steamAppId);
}

/** A list of store rows without adult games (rows and deals; never search). */
export function withoutAdultRows<T extends StoreGame>(games: readonly T[]): T[] { return games.filter((game) => !storeRowAdult(game)); }
