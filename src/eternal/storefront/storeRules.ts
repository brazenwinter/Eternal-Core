// Core 2.5.0 (the 2.4.0 tour, board T24Store): the one Store's rules, pure (no React, no value imports), so node tests
// load them as they are. Which stores turn on L2/R2 and in what order, each store's sections, the deal carousel's picks,
// the store page's stat row, what Buy says, Xbox's Owned/Played mark, and which tiles are on screen for DLC lookups.

// ---- The stores and their sections -------------------------------------------------------------------------------------

export type StoreId = "coming" | "steam" | "xbox" | "epic" | "gog";

/** L2/R2 turn Steam → Xbox (with Game Pass) → Epic → GOG. EA app, Battle.net and Ubisoft have no public list Core can
 *  read; Amazon and itch no store feed. Their games stay in Library › Other stores. */
export const STORES: readonly StoreId[] = ["coming", "steam", "xbox", "epic", "gog"];
// Core 3.4.0 (board M33Coming): Coming up, every new game he cares about on one page, is its own stop before Steam.

export const STORE_NAMES: Record<StoreId, string> = { coming: "Coming up", steam: "Steam", xbox: "Xbox", epic: "Epic Games", gog: "GOG" };

export type SectionId =
  | "featured" | "deals" | "new" | "top" | "wishlist" | "categories"      // Steam
  | "gamepass"                                                             // Xbox (Featured and Deals shared)
  | "free" | "notOnSteam"                                                  // Epic (New and Deals shared)
  | "best"                                                                 // GOG
  | "coming";                                                              // Coming up (3.4.0): one page

export const SECTIONS: Record<StoreId, readonly { id: SectionId; label: string }[]> = {
  coming: [{ id: "coming", label: "Coming up" }],
  steam: [
    { id: "featured", label: "Featured" }, { id: "deals", label: "Deals" }, { id: "new", label: "New and trending" },
    { id: "top", label: "Top sellers" }, { id: "wishlist", label: "Wishlist" }, { id: "categories", label: "Categories" },
  ],
  xbox: [{ id: "featured", label: "Featured" }, { id: "gamepass", label: "Game Pass" }, { id: "deals", label: "Deals" }],
  // Core 3.1.0 (A7): Epic's New is gone; it needed Epic's store search, which refuses Core. Deals are CheapShark's.
  epic: [{ id: "free", label: "Free this week" }, { id: "notOnSteam", label: "Not on Steam" }, { id: "deals", label: "Deals" }],
  gog: [{ id: "best", label: "Best sellers" }, { id: "deals", label: "Deals" }, { id: "notOnSteam", label: "Not on Steam" }],
};

/** Core 3.1.0 (A7): the sections a store's pills show. A section whose list came back with nothing is hidden, except
 *  the one he is on (it says so calmly) and the store's first; nothing is hidden while nothing has been read. */
export function shownSections<T extends { id: SectionId }>(sections: readonly T[], empty: ReadonlySet<string>, current: SectionId): T[] {
  return sections.filter((entry, at) => at === 0 || entry.id === current || !empty.has(entry.id));
}

/** The next store on L2 (-1) or R2 (1), round the four; the store itself when the list is one long. */
export function turnStore(current: StoreId, side: number, stores: readonly StoreId[] = STORES): StoreId {
  const at = Math.max(0, stores.indexOf(current));
  const next = (at + (side < 0 ? -1 : 1) + stores.length) % stores.length;
  return stores[next] ?? current;
}

/** A store remembered from before (the page opens on the last one used); anything else is Steam. */
export function storeOr(value: unknown): StoreId {
  return typeof value === "string" && (STORES as readonly string[]).includes(value) ? value as StoreId : "steam";
}

/** A section remembered for a store, if that store has it; else its first. */
export function sectionOr(store: StoreId, value: unknown): SectionId {
  const sections = SECTIONS[store];
  return sections.find((entry) => entry.id === value)?.id ?? sections[0].id;
}

/** The log line on each change: "store: showing steam/featured (40 games)". */
export function showingLine(store: StoreId, section: SectionId, games?: number): string {
  return `[core] store: showing ${store}/${section}${games != null ? ` (${games} games)` : ""}`;
}

// ---- Deal of the day: a carousel of up to five --------------------------------------------------------------------------

export const DEAL_SLIDES = 5;
/** The carousel turns by itself every 8 s, only while focus is on a shelf below it. */
export const DEAL_TURN_MS = 8_000;

