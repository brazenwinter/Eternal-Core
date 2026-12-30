// Core's Steam store (Core 1.3.0, the signed-off store boards of 19 Dec 2026): a storefront in the Home's design
// language. Featured has the deal of the day and shelves of Steam capsules with their prices; Deals, New and
// trending, Top sellers, Wishlist and each category are grids that X sorts and filters (Steam sorts by price,
// reviews, release date and name itself; discount is sorted here). A opens the game's page (every price, Buy).
// Shown by views/Steam.tsx unless Aster mode is on, which keeps Aster's own store.
// Core 1.4.0 (T14Store): the deal of the day is one wide artwork fading into a dark scrim on the left (no second
// cover), titles without ™ or ®, ratings as "61% Positive", tiles with only the discount and the final price over a
// soft bottom shade (the was-price moves to the caption under the shelves), Featured as the smoked-glass pill, and
// each row ending in a "See all →" card. Steam's games keep Steam's white focus; the See all card takes Core's ring.
// Core 2.5.0 (the 2.4.0 tour, board T24Store): Steam's page of the one Store (StoreTab.tsx), which turns between stores on
// L2/R2. Exclusives and the Not on Steam shelf left: Epic and GOG have pages of their own now. The sections are drawn in
// the page under the store's mark (StorePills), and the one remembered is the one it opens on. Deal of the day is a
// carousel of up to five (wishlist deals first, then deals rated 7 or better, owned games left out; storeRules.ts):
// Left/Right on it, five dots, and it turns every 8 s only while focus is on a shelf below. DLC lookups for the tiles'
// All DLC badge wait half a second and ask only for the tiles on screen.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { ShelfRail } from "../../components/ShelfRail";
import { useGridColumns, useScrollFocus } from "../../hooks";
import { t } from "../../i18n";
import { useMeanings } from "../controls/useMeanings";
import { Layer, useInput, type Action } from "../../input";
import { openGameDetails, openGameMenu, setFocus, setSelected, useStore } from "../../store";
import type { Game, StorePage } from "../../types";
import { comingText } from "../store";
import { useWishlistMode } from "../wishlist";
import { api } from "../../api";
import { core } from "../coreApi";
import {
  capsuleArt, currencySign, deckOf, filterGames, heroArt, loadDlc, loadPrices, ratingText, reviewsOf, shownName, sortedPage, sortGames, useStorePrices, wasOf,
  type DlcInfo, type Filters, type SortId,
} from "./data";
import { DealCarousel, StorePills, useDealTurn, type Slide } from "./StoreChrome";
import { DEAL_SOURCE_LINES, DLC_LOOKUP_WAIT_MS, fillShelves, onScreen, shelfProbe, showingLine, stepSlide, steamDealPicks, type DealSource, type SectionId } from "./storeRules";
import { steamLanguage } from "../../i18n";
import "./storefront.css";
import { shelfOverhead } from "../look/shelfFit"; // 3.5.0 (tour note 15)

type ModeId = "featured" | "deals" | "new" | "top" | "wishlist" | "categories";
import { useFollowFocus } from "../screens/room/follow"; // Core 4.0.0 (room slice, M40Follow)
const MODES: { id: ModeId; label: string; list?: string; sort?: SortId }[] = [
  { id: "featured", label: "Featured" },
  { id: "deals", label: "Deals", list: "deals", sort: "discount" },
  { id: "new", label: "New and trending", list: "new" },
  { id: "top", label: "Top sellers", list: "top" },
  { id: "wishlist", label: "Wishlist" },
  { id: "categories", label: "Categories" },
];
const SORTS: { id: SortId; label: string }[] = [
  { id: "discount", label: "Biggest discount" },
  { id: "price", label: "Lowest price" },
  { id: "reviews", label: "Best reviewed" },
  { id: "newest", label: "Newest" },
  { id: "name", label: "Name" },
];
const NO_FILTERS: Filters = { hideOwned: false, deck: false, under20: false };
const moves = new Set<Action>(["up", "down", "left", "right"]);

function FocusLine() {
  return <span className="core-store-line" aria-hidden="true" />;
}

const CHECK = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg>;

const ARROW = <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;

/** A tile's price (Core 1.4.0): only the discount and the price now, legible over the art's bottom shade. */
function TilePrice({ game }: { game: Game }) {
  if (!game.price) return null;
  return <span className="core-store-cap-price">
    {!!game.discount && <span className="core-store-off">−{game.discount}%</span>}
    <span>{game.price === "Free" ? t("Free") : game.price}</span>
  </span>;
}

