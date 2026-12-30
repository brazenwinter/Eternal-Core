// Core's Steam storefront (Core 1.3.0): prices, DLC, the facts each store game carries as tags (reviews, Steam
// Deck, the price before the discount; src-tauri/src/eternal/store.rs) and the Buy sheet's state.
// Rust side: src-tauri/src/eternal/storefront.rs (prices, DLC, sorted lists) and buy.rs (the three ways to buy).
import { growFromPress } from "../perf/motion34"; // Core 3.4.0
import { create } from "zustand";
import { api } from "../../api";
import { errorText, locale, steamLanguage, t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game, StorePage } from "../../types";
import { core, refreshCoreSecrets, useCoreSecrets } from "../coreApi";
import { shopHidden } from "../storeSwitchRules"; // Core 3.3.0
import { purchaseScreenBack, watchForPurchase, watchNewGames } from "./afterBuy";

// ---- Facts on a store game -------------------------------------------------------------------------

/** A price as a number, from Steam's text in the player's currency ("$7.49", "7,49€", "1.299,00 ₽", "¥ 1,980"). */
export function priceAmount(text: string | null | undefined): number | null {
  if (!text) return null;
  const digits = text.replace(/[^\d.,]/g, "");
  if (!/\d/.test(digits)) return null;
  const at = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
  // A separator followed by exactly two digits is the decimal point; otherwise it groups thousands.
  const hasDecimals = at >= 0 && digits.length - at - 1 === 2;
  const whole = (hasDecimals ? digits.slice(0, at) : digits).replace(/[.,]/g, "");
  const cents = hasDecimals ? digits.slice(at + 1) : "0";
  const value = Number(`${whole}.${cents}`);
  return Number.isFinite(value) ? value : null;
}

/** The currency's sign as Steam writes it in a price ("$", "€", "£"…), for "Under $20". */
export function currencySign(text: string | null | undefined): string {
  return (text ?? "").replace(/[\d.,\s]/g, "").trim() || "$";
}

const tagValue = (game: Game, prefix: string) => game.tags?.find((tag) => tag.startsWith(prefix))?.slice(prefix.length) ?? null;

export type Reviews = { score: number; percent: number; label: string };
export function reviewsOf(game: Game): Reviews | null {
  const value = tagValue(game, "review:");
  if (!value) return null;
  const [score, percent, ...label] = value.split(":");
  return { score: Number(score) || 0, percent: Number(percent) || 0, label: label.join(":") };
}

/** A title as the storefront shows it (Core 1.4.0): no ™, ® or ©. The game's page and receipts keep Steam's exact name. */
export const shownName = (name: string) => name.replace(/[\u2122\u00AE\u00A9]/g, "").replace(/\s{2,}/g, " ").trim();

/** "61% Positive" (Core 1.4.0) rather than Steam's word for it; Steam's word when there's no share yet. */
export function ratingText(game: Game): string | null {
  const reviews = reviewsOf(game);
  if (!reviews) return null;
  return reviews.percent > 0 ? t("{n}% Positive", { n: reviews.percent }) : reviews.label || null;
}

/** Steam Deck: 3 verified, 2 playable, 1 unsupported. */
export const deckOf = (game: Game) => Number(tagValue(game, "deck:")) || 0;
/** Steam's price before the discount, in the player's currency. */
export const wasOf = (game: Game) => (game.discount ? tagValue(game, "was:") : null);
export const isFree = (game: Game) => game.price === "Free";

/** Steam's header art (460×215), the landscape capsule the storefront shows. */
export function capsuleArt(game: Game): string[] {
  const id = game.steamAppId;
  return [...(game.art.icon ?? []), ...(id ? [`https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${id}/header.jpg`,
    `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/header.jpg`] : [])];
}

/** Wide key art for the deal of the day. */
export function heroArt(game: Game): string[] {
  const id = game.steamAppId;
  return [...(game.art.hero ?? []), ...(id ? [`https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${id}/library_hero.jpg`] : []), ...capsuleArt(game)];
}

// ---- Prices -----------------------------------------------------------------------------------------

type ItadDeal = { shop: string; price: string; regular?: string | null; cut: number; amount: number };
type ItadPrices = { best?: ItadDeal | null; steam?: ItadDeal | null; lowest?: string | null; store?: ItadDeal | null; stores?: ItadDeal[]; elsewhere?: ItadDeal[] };
type GgPrices = { retail?: string | null; retailAmount?: number | null; keys?: string | null; keysAmount?: number | null; lowestRetail?: string | null; lowestKeys?: string | null };
/** Core 2.0.0: CheapShark's Steam-key shops (US dollars), when IsThereAnyDeal isn't set up or doesn't answer (src-tauri/src/eternal/cheapshark.rs). */
type CheapPrices = { stores: ItadDeal[]; lowest?: string | null };
type AllPrices = { itad: ItadPrices | null; ggdeals: GgPrices | null; cheapshark?: CheapPrices | null; problems: string[] };

