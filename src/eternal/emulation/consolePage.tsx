// Core 3.1.0 (board M31Console, signed off 23 Dec 2026, "a page for each console"): each console's tab in Emulation opens on
// its own page, in the tab it already has, so L1 and R1 still move between consoles:
// - its colour blooms behind its name, with how many games are on his RomM and on this PC, and "Ready to play" or the one
//   thing missing (readiness.rs);
// - Continue playing: where he last played each game (this TV, or the handheld when the last save came down from RomM) and
//   how long; A plays it;
// - From RomM: his own collections that hold this console's games (romm.rs `collections`, read only), as chips over the grid;
// - a console with nothing on this PC opens on a calm card ("Nothing on this PC yet") until he asks to see all of it;
// - X opens the console's own options: its emulator, picture, less delay, black frames, startup screens, system files, and
//   Move this tab.
// The top part sits inside the grid's own scroll (its height is the grid's top padding, which libraryRows.ts reads), so the
// games scroll up under it. Focus starts on Continue playing; Up from the grid's first row comes back to it.
// Motion (board M31Motion): a console opens with its colour blooming, its name sliding in and the cards landing one after
// another (0.6 s); R1 to the next console: the bar's pill glides (libraryBar.tsx), and the name and cards follow from that
// side (0.4 s). Reduce Motion: they fade. Aster mode: Aster's plain grid, none of this.
//
// Core 3.3.0 (his 3.2.0 tour E1, E2, E3; boards Tour32Tabs and Tour32Console, signed off 25 Dec):
// - Nothing is hidden: a console with nothing on this PC shows every game, with one note under the name; the games on this
//   PC come first in the grid, and an "On this PC" row of small cards sits under the name. X › Only on this PC (saved for
//   each console, off by default) narrows the grid to them.
// - Continue playing (one or two) sits beside the name, its title in full, so the games start higher.
// - All, Favorites and Installed get the same frame: the tab's name, the count line, Continue playing from any console
//   beside it and Core's bloom (`collection`); their rows keep every box one height (libraryRows.ts evenRows).
// - One owner for the scroll: while the head has the focus the grid doesn't scroll its first tile into view (Library passes
//   `follow`), the head pins the scroll at the top with Core's own glide (hooks.ts scrollGridTo), also after the head grows,
//   and Down hands the focus to the grid, whose own rule lands on its first row.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { useHints, type Hint } from "../../components/Hints";
import { emulationConsoleName } from "../../components/EmulationConsoleMark";
import { thumbSrc } from "../../artLoader";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { launchFromDetails, openGameDetails } from "../../store";
import type { Game } from "../../types";
import { core, rommSignedIn, useCoreSecrets } from "../coreApi";
import { useMeanings } from "../controls/useMeanings";
import { eternalSettings, useEternal } from "../settings";
import { coreMarksOn, useCoreMarks, useReducedMotionSetting } from "../shell/marks";
import { SORTS } from "../../components/LibraryViewPanel"; // 3.3.0: the sort's own name
import type { LibrarySort } from "../../views/libraryView";
import { isRommServerGame, useRommLibrary } from "../romm/rommLibrary";
import { quiet } from "../notices/problem";
import { coreLog } from "../downloads/log";
import { refreshSaves, useSaves } from "../saves/api";
import { staggerMs, tabDirection } from "../look/motion";
import { scrollGridTo } from "../../hooks";
import { navigationScrollBehavior } from "../../input";
import { consoleShortName, consoleTitle } from "./consoleShort";
import {
  BESIDE_NAME, collectionChips, consoleColors, continueGames, countLine, gridCaption, headRows, hereFirst, hereRoom, hoursWords, nothingHere, onThisPc,
  pickGames, systemKind, whenWords,
  type HeadRow, type PageGame, type RommCollection, type ServerRom,
} from "./consoleModel";
import { fixConsole, refreshReadiness, useReadiness } from "./readiness";
import { coreTargetFor, setupLine } from "./coreSetupRules"; // Core 3.2.0 (tour E3)
import { ConsoleOptions } from "./consoleOptions";
import { hasSystemMark, SystemBanner } from "./systemMarks"; // Core 3.3.0
import "./console-page.css";