/** A Steam capsule: the game's header art, its price, Owned and All DLC. */
function Capsule({ game, focused, owned, dlc, onClick }: { game: Game; focused: boolean; owned: boolean; dlc?: DlcInfo; onClick: () => void }) {
  const badges = [owned && t("Owned"), dlc?.allDlc && t("All DLC")].filter(Boolean) as string[];
  const name = shownName(game.name);
  const priced = !owned && !!game.price;
  return <div className={`core-store-cap${focused ? " is-focused" : ""}`} data-ui-click="" onClick={onClick} aria-label={name}>
    <Img srcs={capsuleArt(game)} className="core-store-cap-art" lazy fallback={<span className="core-store-cap-name">{name}</span>} />
    {(priced || badges.length > 0) && <span className="core-store-cap-shade" aria-hidden="true" />}
    {badges.length > 0 && <span className="core-store-own">{CHECK}{badges.join(" · ")}</span>}
    {priced && <TilePrice game={game} />}
    {focused && <FocusLine />}
  </div>;
}

/** Pages of a list, kept per list so coming back to it doesn't start over. */
function usePager(key: string | null, load: ((start: number) => Promise<StorePage>) | null, active: boolean) {
  const pages = useRef(new Map<string, { games: Game[]; more: boolean; busy: boolean; failed: boolean }>());
  const [, redraw] = useState(0);
  const next = useCallback(() => {
    if (!key || !load) return;
    const page = pages.current.get(key) ?? { games: [], more: true, busy: false, failed: false };
    pages.current.set(key, page);
    if (page.busy || !page.more) return;
    page.busy = true; page.failed = false;
    redraw((n) => n + 1);
    load(page.games.length).then((found) => {
      const seen = new Set(page.games.map((g) => g.id));
      const fresh = found.games.filter((g) => !seen.has(g.id));
      page.games = [...page.games, ...fresh];
      page.more = found.more && fresh.length > 0;
    }).catch(() => { page.failed = true; page.more = false; })
      .finally(() => { page.busy = false; redraw((n) => n + 1); });
  }, [key, load]);
  useEffect(() => {
    if (active && key && load && !pages.current.has(key)) next();
  }, [active, key, load, next]);
  const page = key ? pages.current.get(key) : undefined;
  return { games: page?.games ?? [], more: page?.more ?? false, busy: page?.busy ?? !!load, failed: page?.failed ?? false, next };
}

/** Core 3.0.0 (L9): Steam's featured picks and CheapShark's best-rated Steam deals for the Deal of the day (Rust
 *  deal_sources.rs, kept 30 min there). Read once the Store is open; kept as store entries so their pages open. */
type DealSourceLists = { featured: Game[]; topDeals: Game[] };
let dealSourcesAsk: Promise<DealSourceLists> | null = null;
function useDealSources(active: boolean): DealSourceLists | null {
  const [found, setFound] = useState<DealSourceLists | null>(null);
  useEffect(() => {
    if (!active || found) return;
    let live = true;
    dealSourcesAsk ??= core<DealSourceLists>("store_deal_sources", { language: steamLanguage() }).then((lists) => {
      const games = [...lists.featured, ...lists.topDeals];
      if (!games.length) dealSourcesAsk = null; // nothing came back (Steam or CheapShark busy): the next visit asks again
      useStore.setState((s) => ({ storeGames: { ...s.storeGames, ...Object.fromEntries(games.map((g) => [g.id, g])) } }));
      return lists;
    }).catch((error) => {
      dealSourcesAsk = null;
      api.log("warn", `[core:store] deal sources not read: ${error instanceof Error ? error.message : String(error)}`);
      return { featured: [], topDeals: [] };
    });
    void dealSourcesAsk.then((lists) => { if (live) setFound(lists); });
    return () => { live = false; };
  }, [active, found]);
  return found;
}

