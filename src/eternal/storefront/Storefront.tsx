// Core's Steam store (Core 1.3.0, the signed-off store boards of 19 Dec 2026): a storefront in the Home's design
// language. Featured has the deal of the day and shelves of Steam capsules with their prices; Deals, New and
// trending, Top sellers, Wishlist and each category are grids that X sorts and filters (Steam sorts by price,
// reviews, release date and name itself; discount is sorted here). A opens the game's page (every price, Buy).
// Shown by views/Steam.tsx unless Aster mode is on, which keeps Aster's own store.
// Core 1.4.0 (T14Store): the deal of the day is one wide artwork fading into a dark scrim on the left (no second
// cover), titles without ™ or ®, ratings as "61% Positive", tiles with only the discount and the final price over a
// soft bottom shade (the was-price moves to the caption under the shelves), Featured as the smoked-glass pill, and
// each row ending in a "See all →" card. Steam's games keep Steam's white focus; the See all card takes Core's ring.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { SectionRibbon } from "../../components/SectionRibbon";
import { ShelfRail } from "../../components/ShelfRail";
import { useGridColumns, useScrollFocus } from "../../hooks";
import { t } from "../../i18n";
import { useMeanings } from "../controls/useMeanings";
import { Layer, useInput, type Action } from "../../input";
import { openGameDetails, openGameMenu, setFocus, setSelected, useStore } from "../../store";
import type { Game, StorePage } from "../../types";
import { comingText } from "../store";
import { useHltb } from "../hltb";
import { useWishlistMode } from "../wishlist";
import { core } from "../coreApi";
import {
  capsuleArt, currencySign, deckOf, filterGames, heroArt, loadDlc, loadPrices, ratingText, reviewsOf, shownName, sortedPage, sortGames, useStorePrices, wasOf,
  type DlcInfo, type Filters, type SortId,
} from "./data";
import { Exclusives, openExclusive, TileCard, useNotOnSteam, type ExclusiveTile } from "./Exclusives";
import "./storefront.css";