export type DealCandidate = { id: string; discount?: number | null; score?: number | null; owned?: boolean };

/** Core 3.0.0 (L9): where a slide came from; the card says so in a small line above the title. */
export type DealSource = "featured" | "special" | "top" | "wish" | "free";
export const DEAL_SOURCE_LINES: Record<DealSource, string> = {
  featured: "Steam featured", special: "Steam special", top: "Top deal", wish: "On your wishlist", free: "Free to keep",
};

export type DealLists<T> = { wishlist?: readonly T[]; specials?: readonly T[]; featured?: readonly T[]; topDeals?: readonly T[] };

/**
 * Steam's five (Core 3.0.0, L9: "should be more than just wishlists suggestions"). The wishlist has its own shelf right
 * under the carousel, so it gets one slide at most (its biggest cut). The rest come in turn from Steam's front-page
 * picks, Steam's specials rated 7 or better and CheapShark's best-rated Steam deals, each on sale, plus one game free to
 * keep when there is one. Owned games stay out, each game once. With nothing on sale, Steam's own first specials, so
 * the hero is never empty.
 */
export function steamDealPicks<T extends DealCandidate>(lists: DealLists<T>, most = DEAL_SLIDES): (T & { source: DealSource })[] {
  const byCut = (a: T, b: T) => (b.discount ?? 0) - (a.discount ?? 0);
  const onSale = (game: T) => (game.discount ?? 0) > 0 && (game.discount ?? 0) < 100 && !game.owned;
  const all = [...(lists.featured ?? []), ...(lists.specials ?? []), ...(lists.topDeals ?? []), ...(lists.wishlist ?? [])];
  const free = all.filter((game) => (game.discount ?? 0) >= 100 && !game.owned).slice(0, 1);
  const turns: [DealSource, T[]][] = [
    ["featured", (lists.featured ?? []).filter(onSale)],
    ["special", (lists.specials ?? []).filter((game) => onSale(game) && (game.score ?? 0) >= 7).sort(byCut)],
    ["top", (lists.topDeals ?? []).filter(onSale)],
    ["wish", (lists.wishlist ?? []).filter(onSale).sort(byCut).slice(0, 1)],
  ];
  const out: (T & { source: DealSource })[] = [];
  const taken = new Set<string>(free.map((game) => game.id));
  // The free game, when there is one, keeps the last slide; the others take turns for the rest.
  const room = most - free.length;
  for (let round = 0; out.length < room && turns.some(([, list]) => list.length > round); round++) {
    for (const [source, list] of turns) {
      const game = list[round];
      if (!game || taken.has(game.id) || out.length >= room) continue;
      taken.add(game.id);
      out.push({ ...game, source });
    }
  }
  for (const game of free) if (out.length < most) out.push({ ...game, source: "free" });
  if (!out.length) for (const game of lists.specials ?? []) {
    if (out.length >= most) break;
    if (!game.owned && !taken.has(game.id)) { taken.add(game.id); out.push({ ...game, source: "special" }); }
  }
  return out;
}

/** Interleaves lists (Game Pass arrivals and deals on Xbox), each game once, up to `most`. */
export function interleave<T extends { id: string }>(lists: readonly (readonly T[])[], most = DEAL_SLIDES): T[] {
  const out: T[] = [];
  for (let round = 0; out.length < most && lists.some((list) => list.length > round); round++) {
    for (const list of lists) {
      const item = list[round];
      if (item && out.length < most && !out.some((kept) => kept.id === item.id)) out.push(item);
    }
  }
  return out;
}

/** The slide after a step left or right. Core 3.0.0 (L9): it wraps round, so a card always shows on each side; a single
 *  slide has nowhere to go. */
export function stepSlide(at: number, side: number, count: number): number | null {
  if (count <= 1 || !side) return null;
  return (((at + Math.sign(side)) % count) + count) % count;
}

/** The shortest way round from one slide to another (+1 for the next, -1 for the one before), for the wrapping track. */
export function slideDelta(from: number, to: number, count: number): number {
  if (count <= 0) return 0;
  const ahead = (((to - from) % count) + count) % count;
  return ahead > count / 2 ? ahead - count : ahead;
}

/** The slide the 8 s turn shows next: round the five. */
export function autoSlide(at: number, count: number): number {
  return count ? (at + 1) % count : 0;
}

// ---- The store page's stat row (board T24StoreGame) ---------------------------------------------------------------------