/** `initialMode`: the section the Store remembered (StoreTab.tsx); `onMode` reports each change for it to remember. */
export function Storefront({ active, initialMode, onMode }: { active: boolean; initialMode?: SectionId; onMode?: (id: SectionId) => void }) {
  const library = useStore((s) => s.games);
  const home = useStore((s) => s.steamStore);
  const wishlistMode = useWishlistMode(active);
  const wishlist = useMemo(() => wishlistMode?.games ?? [], [wishlistMode]);
  const owned = useMemo(() => new Set(library.map((g) => g.id)), [library]);
  const byId = useMemo(() => new Map(library.map((g) => [g.id, g])), [library]);
  const dlc = useStorePrices((s) => s.dlc);

  const modes = MODES.filter((mode) => mode.id !== "wishlist" || wishlist.length);
  const [modeId, setModeId] = useState<ModeId>(() => MODES.some((entry) => entry.id === initialMode) ? initialMode as ModeId : "featured");
  const mode = modes.find((entry) => entry.id === modeId) ?? modes[0];
  const [genre, setGenre] = useState<{ tag: number; name: string } | null>(null);
  const [sortOf, setSortOf] = useState<Partial<Record<string, SortId | null>>>({});
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [panel, setPanel] = useState(false);

  const listKind = mode.id === "categories" ? (genre ? "top" : null) : mode.list ?? null;
  const sortKey = mode.id === "categories" ? `tag:${genre?.tag ?? ""}` : mode.id;
  const defaultSort = mode.sort ?? null;
  const sort = sortOf[sortKey] === undefined ? defaultSort : sortOf[sortKey] ?? null;
  // Steam sorts its own lists by everything but the discount, which is sorted here.
  const serverSort = sort && sort !== "discount" ? sort : "";
  const pagerKey = listKind ? `${listKind}:${genre?.tag ?? ""}:${serverSort}:${filters.deck}` : null;
  const load = useMemo(() => (listKind ? (start: number) => sortedPage(listKind, mode.id === "categories" ? genre?.tag ?? null : null, start, (serverSort || "") as SortId, filters.deck) : null),
    [listKind, genre?.tag, serverSort, filters.deck, mode.id]);
  const pager = usePager(pagerKey, load, active);

  const isGrid = mode.id !== "featured" && !(mode.id === "categories" && !genre);
  const gridGames = useMemo(() => {
    if (!isGrid) return [];
    const base = mode.id === "wishlist" ? wishlist : pager.games;
    const shown = filterGames(base, filters, owned);
    return sort && (sort === "discount" || mode.id === "wishlist") ? sortGames(shown, sort) : shown;
  }, [isGrid, mode.id, wishlist, pager.games, filters, owned, sort]);
  const sign = currencySign(gridGames.find((g) => g.price && g.price !== "Free")?.price ?? home?.shelves[0]?.games.find((g) => g.price)?.price);

  // Core 3.0.0 (L9): up to five deals from four sources, at most one from the wishlist (storeRules.steamDealPicks), owned
  // games left out, each with the line saying where it's from.
  const dealSources = useDealSources(active && mode.id === "featured");
  // ---- Featured: the deal of the day, then shelves.
  // 3.3.0 (3.2.0 tour T1, "bottom of page empty", third time): Featured never ends short. When fewer than four of Steam's
  // own shelves came, shelves Core already has fill in (storeRules.fillShelves): Steam's featured picks and the best-rated
  // deals, games already on a shelf left out.
  const shelves = useMemo(() => {
    const out: { id: string; title: string; note?: string; games: Game[]; more?: ModeId }[] = [];
    const wishDeals = wishlist.filter((g) => g.discount).sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0));
    if (wishDeals.length) out.push({ id: "wish-deals", title: t("Deals on your wishlist"), note: t("{n} on sale", { n: wishDeals.length }), games: wishDeals, more: "wishlist" });
    const shelf = (id: string) => home?.shelves.find((s) => s.id === id)?.games ?? [];
    const named: [string, string, ModeId | undefined][] = [["top", t("Top sellers"), "top"], ["new", t("New and trending"), "new"], ["deals", t("Deals"), "deals"], ["soon", t("Coming soon"), undefined]];
    const steam = named.filter(([id]) => shelf(id).length).map(([id, title, more]) => ({ id, title, games: shelf(id).slice(0, 12), more }));
    out.push(...steam);
    const fill = fillShelves(steam.length, out.flatMap((entry) => entry.games.map((game) => game.id)), [
      { id: "fill-featured", title: t("Featured on Steam"), games: dealSources?.featured ?? [] },
      { id: "fill-top", title: t("Top deals"), games: dealSources?.topDeals ?? [] },
    ]);
    out.push(...fill.map((entry) => ({ ...entry, games: entry.games.slice(0, 12) })));
    return out;
  }, [home, wishlist, dealSources]);
  const deals = useMemo(() => {
    const tagged = (list: Game[]) => list.map((game) => ({ id: game.id, game, discount: game.discount, score: reviewsOf(game)?.score ?? 0, owned: owned.has(game.id) }));
    return steamDealPicks({ wishlist: tagged(wishlist), specials: tagged(home?.shelves.find((s) => s.id === "deals")?.games ?? []),
      featured: tagged(dealSources?.featured ?? []), topDeals: tagged(dealSources?.topDeals ?? []) });
  }, [home, wishlist, owned, dealSources]);
  // The log says what the carousel drew from, once its sources have settled.
  useEffect(() => {
    if (!active || !deals.length || !dealSources) return;
    const count = (source: DealSource) => deals.filter((deal) => deal.source === source).length;
    api.log("info", `[core:store] deal of the day: ${deals.length} slides (featured ${count("featured")}, special ${count("special")}, top ${count("top")}, wishlist ${count("wish")}, free ${count("free")})`);
  }, [active, deals.length, dealSources]); // eslint-disable-line react-hooks/exhaustive-deps
  const hasDeal = deals.length > 0;
  const rows = (hasDeal ? 1 : 0) + shelves.length;
  const [row, setRow] = useState(0);
  const [cols, setCols] = useState<Record<string, number>>({});
  const r = Math.min(row, Math.max(0, rows - 1));
  const shelfAt = hasDeal ? r - 1 : r;
  const shelf = shelfAt >= 0 ? shelves[shelfAt] : undefined;
  const shelfLength = (s: typeof shelves[number]) => s.games.length;
  const tilesIn = (s: typeof shelves[number]) => shelfLength(s) + (s.more ? 1 : 0);
  const c = shelf ? Math.min(cols[shelf.id] ?? 0, tilesIn(shelf) - 1) : 0;
  const [slide, setSlide] = useDealTurn(deals.length, mode.id === "featured" && hasDeal && r > 0, active && !panel);
  const deal = hasDeal ? deals[slide] : undefined;

  // ---- Grids and categories: one index each.
  const [indexOf, setIndexOf] = useState<Record<string, number>>({});
  const gridKey = `${mode.id}:${genre?.tag ?? ""}`;
  const genres = home?.genres ?? [];
  const count = mode.id === "categories" && !genre ? genres.length : gridGames.length;
  const i = Math.min(indexOf[gridKey] ?? 0, Math.max(0, count - 1));
  const setI = (n: number) => setIndexOf((s) => ({ ...s, [gridKey]: n }));
  const gridEl = useRef<HTMLDivElement>(null);
  const gridCols = useGridColumns(gridEl, `${gridKey}:${panel}:${count ? 1 : 0}`);
  const body = useRef<HTMLDivElement>(null);
  useScrollFocus(body, `${mode.id}:${genre?.tag}:${r}:${c}:${i}:${panel}`);

  const focusedGame: Game | undefined = mode.id === "featured"
    ? (deal && r === 0 ? deal.game : shelf && c < shelf.games.length ? shelf.games[c] : undefined)
    : isGrid ? gridGames[i] : undefined;

  useEffect(() => {
    if (!active) return;
    setSelected(focusedGame?.id ?? null);
    if (focusedGame) setFocus(byId.get(focusedGame.id) ?? focusedGame);
  }, [active, focusedGame, byId]);
  useFollowFocus(active && focusedGame ? { kind: "store", game: focusedGame } : null); // Core 4.0.0 (room): the monitor follows
  // DLC for the focused game (its All DLC badge), after a moment on it.
  useEffect(() => {
    if (!active || !focusedGame?.steamAppId) return;
    const timer = window.setTimeout(() => void loadDlc(focusedGame), 700);
    return () => window.clearTimeout(timer);
  }, [active, focusedGame]);
  // What Core already knows about the shown games' DLC (from earlier visits this session). Core 2.5.0 (the 2.4.0 review:
  // "DLC lookups fire for every shelf game on every move"): half a second after focus settles, only for the tiles on screen
  // (the focused shelf and the ones either side of it, around the focused tile; the grid's rows around focus).
  const visibleKey = mode.id === "featured" ? `f:${r}:${c}` : `g:${gridKey}:${Math.floor(i / Math.max(1, gridCols))}`;
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      const seen: Game[] = [];
      if (mode.id === "featured") {
        for (let n = Math.max(0, shelfAt - 1); n <= shelfAt + 1 && n < shelves.length; n++) {
          if (n < 0) continue;
          const games = shelves[n].games;
          const [from, to] = onScreen(games.length, n === shelfAt ? c : 0);
          seen.push(...games.slice(from, to));
        }
      } else {
        const perRow = Math.max(1, gridCols);
        const top = Math.max(0, (Math.floor(i / perRow) - 1) * perRow);
        seen.push(...gridGames.slice(top, top + perRow * 4));
      }
      const ids = [...new Set(seen.map((g) => g.steamAppId).filter((id): id is number => !!id && !(id in useStorePrices.getState().dlc)))];
      if (!ids.length) return;
      void core<Record<string, DlcInfo>>("store_dlc_known", { ids }).then((known) => {
        if (Object.keys(known).length) useStorePrices.setState((s) => ({ dlc: { ...s.dlc, ...Object.fromEntries(Object.entries(known).map(([id, info]) => [Number(id), info])) } }));
      }).catch(() => {});
    }, DLC_LOOKUP_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [active, visibleKey, shelves, gridGames]); // eslint-disable-line react-hooks/exhaustive-deps
  // Prices for the slide shown and the next one.
  useEffect(() => {
    if (!active || !hasDeal) return;
    void loadPrices(deals[slide].game);
    if (deals[slide + 1]) void loadPrices(deals[slide + 1].game);
  }, [active, hasDeal, deals, slide]);
  // The log says where he is: "store: showing steam/<section> (n games)", once the section has settled.
  useEffect(() => {
    if (!active) return;
    onMode?.(mode.id);
    const timer = window.setTimeout(() => api.log("info", showingLine("steam", mode.id,
      mode.id === "featured" ? shelves.reduce((sum, s) => sum + s.games.length, 0) : mode.id === "categories" && !genre ? genres.length : gridGames.length)), 1500);
    return () => window.clearTimeout(timer);
  }, [active, mode.id, genre?.tag]); // eslint-disable-line react-hooks/exhaustive-deps

  // The next page comes as the player nears the end of what's here.
  const nearEnd = isGrid && mode.id !== "wishlist" && i >= gridGames.length - gridCols * 2;
  useEffect(() => {
    if (active && nearEnd && pager.more && !pager.busy) pager.next();
  }, [active, nearEnd, pager.more, pager.busy, pager.next]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (game: Game) => openGameDetails(byId.get(game.id) ?? game);
  const toMode = (id: ModeId) => { setModeId(id); setGenre(null); setPanel(false); };
  const switchMode = (d: number) => {
    const at = modes.findIndex((entry) => entry.id === mode.id);
    const next = modes[at + d];
    if (!next) return "edge" as const;
    toMode(next.id);
  };

  // Core 2.3.0 (the 22 Dec control rules): X is the focused game's Options, Start the page's menu (Sort and filter; on
  // Featured it opens Deals with it), the other way round from 2.2.0.
  useMeanings("screen", {
    tabs: (side) => switchMode(side),
    options: () => (focusedGame ? openGameMenu(byId.get(focusedGame.id) ?? focusedGame) : "edge"),
    more: () => {
      if (mode.id === "featured") { toMode("deals"); setPanel(true); return; }
      if (mode.id === "categories" && !genre) return "edge";
      setPanel(true);
    },
    back: mode.id === "categories" && genre ? () => setGenre(null) : undefined,
  }, Layer.view, active && !panel);
  useInput((action) => {
    if (mode.id === "featured") {
      if (action === "a") {
        if (focusedGame) return open(focusedGame);
        if (shelf?.more) return toMode(shelf.more);
        return "edge";
      }
      // Left/Right on the deal of the day move between its five slides.
      const onDeal = hasDeal && r === 0;
      const step = (side: number) => { const next = stepSlide(slide, side, deals.length); return next == null ? "edge" as const : setSlide(next); };
      switch (action) {
        case "up": return r > 0 ? setRow(r - 1) : "edge";
        case "down": return r < rows - 1 ? setRow(r + 1) : "edge";
        case "left": return onDeal ? step(-1) : shelf && c > 0 ? setCols((s) => ({ ...s, [shelf.id]: c - 1 })) : "edge";
        case "right": return onDeal ? step(1) : shelf && c < tilesIn(shelf) - 1 ? setCols((s) => ({ ...s, [shelf.id]: c + 1 })) : "edge";
        default: return false;
      }
    }
    if (action === "a") {
      if (mode.id === "categories" && !genre) { const picked = genres[i]; return picked ? setGenre(picked) : "edge"; }
      return focusedGame ? open(focusedGame) : "edge";
    }
    if (!moves.has(action) || !count) return moves.has(action) ? "edge" : false;
    const perRow = mode.id === "categories" && !genre ? 4 : gridCols;
    switch (action) {
      case "left": return i % perRow === 0 ? "edge" : setI(i - 1);
      case "right": return i % perRow === perRow - 1 || i >= count - 1 ? "edge" : setI(i + 1);
      case "up": return i < perRow ? "edge" : setI(i - perRow);
      case "down": return Math.floor(i / perRow) >= Math.floor((count - 1) / perRow) ? "edge" : setI(Math.min(i + perRow, count - 1));
    }
    return false;
  }, Layer.view, active && !panel);

  const hints: Hint[] = [];
  if (focusedGame) hints.push(["a", "Details"]);
  else if (mode.id === "categories" && !genre && genres.length) hints.push(["a", "Open"]);
  else if (shelf?.more) hints.push(["a", "See all"]);
  if (focusedGame) hints.push(["x", "Game options"]);
  if (!(mode.id === "categories" && !genre)) hints.push(["menu", "Sort and filter"]);
  hints.push([["lt", "rt"], "Store"], [["lb", "rb"], "Sections"], ["y", "Search"]);
  if (mode.id === "categories" && genre) hints.push(["b", "Back"]);
  useHints(hints, Layer.view, active && !panel);

  const prices = useStorePrices((s) => s.prices);
  const steamOn = useStore((s) => s.settings?.sources.steam !== false);
  const slides: Slide[] = deals.map(({ game, source }) => {
    const best = game.steamAppId ? prices[game.steamAppId]?.stores[0] : undefined;
    const steamAmount = game.steamAppId ? prices[game.steamAppId]?.steam?.amount : null;
    return {
      id: game.id, art: heroArt(game), title: shownName(game.name),
      kicker: t(DEAL_SOURCE_LINES[source]), source,
      meta: [game.genres?.[0], ratingText(game), comingText(game)].filter(Boolean).join(" · ") || null,
      price: <DealPrice game={game} />,
      note: best && best.amount != null && (steamAmount == null || best.amount < steamAmount) ? t("Best price, {price} at {shop}", { price: best.price, shop: best.shop }) : null,
    };
  });
  // Core 3.2.0 (3.1.0 tour T2): a line when Featured draws with its deal, so the log shows how the page used the room.
  // 3.3.0 (3.2.0 tour T1): his log said "shelves fully shown 0" while the shelves were in the data, so the line now names
  // every shelf with its place, size, opacity and pictures loaded, the body's own height and scroll, and is written again
  // 4 s later (pictures and late shelves), so the next tour shows exactly what hides them (storeRules.shelfProbe).
  const featuredLogged = useRef("");
  useEffect(() => {
    if (!active || mode.id !== "featured" || !hasDeal || !shelves.length) return;
    const page = body.current;
    const key = shelves.map((entry) => `${entry.id}:${entry.games.length}`).join(",");
    if (!page || featuredLogged.current === key) return;
    featuredLogged.current = key;
    const write = (when: string) => {
      const deal = page.querySelector<HTMLElement>(".core-deal-stage");
      const tile = page.querySelector<HTMLElement>(".core-store-rail > .core-store-cap");
      const box = page.getBoundingClientRect();
      const drawn = [...page.querySelectorAll<HTMLElement>(".core-store-shelf")].map((shelf) => {
        const rect = shelf.getBoundingClientRect();
        const images = [...shelf.querySelectorAll("img")];
        return { id: shelf.dataset.shelf ?? "?", top: rect.top - box.top, height: rect.height, opacity: Number(getComputedStyle(shelf).opacity),
          images: images.length, loaded: images.filter((image) => image.complete && image.naturalWidth > 0).length };
      });
      api.log("info", `[core:store] featured (${when}): deal ${Math.round(deal?.offsetHeight ?? 0)}px, tiles ${tile ? Math.round(tile.offsetHeight) : 0}px, ${shelfProbe({
        bodyHeight: box.height, scrollTop: page.scrollTop, scrollHeight: page.scrollHeight, steamShelves: home?.shelves.map((entry) => `${entry.id} ${entry.games.length}`) ?? null, shelves: drawn })}`);
    };
    const frame = requestAnimationFrame(() => write("first draw"));
    const later = window.setTimeout(() => write("after 4 s"), 4000);
    return () => { cancelAnimationFrame(frame); window.clearTimeout(later); };
  }, [active, mode.id, hasDeal, shelves]); // eslint-disable-line react-hooks/exhaustive-deps
  // 3.3.0 (T1): the tiles are sized by the shelves really drawn under the deal (one or two whole ones), not a fixed count.
  const shownShelves = Math.max(1, Math.min(2, shelves.length));
  // 3.5.0 (tour note 15): the shelves are sized with their headings: what a shelf takes besides its tiles is measured once drawn.
  const [overhead, setOverhead] = useState<number | null>(null);
  useEffect(() => {
    const page = body.current;
    if (!active || mode.id !== "featured" || !hasDeal || !page) return;
    const frame = requestAnimationFrame(() => {
      const deal = page.querySelector<HTMLElement>(".core-deal-stage");
      const tile = page.querySelector<HTMLElement>(".core-store-rail > .core-store-cap");
      const drawn = [...page.querySelectorAll<HTMLElement>(".core-store-shelf")].slice(0, shownShelves);
      const last = drawn[drawn.length - 1];
      if (!deal || !tile || !last) return;
      const next = shelfOverhead({ dealTop: deal.getBoundingClientRect().top, dealHeight: deal.offsetHeight,
        lastBottom: last.getBoundingClientRect().bottom, tileHeight: tile.offsetHeight, shelves: drawn.length });
      if (next !== null) setOverhead((now) => (now !== null && Math.abs(now - next) < 2 ? now : next));
    });
    return () => cancelAnimationFrame(frame);
  }, [active, mode.id, hasDeal, shelves, shownShelves]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className={`core-store${panel ? " has-panel" : ""}${mode.id === "featured" ? " is-featured" : ""}`} aria-label={t("Steam Store")}
      style={{ "--core-store-shelves": String(shownShelves), ...(overhead !== null ? { "--core-store-shelf-extra": `${overhead}px` } : {}) } as CSSProperties}>
      <StorePills items={modes.map((entry) => ({ id: entry.id, label: entry.label }))} value={mode.id} onSelect={(id) => toMode(id as ModeId)} />
      <div className="core-store-body" ref={body}>
        {mode.id === "featured" && <>
          {!home && !hasDeal && <p className="core-store-calm" role="status">{steamOn ? t("Opening the store…") : t("Steam is off in Settings › Sources, so its store is quiet.")}</p>}
          {hasDeal && <DealCarousel slides={slides} at={slide} focused={r === 0} onPick={(n) => { setRow(0); setSlide(n); }}
            onOpen={() => (r === 0 && deal ? open(deal.game) : setRow(0))} />}
          {shelves.map((s, n) => {
            const rowIndex = hasDeal ? n + 1 : n;
            const here = rowIndex === r;
            const col = here ? c : -1;
            return <section key={s.id} className="core-store-shelf" data-shelf={s.id}>
              {/* 3.1.0 (T4): the focused tile's name and facts sit beside its own shelf's title, never under another row. */}
              <div className="core-store-shelf-head"><h2>{s.title}</h2>
                {here && col >= 0 && col < s.games.length ? <FocusCaption game={s.games[col]} owned={owned.has(s.games[col].id)} inline />
                  : s.note && <span className="core-store-quiet">{s.note}</span>}</div>
              <ShelfRail focusKey={`${here}:${col}`}>
                <div className="core-store-rail">
                  {s.games.map((g, k) => <Capsule key={g.id} game={g} focused={k === col} owned={owned.has(g.id)} dlc={g.steamAppId ? dlc[g.steamAppId] : undefined}
                    onClick={() => (k === col ? open(g) : (setRow(rowIndex), setCols((st) => ({ ...st, [s.id]: k }))))} />)}
                  {s.more && <div className={`core-store-more${col === shelfLength(s) ? " is-focused" : ""}`} data-ui-click="" role="link"
                    aria-label={t("See all: {name}", { name: s.title })} onClick={() => toMode(s.more!)}>
                    <span>{t("See all")}</span><span className="core-store-muted core-store-more-arrow">{ARROW}</span>
                    {col === shelfLength(s) && <FocusLine />}</div>}
                </div>
              </ShelfRail>
            </section>;
          })}
        </>}
        {mode.id === "categories" && !genre && (
          <div className="core-store-genres">
            {genres.map((g, n) => <div key={g.tag} className={`core-store-genre${n === i ? " is-focused" : ""}`} data-ui-click=""
              onClick={() => (n === i ? setGenre(g) : setI(n))}><span>{g.name}</span>{n === i && <FocusLine />}</div>)}
            {!genres.length && <p className="core-store-calm" role="status">{t("Opening the store…")}</p>}
          </div>
        )}
        {isGrid && <>
          {mode.id === "categories" && genre && <h2 className="core-store-grid-title">{genre.name}</h2>}
          {gridGames.length ? (
            <div className="core-store-grid" ref={gridEl}>
              {gridGames.map((g, n) => <Capsule key={g.id} game={g} focused={n === i} owned={owned.has(g.id)} dlc={g.steamAppId ? dlc[g.steamAppId] : undefined}
                onClick={() => (n === i ? open(g) : setI(n))} />)}
            </div>
          ) : (
            <p className="core-store-calm" role="status">
              {pager.busy && mode.id !== "wishlist" ? t("Reading the store…") : pager.failed ? t("Couldn't reach the store. Core will try again when you come back.")
                : Object.values(filters).some(Boolean) ? t("Nothing here fits those filters.") : t("Nothing here yet")}
            </p>
          )}
        </>}
      </div>
      {focusedGame && mode.id !== "featured" && <FocusCaption game={focusedGame} owned={owned.has(focusedGame.id)} />}
      {panel && <SortPanel active={active} sort={sort} filters={filters} sign={sign}
        onSort={(id) => setSortOf((s) => ({ ...s, [sortKey]: id }))}
        onFilters={setFilters}
        onReset={() => { setSortOf((s) => ({ ...s, [sortKey]: undefined })); setFilters(NO_FILTERS); }}
        onClose={() => setPanel(false)} />}
    </main>
  );
}

