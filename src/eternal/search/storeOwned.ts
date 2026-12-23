// Core 3.0.0 (B6, 2.5.0 tour: "Can't search games I own in the store"): Y in the Store opens search on the Store
// filter, which used to drop every game already in the library. Owned games now stay in the Store results, the
// library's own copy marked "Owned" in place of the price, so A opens the game's page (DLC and Buy live there).
// Pure (no imports but types), tested in storeOwned.test.mjs.
import type { Game } from "../../types";

export type StoreHit = { game: Game; owned: boolean; detail: string };

/** Lower case, no accents, single spaces: how two names are compared. */
const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[™®©]/g, "").replace(/\s+/g, " ").trim();
const wordsIn = (name: string, query: string) => { const hay = fold(name); return fold(query).split(" ").filter(Boolean).every((word) => hay.includes(word)); };

/** "In your library · 6.2 hours played", or where it sits when he hasn't played it. */
export function ownedDetail(game: Game): string {
  const hours = (game.playtimeMinutes ?? 0) / 60;
  const played = hours >= 0.1 ? `${hours >= 10 ? Math.round(hours) : Math.round(hours * 10) / 10} hours played` : game.installed ? "Installed" : "Not installed";
  return `In your library · ${played}`;
}

const storeDetail = (game: Game) => [game.source === "xbox" ? "Xbox" : "Steam", game.discount ? `−${game.discount}%` : ""].filter(Boolean).join(" · ");
const isStoreGame = (game: Game) => (game.source === "steam" || game.source === "xbox") && game.kind !== "app" && !game.emulationPlatform;

/**
 * The Store group's list: games he owns that match first (the library copy, so A opens his page, even when the
 * store's own search misses them), then the stores' answers, an answer he owns swapped for his library copy.
 * Hidden library games still count as owned: they are his, and the store would only offer to sell them again.
 */
export function storeSearchList(query: string, library: Game[], fromStores: Game[], limit = 24): StoreHit[] {
  const byId = new Map(library.map((game) => [game.id, game]));
  const text = query.trim();
  const out: StoreHit[] = [];
  const seen = new Set<string>();
  const add = (game: Game, owned: boolean) => {
    if (seen.has(game.id)) return;
    seen.add(game.id);
    out.push({ game, owned, detail: owned ? ownedDetail(game) : storeDetail(game) });
  };
  if (text) for (const game of library) if (isStoreGame(game) && !game.hidden && wordsIn(game.name, text)) add(game, true);
  for (const game of fromStores) {
    const mine = byId.get(game.id);
    add(mine ?? game, !!mine);
  }
  return out.slice(0, limit);
}