/** One way to buy: who sells it, what it costs now, and what it cost before. */
export type Offer = {
  shop: string; price: string; amount: number | null; was?: string | null; cut?: number; source: "steam" | "itad" | "ggdeals" | "cheapshark";
};

export type GamePrices = {
  at: number;
  steam: Offer | null;
  /** Every official shop that sells Steam keys, cheapest first (Core 2.1.0: IsThereAnyDeal by default, any shop whose
   *  DRM is Steam; CheapShark without its key). Never GOG or Epic, which sell their own copies. */
  stores: Offer[];
  /** gg.deals' lowest key-shop price, with its key (Buy's "Compare key sites" row, with gg.deals' credit). */
  keys: Offer | null;
  /** The same game on another platform's own store (GOG, Epic…), for "Also on GOG $17.99". */
  elsewhere: { shop: string; price: string }[];
  lowest: string | null;
  /** The services that answered. */
  sources: string[];
  problems: string[];
};

export type DlcInfo = { count: number; allDlc?: { name: string; price?: string | null; cut: number; package?: number } | null };

type PriceState = {
  prices: Record<number, GamePrices>;
  dlc: Record<number, DlcInfo>;
  loading: Record<number, boolean>;
};
export const useStorePrices = create<PriceState>(() => ({ prices: {}, dlc: {}, loading: {} }));

const country = () => (locale().split("-")[1] ?? navigator.language.split("-")[1] ?? "US").toUpperCase();
const KEEP_MS = 30 * 60_000;

function combine(game: Game, found: AllPrices): GamePrices {
  const steamText = game.price && !isFree(game) ? game.price : found.itad?.steam?.price ?? null;
  const steam: Offer | null = steamText ? { shop: "Steam", price: steamText, amount: priceAmount(steamText), was: wasOf(game), cut: game.discount ?? 0, source: "steam" } : null;
  const gg = found.ggdeals;
  // Official Steam-key shops, one row per shop, cheapest first.
  const official = new Map<string, Offer>();
  const add = (offer: Offer) => {
    const known = official.get(offer.shop.toLowerCase());
    if (!known || (offer.amount ?? Infinity) < (known.amount ?? Infinity)) official.set(offer.shop.toLowerCase(), offer);
  };
  for (const deal of found.itad?.stores ?? []) add({ shop: deal.shop, price: deal.price, amount: deal.amount, was: deal.cut ? deal.regular : null, cut: deal.cut, source: "itad" });
  for (const deal of found.cheapshark?.stores ?? []) add({ shop: deal.shop, price: deal.price, amount: deal.amount, was: deal.cut ? deal.regular : null, cut: deal.cut, source: "cheapshark" });
  const stores = [...official.values()].sort((a, b) => (a.amount ?? Infinity) - (b.amount ?? Infinity));
  const keys: Offer | null = gg?.keys ? { shop: "gg.deals", price: gg.keys, amount: gg.keysAmount ?? priceAmount(gg.keys), source: "ggdeals" } : null;
  const elsewhere = (found.itad?.elsewhere ?? []).filter(({ shop }) => !shopHidden(useStore.getState().settings?.sources, shop)).slice(0, 2).map(({ shop, price }) => ({ shop, price }));
  const sources = [found.itad && "IsThereAnyDeal", found.cheapshark && "CheapShark", gg && "gg.deals"].filter(Boolean) as string[];
  return { at: Date.now(), steam, stores, keys, elsewhere, lowest: found.itad?.lowest ?? found.cheapshark?.lowest ?? gg?.lowestRetail ?? null, sources, problems: found.problems ?? [] };
}

/** Every price for a store game (Steam's own, IsThereAnyDeal's or CheapShark's shops, gg.deals' key price), kept 30 minutes. */
export async function loadPrices(game: Game, force = false) {
  const appid = game.steamAppId;
  if (!appid) return;
  const state = useStorePrices.getState();
  const kept = state.prices[appid];
  if (state.loading[appid] || (!force && kept && Date.now() - kept.at < KEEP_MS)) return;
  useStorePrices.setState((s) => ({ loading: { ...s.loading, [appid]: true } }));
  let found: AllPrices = { itad: null, ggdeals: null, problems: [] };
  let failed = false;
  try {
    // Which keys are set is read once per run (it used to wait for Settings to open, so prices didn't show until then).
    // 4.0.0 (code check N0542): inside the try, so a failed read can't leave the game on "Reading prices…".
    if (!useCoreSecrets.getState().loaded) await refreshCoreSecrets();
    // Always asked (Core 2.0.0): CheapShark needs no key, so the cheapest official shop shows without one.
    found = await core<AllPrices>("store_prices", { appid, country: country() });
  } catch (error) {
    console.warn("[core] store prices", error);
    found = { itad: null, ggdeals: null, problems: [errorText(error)] };
    failed = true;
  } finally {
    // 4.0.0 (code check N0541, N1430): a failed read keeps the good prices already here, and with none it is asked again a
    // minute later instead of standing for 30 minutes as a real answer.
    useStorePrices.setState((s) => {
      const known = s.prices[appid];
      const answer = failed && known && !known.problems.length ? known
        : failed ? { ...combine(game, found), at: Date.now() - KEEP_MS + 60_000 } : combine(game, found);
      return { prices: { ...s.prices, [appid]: answer }, loading: { ...s.loading, [appid]: false } };
    });
  }
}