type ModeId = "featured" | "deals" | "new" | "top" | "wishlist" | "exclusives" | "categories";
const MODES: { id: ModeId; label: string; list?: string; sort?: SortId }[] = [
  { id: "featured", label: "Featured" },
  // Core 2.1.0 (T20Store): games Steam doesn't sell (Exclusives.tsx). Core 2.2.0 (the 2.1.0 tour): right after Featured.
  { id: "exclusives", label: "Exclusives" },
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
/** Marks the store's section tabs, so the active one draws as Core's smoked-glass pill (storefront.css). */
const storePill = () => ({ "data-core-pill": "" });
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

export function Storefront({ active }: { active: boolean }) {
  const library = useStore((s) => s.games);
  const home = useStore((s) => s.steamStore);
  const wishlistMode = useWishlistMode(active);
  const wishlist = useMemo(() => wishlistMode?.games ?? [], [wishlistMode]);
  const owned = useMemo(() => new Set(library.map((g) => g.id)), [library]);
  const byId = useMemo(() => new Map(library.map((g) => [g.id, g])), [library]);
  const dlc = useStorePrices((s) => s.dlc);

  const modes = MODES.filter((mode) => mode.id !== "wishlist" || wishlist.length);
  const [modeId, setModeId] = useState<ModeId>("featured");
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

  const isGrid = mode.id !== "featured" && mode.id !== "exclusives" && !(mode.id === "categories" && !genre);
  const gridGames = useMemo(() => {
    if (!isGrid) return [];
    const base = mode.id === "wishlist" ? wishlist : pager.games;
    const shown = filterGames(base, filters, owned);
    return sort && (sort === "discount" || mode.id === "wishlist") ? sortGames(shown, sort) : shown;
  }, [isGrid, mode.id, wishlist, pager.games, filters, owned, sort]);
  const sign = currencySign(gridGames.find((g) => g.price && g.price !== "Free")?.price ?? home?.shelves[0]?.games.find((g) => g.price)?.price);

  // ---- Featured: the deal of the day, then shelves.
  // Core 2.2.0: a "Not on Steam" shelf (games from the Exclusives tab) after the first shelf, so the tab is found.
  const notOnSteam = useNotOnSteam(active && modeId === "featured", 10);
  const shelves = useMemo(() => {
    const out: { id: string; title: string; note?: string; games: Game[]; more?: ModeId; tiles?: ExclusiveTile[] }[] = [];
    const wishDeals = wishlist.filter((g) => g.discount).sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0));
    if (wishDeals.length) out.push({ id: "wish-deals", title: t("Deals on your wishlist"), note: t("{n} on sale", { n: wishDeals.length }), games: wishDeals, more: "wishlist" });
    const shelf = (id: string) => home?.shelves.find((s) => s.id === id)?.games ?? [];
    const named: [string, string, ModeId | undefined][] = [["top", t("Top sellers"), "top"], ["new", t("New and trending"), "new"], ["deals", t("Deals"), "deals"], ["soon", t("Coming soon"), undefined]];
    for (const [id, title, more] of named) if (shelf(id).length) out.push({ id, title, games: shelf(id).slice(0, 12), more });
    if (notOnSteam.length) out.splice(Math.min(1, out.length), 0,
      { id: "not-on-steam", title: t("Not on Steam"), note: t("on their own stores"), games: [], tiles: notOnSteam, more: "exclusives" });
    return out;
  }, [home, wishlist, notOnSteam]);
  const deal = useMemo(() => {
    const wishDeal = wishlist.filter((g) => g.discount).sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0))[0];
    if (wishDeal) return { game: wishDeal, wish: true };
    const deals = home?.shelves.find((s) => s.id === "deals")?.games ?? [];
    const good = deals.filter((g) => (reviewsOf(g)?.score ?? 0) >= 7).sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0))[0];
    const game = good ?? deals[0];
    return game ? { game, wish: false } : null;
  }, [home, wishlist]);
  const rows = (deal ? 1 : 0) + shelves.length;
  const [row, setRow] = useState(0);
  const [cols, setCols] = useState<Record<string, number>>({});
  const r = Math.min(row, Math.max(0, rows - 1));
  const shelfAt = deal ? r - 1 : r;
  const shelf = shelfAt >= 0 ? shelves[shelfAt] : undefined;
  const shelfLength = (s: typeof shelves[number]) => s.tiles?.length ?? s.games.length;
  const tilesIn = (s: typeof shelves[number]) => shelfLength(s) + (s.more ? 1 : 0);
  const c = shelf ? Math.min(cols[shelf.id] ?? 0, tilesIn(shelf) - 1) : 0;
  const focusedTile = mode.id === "featured" && shelf?.tiles && c < shelf.tiles.length ? shelf.tiles[c] : undefined;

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
  // DLC for the focused game (its All DLC badge), after a moment on it.
  useEffect(() => {
    if (!active || !focusedGame?.steamAppId) return;
    const timer = window.setTimeout(() => void loadDlc(focusedGame), 700);
    return () => window.clearTimeout(timer);
  }, [active, focusedGame]);
  // What Core already knows about the shown games' DLC (from earlier visits this session).
  useEffect(() => {
    const ids = [...shelves.flatMap((s) => s.games), ...gridGames.slice(0, 200)].map((g) => g.steamAppId).filter((id): id is number => !!id && !(id in useStorePrices.getState().dlc));
    if (!ids.length) return;
    void core<Record<string, DlcInfo>>("store_dlc_known", { ids }).then((known) => {
      if (Object.keys(known).length) useStorePrices.setState((s) => ({ dlc: { ...s.dlc, ...Object.fromEntries(Object.entries(known).map(([id, info]) => [Number(id), info])) } }));
    }).catch(() => {});
  }, [shelves, gridGames]);
  useEffect(() => { if (active && deal) void loadPrices(deal.game); }, [active, deal]);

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
    options: mode.id === "exclusives" ? undefined : () => (focusedGame ? openGameMenu(byId.get(focusedGame.id) ?? focusedGame) : "edge"),
    more: mode.id === "exclusives" ? undefined : () => {
      if (mode.id === "featured") { toMode("deals"); setPanel(true); return; }
      if (mode.id === "categories" && !genre) return "edge";
      setPanel(true);
    },
    back: mode.id === "categories" && genre ? () => setGenre(null) : undefined,
  }, Layer.view, active && !panel);
  useInput((action) => {
    // The Exclusives tab moves and opens on its own (Exclusives.tsx).
    if (mode.id === "exclusives") return false;
    if (mode.id === "featured") {
      if (action === "a") {
        if (focusedTile) return openExclusive(focusedTile);
        if (focusedGame) return open(focusedGame);
        if (shelf?.more) return toMode(shelf.more);
        return "edge";
      }
      switch (action) {
        case "up": return r > 0 ? setRow(r - 1) : "edge";
        case "down": return r < rows - 1 ? setRow(r + 1) : "edge";
        case "left": return shelf && c > 0 ? setCols((s) => ({ ...s, [shelf.id]: c - 1 })) : "edge";
        case "right": return shelf && c < tilesIn(shelf) - 1 ? setCols((s) => ({ ...s, [shelf.id]: c + 1 })) : "edge";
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
  if (focusedTile) hints.push(["a", focusedTile.kind === "pass" ? "Details" : `Open on ${focusedTile.item.store}`]);
  else if (focusedGame) hints.push(["a", "Details"]);
  else if (mode.id === "categories" && !genre && genres.length) hints.push(["a", "Open"]);
  else if (shelf?.more) hints.push(["a", "See all"]);
  if (focusedGame) hints.push(["x", "Game options"]);
  if (!(mode.id === "categories" && !genre)) hints.push(["menu", "Sort and filter"]);
  hints.push(["y", "Search"], [["lb", "rb"], "Sections"]);
  if (mode.id === "categories" && genre) hints.push(["b", "Back"]);
  useHints(hints, Layer.view, active && !panel && mode.id !== "exclusives");

  const prices = useStorePrices((s) => (deal?.game.steamAppId ? s.prices[deal.game.steamAppId] : undefined));
  return (
    <main className={`core-store${panel ? " has-panel" : ""}`} aria-label={t("Steam Store")}>
      <SectionRibbon active={active} preserveSpace={false} showAll items={modes.map((entry) => ({ id: entry.id, label: t(entry.label) }))}
        value={mode.id} label={t("Store sections")} onSelect={(id) => toMode(id as ModeId)} tabData={storePill} />
      <div className="core-store-body" ref={body}>
        {mode.id === "featured" && <>
          {!home && !deal && <p className="core-store-calm" role="status">{t("Opening the store…")}</p>}
          {deal && <DealOfTheDay game={deal.game} wish={deal.wish} focused={r === 0} bestShop={prices?.stores[0] && prices.stores[0].amount != null && (prices.steam?.amount == null || prices.stores[0].amount < prices.steam.amount) ? prices.stores[0] : null}
            onClick={() => (r === 0 ? open(deal.game) : setRow(0))} />}
          {shelves.map((s, n) => {
            const rowIndex = deal ? n + 1 : n;
            const here = rowIndex === r;
            const col = here ? c : -1;
            return <section key={s.id} className="core-store-shelf">
              <div className="core-store-shelf-head"><h2>{s.title}</h2>{s.note && <span className="core-store-quiet">{s.note}</span>}</div>
              <ShelfRail focusKey={`${here}:${col}`}>
                <div className="core-store-rail">
                  {s.tiles?.map((tile, k) => <TileCard key={tile.kind === "item" ? tile.item.id : tile.game.id} tile={tile} focused={k === col}
                    onClick={() => (k === col ? openExclusive(tile) : (setRow(rowIndex), setCols((st) => ({ ...st, [s.id]: k }))))} />)}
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
        {mode.id === "exclusives" && <Exclusives active={active && !panel} scroller={body} />}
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
      {focusedGame && <FocusCaption game={focusedGame} owned={owned.has(focusedGame.id)} />}
      {panel && <SortPanel active={active} sort={sort} filters={filters} sign={sign}
        onSort={(id) => setSortOf((s) => ({ ...s, [sortKey]: id }))}
        onFilters={setFilters}
        onReset={() => { setSortOf((s) => ({ ...s, [sortKey]: undefined })); setFilters(NO_FILTERS); }}
        onClose={() => setPanel(false)} />}
    </main>
  );
}

/** The deal of the day: one wide artwork fading into a dark scrim on the left, the was-price kept beside the sale
 *  price, and the best price elsewhere under it. */
function DealOfTheDay({ game, wish, focused, bestShop, onClick }: { game: Game; wish: boolean; focused: boolean; bestShop: { shop: string; price: string } | null; onClick: () => void }) {
  const hltb = useHltb(game);
  const meta = [game.genres?.[0], ratingText(game), hltb?.main ? t("{n} hours to beat", { n: Math.round(hltb.main) }) : null, comingText(game)].filter(Boolean).join(" · ");
  const name = shownName(game.name);
  return <div className={`core-store-deal${focused ? " is-focused" : ""}`} data-ui-click="" onClick={onClick} aria-label={name}>
    <Img srcs={heroArt(game)} className="core-store-deal-bg" />
    <div className="core-store-deal-shade" aria-hidden="true" />
    <div className="core-store-deal-text">
      <div className="core-store-kicker">{wish ? t("Deal of the day · on your wishlist") : t("Deal of the day")}</div>
      <h1>{name}</h1>
      {meta && <div className="core-store-muted core-store-deal-meta">{meta}</div>}
      <div className="core-store-deal-price">
        {!!game.discount && <span className="core-store-off is-large">−{game.discount}%</span>}
        {wasOf(game) && <span className="core-store-was is-large">{wasOf(game)}</span>}
        {game.price && <span className="core-store-deal-now">{game.price === "Free" ? t("Free") : game.price}</span>}
      </div>
      {bestShop && <div className="core-store-muted core-store-deal-best">{t("Best price, {price} at {shop}", { price: bestShop.price, shop: bestShop.shop })}</div>}
    </div>
    {focused && <FocusLine />}
  </div>;
}

/** The focused game's name and facts under the shelves; tiles show no was-price, so it's here. */
function FocusCaption({ game, owned }: { game: Game; owned: boolean }) {
  const was = wasOf(game);
  const meta = [owned ? t("Owned") : null, game.genres?.[0], ratingText(game), deckOf(game) === 3 ? t("Steam Deck verified") : null, comingText(game),
    !owned && was ? t("was {price}", { price: was }) : null].filter(Boolean);
  return <div className="core-store-focus" key={game.id}>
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