type PageState = {
  /** The chosen From RomM chip per console (null: All). */
  pick: Record<string, number | null>;
  /** Where focus is in the top part (null: in the grid). */
  head: { row: HeadRow; col: number } | null;
  collections: RommCollection[] | null;
  collectionsAt: number;
  /** The console page on screen and its rows, for Library's Up. */
  shown: { console: string; rows: HeadRow[] } | null;
  options: string | null;
};
export const useConsolePage = create<PageState>(() => ({ pick: {}, head: null, collections: null, collectionsAt: 0, shown: null, options: null }));

const log = (line: string) => quiet("emulation", line);

/** Core 3.2.0 (tour E1): the grid's scroll element, one for the page and its bloom. Library hands each layout its own ref
 *  object (Library.tsx: justified rows or columns) and swaps them between consoles; a child's layout effect runs before the
 *  parent's new ref is attached, so the page lost its padding on GameCube and Wii. The page finds its scroll as its own
 *  parent instead (it is always `.grid-scroll`'s first child) and shares that one element here. */
export const useConsoleScroll = create<{ el: HTMLElement | null }>(() => ({ el: null }));
/** Each console's head logged once per run, so the next tour proves the padding was set. */
const headLogged = new Set<string>();
/** Core 3.3.0 (E3): each page's "scroll kept at the top" logged once per run. */
const pinLogged = new Set<string>();

/** The console's server games (one per RomM file), for matching games and collections. */
function serverRoms(console: string): ServerRom[] {
  return useRommLibrary.getState().games.filter((game) => game.console === console).map((game) => ({ id: game.id, console, name: game.name }));
}

const pageGame = (game: Game): PageGame => ({ id: game.id, name: game.name, installed: game.installed, lastPlayed: game.lastPlayed,
  playtimeMinutes: game.playtimeMinutes, server: isRommServerGame(game) });

/** Each console's whole tab before its chip, for its page (set while Library works out its tabs, read as it draws). */
const whole = new Map<string, Game[]>();
const NONE: Game[] = [];
export const consoleGames = (console: string | undefined): Game[] => console ? whole.get(console) ?? NONE : NONE;

/** Core 3.3.0 (E2): "Only on this PC" for a console, from its X options (saved for each console; off shows every game). */
export const onlyHereFor = (console: string): boolean => eternalSettings().consoleOnlyHere.includes(console);

/** tabs.tsx: what a console's tab shows after its chip (Library's grid reads it). Core 3.3.0 (E2): every game, the ones on
 *  this PC first; only those with Only on this PC. */
export function consolePick<T extends Game>(console: string, games: T[]): T[] {
  whole.set(console, games);
  const { pick, collections } = useConsolePage.getState();
  const chosen = pick[console];
  const collection = chosen == null ? null : collections?.find((entry) => entry.id === chosen) ?? null;
  const picked = collection ? pickGames(games.map((game) => ({ ...pageGame(game), game })), serverRoms(console), collection).map((entry) => entry.game) : games;
  return hereFirst(picked.map((game) => ({ ...pageGame(game), game })), onlyHereFor(console)).map((entry) => entry.game);
}

/** Library's memo key for the picks (a chip pressed, or Only on this PC, redraws the tab's games). */
export function useConsolePickKey(): string {
  const pick = useConsolePage((state) => state.pick);
  const collections = useConsolePage((state) => state.collections);
  const tiles = useRommLibrary((state) => state.games.length);
  const arcade = useEternal("arcadeWith"); // Core 3.3.0: MAME or FinalBurn Neo, for a game both have
  const onlyHere = useEternal("consoleOnlyHere");
  return JSON.stringify([pick, collections?.length ?? 0, tiles, arcade, onlyHere]);
}

/** Core 3.3.0 (review): the games on this PC first, after Library's own sort (which put every console back in plain A to Z);
 *  each group keeps that sort. Aster mode and the mixed tabs: as Library sorted them. */
export function consoleOrder(console: string | undefined, games: Game[]): Game[] {
  return console && coreMarksOn() ? hereFirst(games.map((game) => ({ ...pageGame(game), game }))).map((entry) => entry.game) : games;
}

/** Core 3.3.0 (E3): Library asks whether the head has the focus, so the grid leaves the scroll to it meanwhile. A page whose
 *  top part has nothing to focus (a ready console, all its games on RomM, no collections) leaves both to the grid. */
export function useConsoleHeadFocused(): boolean {
  return useConsolePage((state) => !!state.head && !!state.shown?.rows.length);
}