/** The game's DLC and whether a package on sale includes all of it. */
export async function loadDlc(game: Game) {
  const appid = game.steamAppId;
  if (!appid || useStorePrices.getState().dlc[appid]) return;
  try {
    const info = await core<DlcInfo>("store_dlc", { appid });
    useStorePrices.setState((s) => ({ dlc: { ...s.dlc, [appid]: info } }));
  } catch (error) {
    console.warn("[core] store dlc", error);
  }
}

/** Every official way to buy (Steam and the Steam-key shops), cheapest first; the Buy sheet's main row is the first.
 *  Key sites aren't among them: their prices are gg.deals', one row away (Core 2.1.0). */
export function officialOffers(prices: GamePrices | undefined, steamFallback: Offer | null = null): Offer[] {
  const steam = prices?.steam ?? steamFallback;
  const list = [...(prices?.stores ?? []), ...(steam ? [steam] : [])];
  // CheapShark's prices are US dollars: where Steam charges another currency they can't be compared, so they go last.
  const local = steam ? currencySign(steam.price) : "$";
  const key = (offer: Offer) => offer.source === "cheapshark" && local !== "$" ? Infinity : offer.amount ?? Infinity;
  // Steam first among equals: the price is the same and Steam needs no key.
  return list.sort((a, b) => key(a) - key(b) || (a.amount ?? Infinity) - (b.amount ?? Infinity) || (a.source === "steam" ? -1 : b.source === "steam" ? 1 : 0));
}

/** The cheapest official offer, for "Buy · from $31.20". */
export function cheapest(prices: GamePrices | undefined): Offer | null {
  return officialOffers(prices).find((offer) => offer.amount != null) ?? null;
}

export function sourcesLine(prices: GamePrices | undefined): string | null {
  if (!prices?.sources.length) return null;
  const minutes = Math.max(0, Math.round((Date.now() - prices.at) / 60_000));
  const when = minutes < 1 ? t("just now") : minutes === 1 ? t("a minute ago") : t("{n} minutes ago", { n: minutes });
  return t("Prices from {sources}, read {when}.", { sources: prices.sources.join(t(" and ")), when });
}

// ---- Sorted lists -----------------------------------------------------------------------------------

export type SortId = "discount" | "price" | "reviews" | "newest" | "name";
export type Filters = { hideOwned: boolean; deck: boolean; under20: boolean };

/** A page of a store list, in Steam's own sort where Steam has one (discount is sorted here). */
export async function sortedPage(list: string, tag: number | null, start: number, sort: SortId, deck: boolean): Promise<StorePage> {
  const page = await core<StorePage>("store_list", { list, tag, start, sort, deck, language: steamLanguage() });
  useStore.setState((s) => ({ storeGames: { ...s.storeGames, ...Object.fromEntries(page.games.map((g) => [g.id, g])) } }));
  return page;
}

export function sortGames(games: Game[], sort: SortId): Game[] {
  const list = [...games];
  const amount = (g: Game) => (isFree(g) ? 0 : priceAmount(g.price) ?? Number.POSITIVE_INFINITY);
  switch (sort) {
    case "discount": return list.sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0));
    case "price": return list.sort((a, b) => amount(a) - amount(b));
    case "reviews": return list.sort((a, b) => (reviewsOf(b)?.score ?? 0) - (reviewsOf(a)?.score ?? 0) || (reviewsOf(b)?.percent ?? 0) - (reviewsOf(a)?.percent ?? 0));
    case "newest": return list.sort((a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? ""));
    case "name": return list.sort((a, b) => a.name.localeCompare(b.name, locale()));
  }
}

export function filterGames(games: Game[], filters: Filters, owned: Set<string>): Game[] {
  return games.filter((g) => (!filters.hideOwned || !owned.has(g.id))
    && (!filters.deck || deckOf(g) === 3)
    && (!filters.under20 || isFree(g) || (priceAmount(g.price) ?? Infinity) < 20));
}

