// Core 2.5.0 (the 2.4.0 tour, board T24Store): the one Store's Xbox, Epic and GOG pages (Steam's is Storefront.tsx).
// Every page has the same layout: Deal of the day as a carousel (where the store has one), then shelves, or a grid for a
// list. L1/R1 move between the store's sections (StoreTab.tsx turns stores on L2/R2).
// - Xbox: Featured (Aster's Microsoft Store lists; the carousel mixes Game Pass arrivals and deals), Game Pass (Recently
//   added, Leaving soon, Coming soon, Most popular), Deals. A opens the game's page here (Buy there goes to xbox.com in
//   Core's window). Owned only when the Store says bought or the library has it; history alone reads Played.
// - Epic: Free this week (the carousel is the free games with their dates; then Not on Steam), Not on Steam, Deals
//   (Core 3.1.0: CheapShark's Epic deals; New is gone, it needed Epic's store search, which refuses Core). GOG: Best sellers (GOG's deals in the carousel), Deals, Not on Steam. A opens the game on its own store
//   (Core's Edge window); a free game that isn't free yet sets a reminder.
// Each store keeps its last good list (store_lists.rs); a page that has nothing says so calmly, and from 3.1.0 a section
// whose lists came back empty leaves the pills (storeRules.ts `shownSections`).
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { ShelfRail } from "../../components/ShelfRail";
import { useGridColumns, useScrollFocus } from "../../hooks";
import { locale, t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { gamePassGames, openGameDetails, openGameMenu, ownCopy, setFocus, setSelected, toast, useStore, xboxPage } from "../../store";
import type { Game } from "../../types";
import { useMeanings } from "../controls/useMeanings";
import { core } from "../coreApi";
import { shownName, buyOnXbox } from "./data";
import { freeLine, hasReminder, isMystery, openItem, toggleFreeReminder, type Item } from "./Exclusives";
import { DealCarousel, StorePills, useDealTurn, type Slide } from "./StoreChrome";
import { SECTIONS, interleave, shownSections, showingLine, stepSlide, xboxMark, type SectionId, type StoreId } from "./storeRules";

type Tile = {
  id: string; title: string; art: string[]; price?: string | null; cut?: number; free?: boolean;
  mark?: string | null; sub?: string | null; open: () => void; game?: Game; hint: string;
};
type Row =
  | { id: string; kind: "deal"; tiles: Tile[]; slides: Slide[] }
  | { id: string; kind: "shelf"; title: string; note?: string; tiles: Tile[]; more?: SectionId }
  | { id: string; kind: "grid"; title?: string; tiles: Tile[] };

const moves = new Set<Action>(["up", "down", "left", "right"]);
const country = () => (locale().split("-")[1] ?? navigator.language.split("-")[1] ?? "US").toUpperCase();

/** Core 3.1.0 (A7): which lists each section shows, for hiding a section with nothing (Xbox's come from elsewhere). */
const SECTION_LISTS: Partial<Record<StoreId, Record<string, string[]>>> = {
  epic: { free: ["free", "notOnSteam", "deals"], notOnSteam: ["notOnSteam"], deals: ["deals"] },
  gog: { best: ["best", "deals"], deals: ["deals"], notOnSteam: ["notOnSteam"] },
};

// ---- Lists, read once each (Rust keeps them 6 hours and their last good copy) ---------------------------------------

type ListAnswer = { items: Item[]; failed: boolean; kept: boolean };
const lists = new Map<string, { at: number; ask: Promise<ListAnswer> }>();
/** 3.4.0 (code check N0538/N1419): a list is asked again after half an hour (Rust keeps its own copy, so it's cheap), and
 *  a failed, old (Rust's last good copy) or empty answer isn't kept at all. */
const LIST_AGE_MS = 30 * 60_000;

function readList(store: string, list: string): Promise<ListAnswer> {
  const key = `${store}:${list}`;
  const kept = lists.get(key);
  if (kept && Date.now() - kept.at < LIST_AGE_MS) return kept.ask;
  const ask = core<ListAnswer>("store_rotation_list", { store, list, country: country(), language: locale().toLowerCase() })
    .then((answer) => { if (answer.failed || answer.kept || !answer.items.length) lists.delete(key); return answer; })
    .catch(() => { lists.delete(key); return { items: [], failed: true, kept: false }; });
  lists.set(key, { at: Date.now(), ask });
  return ask;
}

function useList(store: string, list: string | null, active: boolean): ListAnswer | null {
  const [answer, setAnswer] = useState<ListAnswer | null>(null);
  useEffect(() => {
    if (!active || !list) return;
    let live = true;
    void readList(store, list).then((found) => { if (live) setAnswer(found); });
    return () => { live = false; };
  }, [store, list, active]);
  return list ? answer : null;
}

/** A Microsoft Store list (Aster's own reader), the first two pages. */
const xboxLists = new Map<string, Promise<Game[]>>();
const xboxListsAt = new Map<string, number>(); // N0538: read again after half an hour
function useXboxList(list: string | null, active: boolean): Game[] | null {
  const [games, setGames] = useState<Game[] | null>(null);
  useEffect(() => {
    if (!active || !list) return;
    let live = true;
    let found = Date.now() - (xboxListsAt.get(list) ?? 0) < LIST_AGE_MS ? xboxLists.get(list) : undefined;
    if (!found) {
      xboxListsAt.set(list, Date.now());
      found = Promise.all([xboxPage(list, null, 1), xboxPage(list, null, 2).catch(() => null)])
        .then(([first, second]) => [...first.games, ...(second?.games ?? [])])
        .catch(() => { xboxLists.delete(list); return [] as Game[]; });
      xboxLists.set(list, found);
    }
    void found.then((value) => { if (live) setGames(value); });
    return () => { live = false; };
  }, [list, active]);
  return games;
}

// ---- Tiles -------------------------------------------------------------------------------------------------------------

function itemTile(item: Item, redraw: () => void): Tile {
  // N1419: "next week's" free game counts as upcoming only until its start time; after that it can be claimed.
  const begun = !!item.starts && Number.isFinite(Date.parse(item.starts)) && Date.parse(item.starts) <= Date.now();
  const next = item.when === "next" && !begun;
  return {
    id: item.id, title: shownName(item.title), art: [item.wide, item.tall].filter((src): src is string => !!src),
    price: item.free ? (next ? null : t("Free")) : item.price ?? null, cut: item.cut, free: item.free,
    sub: item.starts || item.ends ? freeLine(item) : null,
    hint: next ? (hasReminder(item.id) ? "Reminder on" : "Remind me") : item.free && (item.when === "now" || begun) ? `Claim on ${item.store}` : `Open on ${item.store}`,
    open: () => {
      if (item.store === "Game Pass") {
        const product = item.id.split(":")[1];
        return void (product && buyOnXbox(product));
      }
      if (next) {
        const on = toggleFreeReminder(item);
        toast(on ? t("Core will say when {game} turns free.", { game: isMystery(item) ? t("the next mystery game") : shownName(item.title) }) : t("Reminder off."), "info");
        return redraw();
      }
      openItem(item);
    },
  };
}

function xboxTile(game: Game, library: Game[], owned: Record<string, string>, sub?: string | null): Tile {
  const own = ownCopy(game);
  const inLibrary = library.some((entry) => entry.id === own.id && entry.source === "xbox");
  const mark = xboxMark({ inLibrary, storeSays: owned[game.id] ?? owned[own.id] ?? null, played: (own.playtimeMinutes ?? 0) > 0 });
  const pass = game.id.startsWith("gamepass:");
  return {
    id: game.id, title: shownName(game.name), art: [...(game.art.hero ?? []), ...(game.art.icon ?? []), ...(game.art.cover ?? [])],
    price: mark ? null : pass ? t("Game Pass") : game.price ?? null, cut: game.discount ?? 0, mark: mark ? t(mark) : null, sub: sub ?? null,
    hint: "Details", game: own, open: () => openGameDetails(own),
  };
}

function TileView({ tile, focused, onClick }: { tile: Tile; focused: boolean; onClick: () => void }) {
  return <div className="core-shop-tile-wrap">
    <div className={`core-store-cap core-shop-tile${focused ? " is-focused" : ""}`} data-ui-click="" onClick={onClick} aria-label={tile.title}>
      <Img srcs={tile.art} className="core-store-cap-art" lazy fallback={<span className="core-store-cap-name">{tile.title}</span>} />
      {(tile.price || tile.mark) && <span className="core-store-cap-shade" aria-hidden="true" />}
      {tile.mark && <span className="core-store-own">{tile.mark}</span>}
      {tile.price && <span className="core-store-cap-price">{!!tile.cut && !tile.free && <span className="core-store-off">−{tile.cut}%</span>}<span>{tile.price}</span></span>}
      {focused && <span className="core-store-line" aria-hidden="true" />}
    </div>
    <div className="core-shop-tile-name">{tile.title}</div>
    {tile.sub && <div className="core-shop-tile-sub">{tile.sub}</div>}
  </div>;
}

function slideOf(tile: Tile, kicker: string, note?: string | null): Slide {
  return {
    id: tile.id, art: tile.art, title: tile.title, kicker, note: note ?? tile.sub ?? null,
    price: tile.price ? <>{!!tile.cut && !tile.free && <span className="core-store-off is-large">−{tile.cut}%</span>}<span className="core-store-deal-now">{tile.price}</span></> : null,
  };
}

// ---- The page ------------------------------------------------------------------------------------------------------------

export function OtherStore({ store, active, initialSection, onSection }: {
  store: Exclude<StoreId, "steam">; active: boolean; initialSection?: SectionId; onSection?: (id: SectionId) => void;
}) {
  const sections = SECTIONS[store];
  const [section, setSection] = useState<SectionId>(() => sections.find((entry) => entry.id === initialSection)?.id ?? sections[0].id);
  const [, setTurn] = useState(0);
  const redraw = () => setTurn((n) => n + 1);

  // What each section reads (only while it's shown).
  const library = useStore((s) => s.games);
  const catalog = useStore((s) => s.catalog);
  const xboxStore = useStore((s) => s.xboxStore);
  const xboxOwned = useStore((s) => s.xboxOwned) as Record<string, string>;
  const xboxOn = useStore((s) => s.settings?.sources.xbox !== false);
  const gamePass = useStore((s) => !!s.settings?.gamePass);
  const epicFree = useList("epic", store === "epic" && section === "free" ? "free" : null, active);
  const epicNot = useList("epic", store === "epic" && (section === "free" || section === "notOnSteam") ? "notOnSteam" : null, active);
  const epicDeals = useList("epic", store === "epic" && (section === "free" || section === "deals") ? "deals" : null, active);
  const gogBest = useList("gog", store === "gog" && section === "best" ? "best" : null, active);
  const gogDeals = useList("gog", store === "gog" && (section === "best" || section === "deals") ? "deals" : null, active);
  const gogNot = useList("gog", store === "gog" && section === "notOnSteam" ? "notOnSteam" : null, active);
  const passSoon = useList("xbox", store === "xbox" && section === "gamepass" ? "soon" : null, active);
  const xboxDeals = useXboxList(store === "xbox" && (section === "deals" || section === "featured") ? "deals" : null, active);

  const rows = useMemo<Row[]>(() => {
    const items = (answer: ListAnswer | null) => (answer?.items ?? []).map((item) => itemTile(item, redraw));
    const out: Row[] = [];
    if (store === "xbox") {
      const pass = gamePassGames(library, catalog);
      const tagged = (tag: string) => pass.filter((game) => game.tags?.includes(tag));
      const tile = (game: Game, sub?: string | null) => xboxTile(game, library, xboxOwned, sub);
      if (section === "featured") {
        const arrivals = tagged("new").slice(0, 8).map((game) => tile(game, t("New on Game Pass")));
        const deals = (xboxDeals ?? []).filter((game) => game.discount).map((game) => tile(game));
        const picks = interleave([arrivals, deals]);
        if (picks.length) out.push({ id: "deal", kind: "deal", tiles: picks, slides: picks.map((entry) => slideOf(entry, entry.sub ? t("New on Game Pass") : t("Deal of the day"))) });
        for (const shelf of xboxStore ?? []) {
          if (!shelf.games.length) continue;
          out.push({ id: `xbox-${shelf.id}`, kind: "shelf", title: t(shelf.title), tiles: shelf.games.slice(0, 14).map((game) => tile(game)), more: shelf.id === "deals" ? "deals" : undefined });
        }
      } else if (section === "gamepass") {
        const named: [string, string][] = [["new", "Recently added"], ["leaving", "Leaving soon"], ["popular", "Most popular"], ["eaplay", "EA Play"]];
        for (const [tag, title] of named) {
          const games = tagged(tag);
          if (games.length) out.push({ id: `pass-${tag}`, kind: "shelf", title: t(title), tiles: games.slice(0, 16).map((game) => tile(game, tag === "leaving" ? t("Leaving soon") : null)) });
          if (tag === "leaving" && passSoon?.items.length) out.push({ id: "pass-soon", kind: "shelf", title: t("Coming soon"), tiles: items(passSoon) });
        }
      } else if (section === "deals") {
        const games = (xboxDeals ?? []).filter((game) => game.discount);
        if (games.length) out.push({ id: "xbox-deals", kind: "grid", tiles: games.map((game) => tile(game)) });
      }
    } else if (store === "epic") {
      if (section === "free") {
        const free = items(epicFree);
        if (free.length) out.push({ id: "deal", kind: "deal", tiles: free, slides: free.map((entry) => slideOf(entry, t("Free this week"))) });
        const not = items(epicNot), deals = items(epicDeals);
        if (not.length) out.push({ id: "epic-not", kind: "shelf", title: t("Not on Steam"), tiles: not.slice(0, 12), more: "notOnSteam" });
        if (deals.length) out.push({ id: "epic-deals", kind: "shelf", title: t("Deals"), tiles: deals.slice(0, 12), more: "deals" });
      } else {
        const answer = section === "notOnSteam" ? epicNot : epicDeals;
        const tiles = items(answer);
        if (tiles.length) out.push({ id: `epic-${section}`, kind: "grid", tiles });
      }
    } else {
      if (section === "best") {
        const deals = items(gogDeals).slice(0, 5);
        if (deals.length) out.push({ id: "deal", kind: "deal", tiles: deals, slides: deals.map((entry) => slideOf(entry, t("Deal of the day"))) });
        const best = items(gogBest);
        if (best.length) out.push({ id: "gog-best", kind: "grid", title: t("Best sellers"), tiles: best });
      } else {
        const tiles = items(section === "deals" ? gogDeals : gogNot);
        if (tiles.length) out.push({ id: `gog-${section}`, kind: "grid", tiles });
      }
    }
    return out;
  }, [store, section, library, catalog, xboxStore, xboxOwned, xboxDeals, passSoon, epicFree, epicNot, epicDeals, gogBest, gogDeals, gogNot]); // eslint-disable-line react-hooks/exhaustive-deps

  const loading = useMemo(() => {
    if (store === "xbox") return section === "featured" ? !xboxStore && xboxOn : section === "deals" ? xboxDeals === null : false;
    if (store === "epic") return section === "free" ? !epicFree : section === "notOnSteam" ? !epicNot : !epicDeals;
    return section === "best" ? !gogBest : section === "deals" ? !gogDeals : !gogNot;
  }, [store, section, xboxStore, xboxOn, xboxDeals, epicFree, epicNot, epicDeals, gogBest, gogDeals, gogNot]);

  // Focus: a row, and a place in each row (kept per section, so coming back finds it).
  const [rowOf, setRowOf] = useState<Record<string, number>>({});
  const [cols, setCols] = useState<Record<string, number>>({});
  const r = Math.min(rowOf[section] ?? 0, Math.max(0, rows.length - 1));
  const row = rows[r];
  const length = (entry: Row | undefined) => entry ? entry.tiles.length + (entry.kind === "shelf" && entry.more ? 1 : 0) : 0;
  const c = row ? Math.min(cols[row.id] ?? 0, Math.max(0, length(row) - 1)) : 0;
  const grid = useRef<HTMLDivElement>(null);
  const gridRow = rows.find((entry) => entry.kind === "grid");
  const gridCols = useGridColumns(grid, `${store}:${section}:${gridRow?.tiles.length ? 1 : 0}`);
  const deal = rows.find((entry): entry is Extract<Row, { kind: "deal" }> => entry.kind === "deal");
  const [slide, setSlide] = useDealTurn(deal?.tiles.length ?? 0, !!deal && r > 0, active);
  const focused: Tile | undefined = row?.kind === "deal" ? row.tiles[slide] : row && c < row.tiles.length ? row.tiles[c] : undefined;
  const body = useRef<HTMLDivElement>(null);
  useScrollFocus(body, `${store}:${section}:${r}:${c}`);

  useEffect(() => {
    if (!active) return;
    setSelected(focused?.game?.id ?? null);
    if (focused?.game) setFocus(focused.game);
  }, [active, focused]);
  // "store: showing xbox/gamepass (n games)" once the section has what it shows.
  const count = rows.reduce((sum, entry) => sum + entry.tiles.length, 0);
  useEffect(() => {
    if (!active || loading) return;
    api.log("info", showingLine(store, section, count));
  }, [active, store, section, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Core 3.1.0 (A7): every list of the store is read once it's shown (Rust keeps each 6 hours), and a section whose
  // lists came back empty leaves the pills instead of being a tab with nothing behind it.
  const [empty, setEmpty] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const map = SECTION_LISTS[store];
    if (!active || !map) return;
    let live = true;
    const ids = [...new Set(Object.values(map).flat())];
    void Promise.all(ids.map((id) => readList(store, id).then((answer) => [id, answer.items.length === 0] as const))).then((found) => {
      if (!live) return;
      const none = new Set(found.filter(([, nothing]) => nothing).map(([id]) => id));
      const hidden = new Set(Object.entries(map).filter(([, lists]) => lists.every((id) => none.has(id))).map(([id]) => id));
      setEmpty(hidden);
      if (hidden.size) api.log("info", `[core] store: ${store} hides ${[...hidden].join(", ")} (nothing to show)`);
    });
    return () => { live = false; };
  }, [store, active]);
  const pills = shownSections(sections, empty, section);

  const toSection = (id: SectionId) => { setSection(id); onSection?.(id); };
  const turnSection = (side: number) => {
    const at = pills.findIndex((entry) => entry.id === section) + side;
    if (at < 0 || at >= pills.length) return "edge" as const;
    toSection(pills[at].id);
  };
  const setRow = (n: number) => setRowOf((s) => ({ ...s, [section]: n }));
  const setCol = (n: number) => row && setCols((s) => ({ ...s, [row.id]: n }));

  useMeanings("screen", {
    tabs: (side) => turnSection(side),
    options: () => (focused?.game ? openGameMenu(focused.game) : "edge"),
  }, Layer.view, active);
  useInput((action) => {
    if (action === "a") {
      if (!row) return "edge";
      if (focused) return focused.open();
      if (row.kind === "shelf" && row.more) return toSection(row.more);
      return "edge";
    }
    if (!moves.has(action) || !row) return moves.has(action) ? "edge" : false;
    if (row.kind === "grid") {
      const per = Math.max(1, gridCols);
      switch (action) {
        case "left": return c % per === 0 ? "edge" : setCol(c - 1);
        case "right": return c % per === per - 1 || c >= row.tiles.length - 1 ? "edge" : setCol(c + 1);
        case "up": return c < per ? (r > 0 ? setRow(r - 1) : "edge") : setCol(c - per);
        case "down": return Math.floor(c / per) >= Math.floor((row.tiles.length - 1) / per) ? (r < rows.length - 1 ? setRow(r + 1) : "edge") : setCol(Math.min(c + per, row.tiles.length - 1));
      }
    }
    switch (action) {
      case "up": return r > 0 ? setRow(r - 1) : "edge";
      case "down": return r < rows.length - 1 ? setRow(r + 1) : "edge";
      case "left": if (row.kind === "deal") { const n = stepSlide(slide, -1, row.tiles.length); return n == null ? "edge" : setSlide(n); }
        return c > 0 ? setCol(c - 1) : "edge";
      case "right": if (row.kind === "deal") { const n = stepSlide(slide, 1, row.tiles.length); return n == null ? "edge" : setSlide(n); }
        return c < length(row) - 1 ? setCol(c + 1) : "edge";
    }
    return false;
  }, Layer.view, active);

  const hints: Hint[] = [];
  if (focused) hints.push(["a", focused.hint]);
  else if (row?.kind === "shelf" && row.more) hints.push(["a", "See all"]);
  if (focused?.game) hints.push(["x", "Game options"]);
  hints.push([["lt", "rt"], "Store"], [["lb", "rb"], "Sections"], ["y", "Search"]);
  useHints(hints, Layer.view, active);

  const calm = store === "xbox" && !xboxOn ? t("Xbox is off in Settings › Sources, so its store is quiet.")
    : store === "xbox" && section === "gamepass" && !gamePass ? t("Game Pass is off in Settings. Turn it on if you have it, and its games show here.")
    : loading ? t("Reading the store…")
    : t("Nothing here right now. Core looks again next time.");
  const failedNote = [epicFree, epicNot, epicDeals, gogBest, gogDeals, gogNot].some((answer) => answer?.kept)
    ? t("Couldn't reach the store just now; this is the last list Core read.") : null;

  return <main className="core-store core-shop-other" aria-label={t("Store")}>
    <StorePills items={pills} value={section} onSelect={toSection} />
    <div className="core-store-body" ref={body}>
      {failedNote && <p className="core-store-calm core-shop-kept">{failedNote}</p>}
      {!rows.length && <p className="core-store-calm" role="status">{calm}</p>}
      {rows.map((entry, n) => {
        const on = n === r;
        if (entry.kind === "deal") {
          return <DealCarousel key={entry.id} slides={entry.slides} at={slide} focused={on} ring="store"
            onPick={(k) => { setRow(n); setSlide(k); }} onOpen={() => (on ? entry.tiles[slide]?.open() : setRow(n))} />;
        }
        if (entry.kind === "grid") {
          return <section key={entry.id} className="core-store-shelf">
            {entry.title && <div className="core-store-shelf-head"><h2>{entry.title}</h2></div>}
            <div className="core-store-grid core-shop-grid" ref={grid}>
              {entry.tiles.map((tile, k) => <TileView key={tile.id} tile={tile} focused={on && k === c}
                onClick={() => (on && k === c ? tile.open() : (setRow(n), setCols((s) => ({ ...s, [entry.id]: k }))))} />)}
            </div>
          </section>;
        }
        const col = on ? c : -1;
        return <section key={entry.id} className="core-store-shelf">
          <div className="core-store-shelf-head"><h2>{entry.title}</h2>{entry.note && <span className="core-store-quiet">{entry.note}</span>}</div>
          <ShelfRail focusKey={`${on}:${col}`}>
            <div className="core-store-rail">
              {entry.tiles.map((tile, k) => <TileView key={tile.id} tile={tile} focused={k === col}
                onClick={() => (k === col ? tile.open() : (setRow(n), setCols((s) => ({ ...s, [entry.id]: k }))))} />)}
              {entry.more && <div className={`core-store-more${col === entry.tiles.length ? " is-focused" : ""}`} data-ui-click="" role="link"
                aria-label={t("See all: {name}", { name: entry.title })} onClick={() => toSection(entry.more!)}>
                <span>{t("See all")}</span>{col === entry.tiles.length && <span className="core-store-line" aria-hidden="true" />}</div>}
            </div>
          </ShelfRail>
        </section>;
      })}
    </div>
  </main>;
}