/** Library: he moved in the grid, so a row that turns up in the top part later (RomM's chips) doesn't take the focus back. */
export function coreGridMoved() {
  if (useConsolePage.getState().head) useConsolePage.setState({ head: null });
}

/** Core 3.3.0 (E1, board Tour32Tabs): the mixed tabs that get the console page's frame. */
export const FRAMED_TABS: Record<string, string> = { "emulation:all": "All games", "emulation:fav": "Favorites", "emulation:installed": "Installed" };

/** Library: Up at the grid's first row. Focus goes back to the page's top part when it has somewhere to go. */
export function coreConsoleUp(): boolean {
  const { shown } = useConsolePage.getState();
  const row = shown?.rows[shown.rows.length - 1];
  if (!row) return false;
  useConsolePage.setState({ head: { row, col: 0 } });
  return true;
}

async function loadCollections() {
  const { collectionsAt } = useConsolePage.getState();
  if (!isTauri || Date.now() - collectionsAt < 10 * 60_000) return;
  const address = eternalSettings().rommUrl;
  if (!address || !rommSignedIn(useCoreSecrets.getState().set)) return;
  useConsolePage.setState({ collectionsAt: Date.now() });
  try { useConsolePage.setState({ collections: await core<RommCollection[]>("romm_collections", { address }) }); }
  catch (error) { log("his RomM collections weren't read")(error); }
}

let readAt = 0;
/** Readiness and saves, read when a console's page shows (at most once a minute). */
function refreshPage() {
  if (Date.now() - readAt < 60_000) return;
  readAt = Date.now();
  void refreshReadiness();
  if (eternalSettings().saveSync) void refreshSaves();
  void loadCollections();
}

const TV = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <rect x="3" y="5" width="18" height="12" rx="2" /><path d="M9 20h6M12 17v3" /></svg>;
/** His handheld, the signed-off small drawing (controller-icons/thor.svg). */
const HANDHELD = <svg viewBox="0 0 44 34" fill="none" aria-hidden="true">
  <path d="M10 3.8C10 2.19 10.99 1.2 12.6 1.2h18.8c1.61 0 2.6.99 2.6 2.6v8.8c0 1.24-.76 2-2 2H12c-1.24 0-2-.76-2-2ZM7.6 19.4c0-1.49.91-2.4 2.4-2.4h24c1.49 0 2.4.91 2.4 2.4v8.2c0 2.73-1.67 4.4-4.4 4.4H12c-2.73 0-4.4-1.67-4.4-4.4Z"
    fill="currentColor" fillOpacity=".14" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
  <path d="M13.4 5.4c0-.5.3-.8.8-.8h15.6c.5 0 .8.3.8.8v5c0 .5-.3.8-.8.8H14.2c-.5 0-.8-.3-.8-.8Zm3.2 15.8c0-.5.3-.8.8-.8h9.2c.5 0 .8.3.8.8v6.6c0 .5-.3.8-.8.8h-9.2c-.5 0-.8-.3-.8-.8ZM10.6 21.9a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0Zm19.8 5.2a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0Z" fill="currentColor" />
</svg>;
const CHECK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></svg>;
const ALERT = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>;
const CLOUD = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18Z" /></svg>;

/** Where he last played: the handheld when the last thing that happened to this game's save was bringing RomM's down. */
function playedOn(game: Game): "handheld" | "tv" {
  const entry = useSaves.getState().status?.games.find((item) => item.id === game.id || item.title === game.name);
  return entry && /^brought RomM's save down/i.test(entry.last) && entry.lastAt >= (game.lastPlayed ?? 0) ? "handheld" : "tv";
}

/** The game's wide picture, never cut to a sliver: the background art, or its cover beside its own blurred self. */
function CardArt({ game }: { game: Game }) {
  const hero = game.art.hero?.[0];
  const cover = game.art.cover?.[0];
  if (hero) return <img className="core-console-card-art" src={thumbSrc(hero, 1024)} alt="" draggable={false} />;
  if (!cover) return null;
  const src = thumbSrc(cover, 512);
  return <>
    <img className="core-console-card-art is-soft" src={src} alt="" draggable={false} />
    <img className="core-console-card-cover" src={src} alt="" draggable={false} />
  </>;
}