// ---- Buy ---------------------------------------------------------------------------------------------

/** Core 2.5.0: what a Buy is for beyond the game itself: a DLC's game (its switch turns on once bought), or a bundle's
 *  package (Core's window opens the package's page). */
export type BuyExtra = { parent?: number; package?: number };

type BuyState = {
  /** The game the Buy sheet is open for. */
  game: Game | null;
  extra: BuyExtra;
  /** After a key site's or the cheapest store's window closes: offer Steam's "Activate a product". */
  activate: Game | null;
};
export const useBuy = create<BuyState>(() => ({ game: null, extra: {}, activate: null }));

export function openBuy(game: Game, extra: BuyExtra = {}) {
  if (!game.steamAppId) return;
  void loadPrices(game);
  useBuy.setState({ game, extra });
}

async function run<T>(command: string, args: Record<string, unknown>): Promise<T | undefined> {
  try { return await core<T>(command, args); }
  catch (error) { toast(errorText(error), "warn"); return undefined; }
}

/** Buy › Steam (Core 2.5.0): the game's, DLC's or bundle's page in Core's own store window, never Big Picture. Core then
 *  watches what the account owns (afterBuy.ts) and starts the download itself. */
export async function buyOnSteam(game: Game, extra: BuyExtra = useBuy.getState().extra) {
  useBuy.setState({ game: null, extra: {} });
  const route = await run<string>("buy_on_steam", { appid: game.steamAppId, package: extra.package ?? null });
  if (route) watchForPurchase(game, extra.package ? "bundle" : extra.parent ? "dlc" : "game", extra);
}

/** Core 2.5.0: Xbox Buy, xbox.com's page in Core's own window (Edge while that's untried on his PC, if it can't open). */
export async function buyOnXbox(product: string) {
  await run<string>("buy_on_xbox", { product });
}

/** Which game a shop's page was opened for, until its window closes (then: activate the key). */
const shopPages = new Map<string, Game>();

/** 3.4.0 (code check N0537/N1420): what Buy was opened for (a DLC's parent, a bundle's package), kept with the game a
 *  shop's page was opened for, so its key is activated and watched as that DLC, not as a new game. */
const shopExtras = new Map<number | string, BuyExtra>();

/** 3.4.0 (code check N1427): whether the command went through (its value aside). */
async function runOk(command: string, args: Record<string, unknown>): Promise<boolean> {
  try { await core(command, args); return true; }
  catch (error) { toast(errorText(error), "warn"); return false; }
}

export async function buyAtShop(game: Game, shop: "store" | "keys", name?: string, price?: string, cut?: number) {
  const extra = useBuy.getState().extra;
  useBuy.setState({ game: null, extra: {} });
  const page = `core-buy:${shop}:${game.steamAppId}`;
  shopPages.set(page, game);
  if (game.steamAppId != null && (extra.parent || extra.package)) shopExtras.set(game.steamAppId, extra);
  growFromPress(); // 3.4.0 (board M34Motion3): the page grows from the press while Core's shop window opens
  // N1427: a page that didn't open isn't watched for an hour. 3.4.0 (perf slice): the price on Core's top line.
  if (!(await runOk("buy_at_shop", { appid: game.steamAppId, shop, name: name && name !== "gg.deals" ? name : null, title: shownName(game.name), price: price ?? null,
    cut: cut != null && cut > 0 && cut < 100 ? Math.round(cut) : null }))) { // 4.0.0 (drawing 69): "Steam key · 25% off" on the top line
    shopPages.delete(page);
    return;
  }
  watchForPurchase(game, "shop", extra);
}

/** Steam's "Activate a product" in Core's own store window, with the key filled in when one is given. The key is
 *  passed straight on and never kept; once Steam has it, the game shows up in the library (afterBuy.ts). */
export async function activateOnSteam(game: Game, key?: string | null) {
  useBuy.setState({ activate: null });
  const extra = (game.steamAppId != null ? shopExtras.get(game.steamAppId) : undefined) ?? {};
  if (!(await runOk("steam_activate_product", { key: key ?? null }))) return; // N1427
  if (game.steamAppId != null) shopExtras.delete(game.steamAppId);
  watchForPurchase(game, extra.parent && !extra.package ? "dlc" : "key", extra);
}

// A shop's Edge window closed and Core is in front again: offer to activate the key, and look for the game.
let watching = false;
export function watchBuyReturns() {
  if (watching) return;
  watching = true;
  api.on("app-focus-returned", (id) => {
    if (typeof id !== "string") return;
    const game = shopPages.get(id);
    if (!game) return;
    shopPages.delete(id);
    useBuy.setState({ activate: game });
    purchaseScreenBack();
  });
  watchNewGames();
}