/** A deal slide's price: the cut, the price before it, and the sale price. */
function DealPrice({ game }: { game: Game }) {
  return <>
    {!!game.discount && <span className="core-store-off is-large">−{game.discount}%</span>}
    {wasOf(game) && <span className="core-store-was is-large">{wasOf(game)}</span>}
    {game.price && <span className="core-store-deal-now">{game.price === "Free" ? t("Free") : game.price}</span>}
  </>;
}

/** The focused game's name and facts; tiles show no was-price, so it's here. Core 3.1.0 (T4): on Featured it sits beside
 *  the focused shelf's title (`inline`), and only for a shelf tile (the deal card shows its own name and price); on a grid
 *  it stays at the foot. */
function FocusCaption({ game, owned, inline = false }: { game: Game; owned: boolean; inline?: boolean }) {
  const was = wasOf(game);
  const meta = [owned ? t("Owned") : null, game.genres?.[0], ratingText(game), deckOf(game) === 3 ? t("Steam Deck verified") : null, comingText(game),
    !owned && was ? t("was {price}", { price: was }) : null].filter(Boolean);
  return <div className={`core-store-focus${inline ? " is-inline" : ""}`} key={game.id}>
    <span className="core-store-focus-name">{shownName(game.name)}</span>
    {meta.length > 0 && <span className="core-store-muted">{meta.join(" · ")}</span>}
  </div>;
}