/** The colour behind the console's name, drawn under the tab bar. Fades as the games scroll up. */
export function CoreConsoleBloom({ console, scroller }: { console: string | undefined; scroller: RefObject<HTMLElement | null> }) {
  const on = useCoreMarks();
  const layer = useRef<HTMLDivElement>(null);
  const shared = useConsoleScroll((state) => state.el); // Core 3.2.0 (tour E1): the same element the page pads
  useEffect(() => {
    const box = shared ?? scroller.current;
    const bloom = layer.current;
    if (!box || !bloom) return;
    let frame = 0;
    const paint = () => { frame = 0; bloom.style.opacity = String(Math.max(0, 1 - box.scrollTop / Math.max(1, box.clientHeight * .55))); };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(paint); };
    paint();
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => { box.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, [shared, scroller, console]);
  if (!on || !console) return null;
  const [light, deep] = consoleColors(console);
  return <div ref={layer} className="core-console-bloom" aria-hidden="true">
    <div key={console} className="core-console-bloom-colour" style={{ "--bloom-light": light, "--bloom-deep": deep } as CSSProperties} />
  </div>;
}

/**
 * The page's top part, drawn inside the grid's scroll. `index`: the tab's place on the bar (which side R1 came from),
 * `active`: the tab is on screen and nothing is over it. Its games are the tab's before its chip (consoleGames).
 */
export function CoreConsolePage({ console, index, active, collection, count, sort = "az" }: {
  /** `scroller`: Library's ref, kept for its call; the page reads its own parent (tour E1). */
  console: string | undefined; index: number; active: boolean; scroller?: RefObject<HTMLDivElement | null>;
  /** Core 3.3.0 (E1): All, Favorites or Installed, drawn in the same frame (no console: no readiness, chips or On this PC). */
  collection?: { id: string; label: string; games: Game[] };
  /** 3.3.0 (review): what Library's grid holds after its sort and filter, and that sort, for the line over the grid. */
  count?: number; sort?: LibrarySort;
}) {
  const framed = !console && !!collection && collection.id in FRAMED_TABS;
  const key = console ?? (framed ? collection!.id : undefined);
  const on = useCoreMarks() && !!key;
  const games = console ? consoleGames(console) : framed ? collection!.games : NONE;
  const reduced = useReducedMotionSetting();
  const box = useRef<HTMLDivElement>(null);
  /** Core 3.2.0 (tour E1): the grid's scroll, found as the page's own parent. */
  const scrollOf = () => box.current?.parentElement ?? null;
  const { pick, head, collections, options } = useConsolePage();
  const onlyHere = useEternal("consoleOnlyHere").includes(console ?? "");
  const readiness = useReadiness((state) => state.list?.find((entry) => entry.console === console));
  useRommLibrary((state) => state.games.length);
  useSaves((state) => state.status);
  useEternal("rommUrl");

  // Which way the bar moved, for the name's slide (board M31Motion): from the right after R1, the left after L1.
  const previous = useRef<{ index: number; console?: string }>({ index, console: key });
  const [entry, setEntry] = useState<{ kind: "open" | "next" | "prev"; key: number }>({ kind: "open", key: 0 });
  useLayoutEffect(() => {
    const was = previous.current;
    previous.current = { index, console: key };
    if (was.console === key) return;
    const fromConsole = !!was.console;
    setEntry((current) => ({ kind: fromConsole ? tabDirection(was.index, index) : "open", key: current.key + 1 }));
  }, [key, index]);

  const all = useMemo(() => games.map(pageGame), [games]);
  const server = useMemo(() => console ? serverRoms(console) : [], [console, games]); // eslint-disable-line react-hooks/exhaustive-deps
  const here = all.filter((game) => !game.server).length;
  const serverCount = all.filter((game) => game.server).length + all.filter((game) => !game.server && server.some((rom) => rom.name === game.name)).length;
  // Core 3.3.0 (E3): Continue playing beside the name holds two; (E2) the On this PC row under it.
  const recent = useMemo(() => continueGames(games.map((game) => ({ ...pageGame(game), game })), BESIDE_NAME).map((entry) => entry.game), [games]);
  const hereRow = useMemo(() => console ? onThisPc(games.map((game) => ({ ...pageGame(game), game })), hereRoom(recent.length)).map((entry) => entry.game) : [], [console, games, recent.length]);
  const chips = useMemo(() => console ? collectionChips(all, server, collections ?? []) : [], [console, all, server, collections]);
  const noGames = !!console && all.length === 0;
  // 3.3.0 (review): Only on this PC with nothing on this PC leaves an empty grid; the card says so and opens the console's
  // options, where the switch is (no tile and no row had the focus, so X did nothing there).
  const onlyEmpty = !!console && !noGames && onlyHere && here === 0;
  const nothingOnPc = !!console && !onlyEmpty && nothingHere(all);
  const blank = noGames || onlyEmpty;
  // Core 3.2.0 (tour E3): a console that isn't ready has one button, "Set up <console>", first and focused first.
  const fixable = !!console && !!readiness && readiness.state !== "ready";
  const busy = useReadiness((state) => !!state.busy && (state.busy === console || state.busy === readiness?.emulator));
  const rows = useMemo(() => headRows(recent.length, chips.length, blank, fixable, hereRow.length),
    [recent.length, chips.length, blank, fixable, hereRow.length]);
  const chosenChip = Math.max(0, chips.findIndex((chip) => chip.id === (console ? pick[console] ?? null : null)));

  // The page on screen, for Library's Up; a new console opens on Continue playing (or its first row).
  useEffect(() => {
    if (!on || !key) { useConsolePage.setState({ shown: null, head: null }); return; }
    useConsolePage.setState({ shown: { console: key, rows } });
  }, [on, key, rows]);
  useEffect(() => {
    if (!on || !key) return;
    if (console) refreshPage();
    // Opens on its set-up button when it isn't ready (3.2.0), else on what he was playing; with nothing to continue, the
    // first row there is (or the grid, when there's none). A mixed tab opens on its grid (3.3.0).
    useConsolePage.setState({ head: console ? { row: "setup", col: 0 } : null });
  }, [on, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => useConsolePage.setState({ shown: null, head: null }), []);

  // The top part's height is the grid's top padding (libraryRows.ts reads it), so the games start under it.
  // Core 3.2.0 (tour E1): keyed on the console, not on Library's ref object, and measured on the element the page sits in.
  useLayoutEffect(() => {
    const part = box.current;
    const scroll = part?.parentElement ?? null;
    if (!on || !part || !scroll || !key) return;
    scroll.setAttribute("data-core-console", "");
    useConsoleScroll.setState({ el: scroll });
    const size = () => {
      scroll.style.setProperty("--core-console-head", `${part.offsetHeight}px`);
      // Core 3.3.0 (E3): the head grew or shrank while it has the focus (readiness answered, RomM's chips came): the name
      // stays put, the scroll stays at the top.
      if (useConsolePage.getState().head && scroll.scrollTop > 0) {
        scrollGridTo(scroll, 0, "instant");
        if (!pinLogged.has(key)) { pinLogged.add(key); coreLog("info", `[core:console] ${key}: scroll kept at the top as the head became ${part.offsetHeight}px`); }
      }
    };
    size();
    if (!headLogged.has(key)) {
      headLogged.add(key);
      coreLog("info", `[core:console] ${key}: head ${part.offsetHeight}px, grid padding set`);
    }
    const observer = new ResizeObserver(size);
    observer.observe(part);
    return () => {
      observer.disconnect();
      scroll.removeAttribute("data-core-console");
      scroll.style.removeProperty("--core-console-head");
      if (useConsoleScroll.getState().el === scroll) useConsoleScroll.setState({ el: null });
    };
  }, [on, key]);

  const focus = active && on && !options ? head : null;
  const row = focus && rows.length ? (rows.includes(focus.row) ? focus.row : rows[0]) : undefined;
  const col = row && focus ? (focus.row === row ? focus.col : row === "chips" ? chosenChip : 0) : 0;
  // Back at the top when the top part takes the focus. Core 3.3.0 (E3): with Core's own glide, the one the grid uses, so
  // the two never fight (a browser smooth scroll read as "someone else moved it" and dropped the grid's target).
  useEffect(() => {
    const scroll = scrollOf();
    if (!row || !scroll) return;
    scrollGridTo(scroll, 0, navigationScrollBehavior(reduced));
  }, [!!row]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const root = scrollOf()?.closest(".library");
    root?.toggleAttribute("data-core-head", !!row);
    root?.toggleAttribute("data-core-console-empty", on && blank);
    return () => { root?.removeAttribute("data-core-head"); root?.removeAttribute("data-core-console-empty"); };
  }, [!!row, on, blank]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Down out of the top part. Core 3.3.0 (E3): the focus goes to the grid, and the grid's own rule brings its first row
   *  into view from its real top (Library turns its follow back on); nothing here scrolls. */
  const toGrid = () => { useConsolePage.setState({ head: null }); };

  const lengthOf = (which: HeadRow) => which === "continue" ? recent.length : which === "here" ? hereRow.length : which === "chips" ? chips.length : 1;
  const move = (by: number) => {
    if (!row) return "edge" as const;
    const at = rows.indexOf(row) + by;
    if (at < 0) return "edge" as const;
    if (at >= rows.length) { toGrid(); return; }
    useConsolePage.setState({ head: { row: rows[at], col: rows[at] === "chips" ? chosenChip : 0 } });
  };
  const side = (by: number) => {
    if (!row) return "edge" as const;
    const next = col + by;
    if (next < 0 || next >= lengthOf(row)) return "edge" as const;
    useConsolePage.setState({ head: { row, col: next } });
  };
  const select = () => {
    if (!row) return;
    if (!console) {
      const game = row === "continue" ? recent[col] : undefined;
      if (game) { openGameDetails(game); queueMicrotask(() => void launchFromDetails(game)); }
      return;
    }
    if (row === "setup") {
      if (readiness && !busy) fixConsole(readiness);
      return;
    }
    if (row === "continue" || row === "here") {
      const game = (row === "continue" ? recent : hereRow)[col];
      if (!game) return;
      openGameDetails(game);
      queueMicrotask(() => void launchFromDetails(game));
    } else if (row === "chips") {
      const chip = chips[col];
      useConsolePage.setState((state) => ({ pick: { ...state.pick, [console]: chip?.id ?? null } }));
    } else if (blank) {
      useConsolePage.setState({ options: console });
    }
  };
  useInput((action) => {
    if (action === "up") return move(-1);
    if (action === "down") return move(1);
    if (action === "left") return side(-1);
    if (action === "right") return side(1);
    return false;
  }, Layer.view + 1, !!row);
  useMeanings("screen", { select: () => { select(); return "silent"; }, options: () => { if (console) useConsolePage.setState({ options: console }); return "silent"; } },
    Layer.view + 1, !!row);
  const hints: Hint[] = [["a", row === "setup" ? "Set up" : row === "continue" || row === "here" ? "Play" : row === "empty" ? "Console options" : "Select"],
    ...(console ? [["x", "Console options"] as Hint] : []), [["lb", "rb"], console ? "Consoles" : "Tabs"]];
  useHints(hints, Layer.view + 1, !!row);

  if (!on || !key) return null;
  const name = console ? consoleTitle(console, readiness?.name, emulationConsoleName(console)) : FRAMED_TABS[collection!.id]; // Core 3.2.0 (tour E2): the catalog's name
  const ready = readiness?.state === "ready";
  const focused = (which: HeadRow, n: number) => row === which && col === n;
  const motion = reduced ? "fade" : entry.kind;
  const at = (n: number) => ({ "--core-land": `${staggerMs(n)}ms` }) as CSSProperties;
  const where = (game: Game) => {
    const handheld = playedOn(game) === "handheld";
    return <span className="core-console-card-where">{handheld ? HANDHELD : TV}{`${t(handheld ? "Handheld" : "This TV")} · ${t(whenWords(game.lastPlayed ?? 0))}`}</span>;
  };
  const caption = gridCaption(all.length, here, onlyHere, !console, console ? count : undefined);

  return <div ref={box} className={`core-console-head${console ? "" : " is-collection"}`}>{console && hasSystemMark(console) && <SystemBanner key={console} console={console} fade={motion === "fade"} />}<div className="core-console-inner" data-motion={motion} key={`${key}:${entry.key}`}>
    <div className="core-console-top">
      <div className="core-console-titles">
        <h2 className="core-console-name" title={console ? t(emulationConsoleName(console)) : undefined}>{console ? t(name === console ? consoleShortName(console, name) : name) : t(name)}</h2>
        <div className="core-console-sub">
          <span>{console && systemKind(console) ? `${t(systemKind(console)!)} · ` : ""}{t(countLine(serverCount, here))}</span>
          {readiness && ready && <span className="core-console-ready">{CHECK}{t("Ready to play")}</span>}
        </div>
        {console && readiness && !ready && <div className="core-console-setup-row" style={at(0)}>
          <button type="button" className={`core-console-setup${focused("setup", 0) ? " is-focused" : ""}${busy ? " is-busy" : ""}`}
            onClick={() => { useConsolePage.setState({ head: { row: "setup", col: 0 } }); if (!busy) fixConsole(readiness); }}>
            {ALERT}<span>{t(busy ? "Setting up {console}…" : readiness.state === "bios" ? "Get {console}'s system files" : "Set up {console}", { console: t(name) })}</span>
          </button>
          <span className="core-console-setup-line">{t(setupLine(readiness.state, readiness.emulator, !!coreTargetFor(console, readiness.emulator)) || readiness.line)}</span>
        </div>}
        {nothingOnPc && <p className="core-console-note">{CLOUD}<span>{t("Nothing on this PC yet. Pick a game and Core downloads it with everything it needs.")}</span></p>}
        {hereRow.length > 0 && <section className="core-console-here">
          <h3>{t("On this PC · {n}", { n: here })}<small>{t("installed and ready")}</small></h3>
          <div className="core-console-here-cards">
            {hereRow.map((game, n) => <button type="button" key={game.id} style={at(n + 1)} className={`core-console-mini${focused("here", n) ? " is-focused" : ""}`}
              onClick={() => useConsolePage.setState({ head: { row: "here", col: n } })}>
              <CardArt game={game} />
              <span className="core-console-card-shade" />
              <span className="core-console-mini-title">{game.name}</span>
            </button>)}
          </div>
        </section>}
      </div>
      {recent.length > 0 && <section className="core-console-beside">
        <h3>{t("Continue playing")}</h3>
        <div className="core-console-cards">
          {recent.map((game, n) => <button type="button" key={game.id} style={at(n)} className={`core-console-card${focused("continue", n) ? " is-focused" : ""}`}
            onClick={() => { useConsolePage.setState({ head: { row: "continue", col: n } }); }}>
            <CardArt game={game} />
            <span className="core-console-card-shade" />
            {!console && game.emulationPlatform && <span className="core-console-card-badge">{t(consoleShortName(game.emulationPlatform, emulationConsoleName(game.emulationPlatform)))}</span>}
            <span className="core-console-card-title">{game.name}</span>
            <span className="core-console-card-meta">{where(game)}<span>{hoursWords(game.playtimeMinutes)}</span></span>
          </button>)}
        </div>
      </section>}
    </div>
    {blank ? <div className={`core-console-empty${focused("empty", 0) ? " is-focused" : ""}`} style={at(1)}>
      <span className="core-console-empty-icon">{CLOUD}</span>
      <strong>{t(onlyEmpty ? "None of its games are on this PC" : console === "ps4" ? "No PS4 games here yet" : "No games for it yet")}</strong>
      <span>{t(onlyEmpty ? "Only on this PC is on for this console. Turn it off in Console options to see them all." : console === "ps4" ? "Put each game's folder (CUSA and its number) in shadPS4's game folder. Core finds them by itself." : "Its games show here once they're on this PC or your RomM.")}</span>
    </div> : chips.length > 1 && console ? <section className="core-console-section">
      <h3>{t("From RomM")}</h3>
      <div className="core-console-chips" role="tablist">
        {chips.map((chip, n) => <button type="button" role="tab" aria-selected={n === chosenChip} key={chip.id ?? "all"} style={at(n + recent.length)}
          className={`core-console-chip${n === chosenChip ? " is-chosen" : ""}${focused("chips", n) ? " is-focused" : ""}`}
          onClick={() => useConsolePage.setState((state) => ({ pick: { ...state.pick, [console]: chip.id }, head: { row: "chips", col: n } }))}>
          {`${t(chip.name)} ${chip.count}`}
        </button>)}
      </div>
    </section> : null}
    {!blank && all.length > 0 && <div className="core-console-caption"><span>{t(caption)}</span><span>{t(sort === "az" ? "A to Z" : SORTS[sort])}</span></div>}
    </div>
    {console && options === console && <ConsoleOptions console={console} onClose={() => useConsolePage.setState({ options: null })} />}
  </div>;
}