export type StatCell = { value: string; label: string };

export type StatInput = {
  steam?: { price: string; amount: number | null; cut?: number } | null;
  cheapest?: { price: string; amount: number | null; shop: string; keyShop?: boolean } | null;
  /** The lowest price ever, and how far today's Steam price is below its usual one. */
  lowest?: string | null;
  lowestCut?: number | null;
  dlc?: number;
  hours?: number | null;
  userScore?: number | null;
  free?: boolean;
};

/** "$19.99 Steam | $14.49 cheapest, key shop | −27% lowest ever | 11 h to beat": the cheapest only when it beats Steam,
 *  DLC only when there is some, five cells at most. */
export function storeStatCells(input: StatInput): StatCell[] {
  const cells: StatCell[] = [];
  if (input.free) cells.push({ value: "Free", label: "Steam" });
  else if (input.steam) cells.push({ value: input.steam.price, label: input.steam.cut ? `Steam · −${input.steam.cut}%` : "Steam" });
  const steamAmount = input.steam?.amount ?? null;
  const cheapest = input.cheapest;
  if (!input.free && cheapest && cheapest.amount != null && (steamAmount == null || cheapest.amount < steamAmount - 0.004)) {
    cells.push({ value: cheapest.price, label: cheapest.keyShop ? "Cheapest, key shop" : `Cheapest, ${cheapest.shop}` });
  }
  if (!input.free && input.lowestCut && input.lowestCut > 0) cells.push({ value: `−${input.lowestCut}%`, label: "Lowest ever" });
  else if (!input.free && input.lowest) cells.push({ value: input.lowest, label: "Lowest ever" });
  if (input.dlc && input.dlc > 0) cells.push({ value: String(input.dlc), label: "DLC" });
  if (input.hours && input.hours > 0) cells.push({ value: `${Math.round(input.hours)} h`, label: "To beat" });
  if (input.userScore != null) cells.push({ value: String(input.userScore), label: "User score" });
  return cells.slice(0, 5);
}

// ---- Buy and Get --------------------------------------------------------------------------------------------------------

export type StoreAction = "buy" | "get";

/** A free Steam game says Get (Steam's "Add to library" in Core's window); anything with a price says Buy. */
export function storeActionFor(game: { price?: string | null }): StoreAction {
  return game.price === "Free" ? "get" : "buy";
}

/** The Buy sheet's promise (2.5.0): Core no longer bounces him back, so it promises only what it does. */
export const STEAM_SHEET_LINE = "Pay on Steam's page. Core adds it and starts the download.";
export const STEAM_GET_LINE = "Add it on Steam's page. Core starts the download.";

// ---- After buying -------------------------------------------------------------------------------------------------------

/** How often Core reads the owned list while the store window is open, and how long it keeps reading after it closes. */
export const OWNED_EVERY_MS = 10_000;
export const OWNED_AFTER_CLOSE_MS = 10 * 60_000;
/** A purchase whose window never closed stops being watched after this. */
export const OWNED_OPEN_MOST_MS = 60 * 60_000;

/** Whether a watch is over: only time ends it. A read that failed or timed out is "can't tell", never "gone". */
export function watchOver(now: number, since: number, closedAt: number | null): boolean {
  return closedAt != null ? now - closedAt > OWNED_AFTER_CLOSE_MS : now - since > OWNED_OPEN_MOST_MS;
}

/** Core 3.1.0 (A8): the owned check polls only while the Store is showing or a buying window (Core's store window or a
 *  shop's) is still open. Off the Store it rests (the 3.0.0 tour: every 10 s for 16 minutes after he left); a watch
 *  that rests is picked up again when the Store shows, until its time is over. */
export function ownedPollGoes(storeShowing: boolean, windowOpen: boolean): boolean {
  return storeShowing || windowOpen;
}

// ---- Xbox: Owned only when bought ---------------------------------------------------------------------------------------

/** History alone doesn't prove a purchase (80 of his Xbox games are history-only): Owned only when the Store says bought
 *  or the library has it; a played game the Store doesn't vouch for reads Played. */
export function xboxMark(input: { inLibrary: boolean; storeSays?: string | null; played: boolean }): "Owned" | "Played" | null {
  if (input.inLibrary || input.storeSays === "owned") return "Owned";
  return input.played ? "Played" : null;
}

// ---- DLC lookups only for tiles on screen -------------------------------------------------------------------------------