/** X: sort and filter (the signed-off Sort board). */
function SortPanel({ active, sort, filters, sign, onSort, onFilters, onReset, onClose }: {
  active: boolean; sort: SortId | null; filters: Filters; sign: string;
  onSort: (id: SortId) => void; onFilters: (filters: Filters) => void; onReset: () => void; onClose: () => void;
}) {
  const toggles: { id: keyof Filters; label: string }[] = [
    { id: "hideOwned", label: t("Hide games I own") },
    { id: "deck", label: t("Only Steam Deck verified") },
    { id: "under20", label: t("Under {sign}20", { sign }) },
  ];
  const [at, setAt] = useState(() => Math.max(0, SORTS.findIndex((entry) => entry.id === sort)));
  const total = SORTS.length + toggles.length;
  const pick = (n: number) => {
    if (n < SORTS.length) return onSort(SORTS[n].id);
    const toggle = toggles[n - SORTS.length];
    onFilters({ ...filters, [toggle.id]: !filters[toggle.id] });
  };
  useInput((action) => {
    switch (action) {
      case "b": return onClose();
      case "x": return onReset();
      case "a": return pick(at);
      case "up": return at > 0 ? setAt(at - 1) : "edge";
      case "down": return at < total - 1 ? setAt(at + 1) : "edge";
      case "left": case "right": return "edge";
      default: return false;
    }
  }, Layer.view + 1, active);
  useHints([["a", "Select"], ["x", "Reset"], ["b", "Close"]], Layer.view + 1, active);
  const row = (n: number, label: string, right: ReactNode) => <div key={label} className={`core-store-sr${n === at ? " is-focused" : ""}`} data-ui-click=""
    onClick={() => { setAt(n); pick(n); }}><span>{label}</span>{right}{n === at && <FocusLine />}</div>;
  return <aside className="core-store-panel" aria-label={t("Sort and filter")}>
    <h2>{t("Sort and filter")}</h2>
    <div className="core-store-sr-head">{t("Sort by")}</div>
    {SORTS.map((entry, n) => row(n, t(entry.label), entry.id === sort ? <span className="core-store-check">{CHECK}</span> : null))}
    <div className="core-store-sr-head is-gap">{t("Show")}</div>
    {toggles.map((toggle, n) => row(SORTS.length + n, toggle.label,
      <span className={`core-store-toggle${filters[toggle.id] ? " is-on" : ""}`} aria-hidden="true"><span /></span>))}
  </aside>;
}