export const DLC_LOOKUP_WAIT_MS = 500;

/** The tiles of a rail worth asking about: the focused one and the few either side that fit on the screen. */
export function onScreen(length: number, focus: number, shown = 6): [number, number] {
  if (length <= 0) return [0, 0];
  const start = Math.max(0, Math.min(focus - 1, length - shown));
  return [start, Math.min(length, start + shown)];
}

// ---- Core 3.2.0 (3.1.0 tour B2, board Tour31Shop's key step): the key prompt ----

/** The key as the prompt shows it: every group dotted out but the last four characters ("•••••-•••••-7QX4" for
 *  AAAAA-BBBBB-C7QX4). Only those four are ever drawn; the key itself is never kept or logged. */
export function maskKey(key: string): string {
  const groups = key.trim().toUpperCase().split("-").filter(Boolean);
  if (!groups.length) return "";
  const last = groups[groups.length - 1];
  const tail = last.slice(-4);
  const lastShown = "\u2022".repeat(Math.max(0, last.length - tail.length)) + tail;
  return [...groups.slice(0, -1).map((group) => "\u2022".repeat(group.length)), lastShown].join("-");
}

/** The words on the key prompt (board Tour31Shop). Core opens Steam's Activate page with the key in its field; he accepts
 *  Steam's agreement and presses Continue there. */
export const KEY_STEP = {
  title: "Activate this key?",
  noKeyTitle: "Got a key? Steam can take it from here.",
  line: "Core opens Steam's Activate page with the key in its field. You accept Steam's agreement there.",
  noKeyLine: "Type the key here, or open Steam's Activate page and enter it there.",
  found: "Found on your clipboard after the shop closed. Core keeps no copy.",
  go: "Activate on Steam",
} as const;

/** Core 3.3.0 (3.2.0 tour T1): shelves Core already has, filling Featured when fewer than four of Steam's own came. Each
 *  fill shelf leaves out games already shown above it and needs at least four left to be worth a row. */
export function fillShelves<G extends { id: string }>(steamShelves: number, shown: readonly string[], candidates: readonly { id: string; title: string; games: readonly G[] }[]):
  { id: string; title: string; games: G[] }[] {
  const out: { id: string; title: string; games: G[] }[] = [];
  const seen = new Set(shown);
  for (const candidate of candidates) {
    if (steamShelves + out.length >= 4) break;
    const games = candidate.games.filter((game) => !seen.has(game.id));
    if (games.length < 4) continue;
    for (const game of games) seen.add(game.id);
    out.push({ id: candidate.id, title: candidate.title, games });
  }
  return out;
}

export type ShelfSeen = { id: string; top: number; height: number; opacity: number; images: number; loaded: number };

/** Core 3.3.0 (3.2.0 tour T1): the probe's words, "body 540px (scroll 0 of 900), Steam shelves top 12, new 12; shelves:
 *  wish-deals at 260 h 150 o1 img 6/6, top at 420 h 150 o1 img 0/6 (cut at the foot); whole 1 of 2". Sizes in CSS px. */
export function shelfProbe(seen: { bodyHeight: number; scrollTop: number; scrollHeight: number; steamShelves: string[] | null; shelves: readonly ShelfSeen[] }): string {
  const px = (value: number) => Math.round(value);
  const whole = seen.shelves.filter((shelf) => shelf.height > 0 && shelf.opacity > 0 && shelf.top + shelf.height <= seen.bodyHeight).length;
  const list = seen.shelves.map((shelf) => {
    const where = shelf.height <= 0 ? " (no height)" : shelf.opacity <= 0 ? " (see-through)" : shelf.top >= seen.bodyHeight ? " (below the foot)"
      : shelf.top + shelf.height > seen.bodyHeight ? " (cut at the foot)" : "";
    return `${shelf.id} at ${px(shelf.top)} h ${px(shelf.height)} o${Math.round(shelf.opacity * 100) / 100} img ${shelf.loaded}/${shelf.images}${where}`;
  }).join(", ");
  const steam = seen.steamShelves == null ? "Steam's front page not read" : seen.steamShelves.length ? `Steam shelves ${seen.steamShelves.join(", ")}` : "Steam shelves none";
  return `body ${px(seen.bodyHeight)}px (scroll ${px(seen.scrollTop)} of ${px(seen.scrollHeight)}), ${steam}; shelves: ${list || "none"}; whole ${whole} of ${seen.shelves.length}`;
}
