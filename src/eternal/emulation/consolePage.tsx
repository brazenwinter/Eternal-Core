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
import { useCoreMarks, useReducedMotionSetting } from "../shell/marks";
import { isRommServerGame, useRommLibrary } from "../romm/rommLibrary";
import { quiet } from "../notices/problem";
import { coreLog } from "../downloads/log";
import { refreshSaves, useSaves } from "../saves/api";
import { staggerMs, tabDirection } from "../look/motion";
import { consoleShortName, consoleTitle } from "./consoleShort";
import {
  collectionChips, consoleColors, continueGames, countLine, headRows, hoursWords, pickGames, showsEmptyCard, whenWords,
  type HeadRow, type PageGame, type RommCollection, type ServerRom,
} from "./consoleModel";
import { fixConsole, refreshReadiness, useReadiness } from "./readiness";
import { coreTargetFor, setupLine } from "./coreSetupRules"; // Core 3.2.0 (tour E3)
import { ConsoleOptions } from "./consoleOptions";
import "./console-page.css";

type PageState = {
  /** The chosen From RomM chip per console (null: All). */
  pick: Record<string, number | null>;
  /** "Show all" pressed on a console with nothing on this PC. */
  showAll: Record<string, boolean>;
  /** Where focus is in the top part (null: in the grid). */
  head: { row: HeadRow; col: number } | null;
  collections: RommCollection[] | null;
  collectionsAt: number;
  /** The console page on screen and its rows, for Library's Up. */
  shown: { console: string; rows: HeadRow[] } | null;
  options: string | null;
};
export const useConsolePage = create<PageState>(() => ({ pick: {}, showAll: {}, head: null, collections: null, collectionsAt: 0, shown: null, options: null }));

const log = (line: string) => quiet("emulation", line);

/** Core 3.2.0 (tour E1): the grid's scroll element, one for the page and its bloom. Library hands each layout its own ref
 *  object (Library.tsx: justified rows or columns) and swaps them between consoles; a child's layout effect runs before the
 *  parent's new ref is attached, so the page lost its padding on GameCube and Wii. The page finds its scroll as its own
 *  parent instead (it is always `.grid-scroll`'s first child) and shares that one element here. */
export const useConsoleScroll = create<{ el: HTMLElement | null }>(() => ({ el: null }));
/** Each console's head logged once per run, so the next tour proves the padding was set. */
const headLogged = new Set<string>();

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

/** tabs.tsx: what a console's tab shows after its chip and the empty card (Library's grid reads it). */
export function consolePick<T extends Game>(console: string, games: T[]): T[] {
  whole.set(console, games);
  const { pick, showAll, collections } = useConsolePage.getState();
  if (showsEmptyCard(games.map(pageGame), !!showAll[console])) return [];
  const chosen = pick[console];
  const collection = chosen == null ? null : collections?.find((entry) => entry.id === chosen) ?? null;
  return collection ? pickGames(games.map((game) => ({ ...pageGame(game), game })), serverRoms(console), collection).map((entry) => entry.game) : games;
}

/** Library's memo key for the picks (a chip pressed redraws the tab's games). */
export function useConsolePickKey(): string {
  const pick = useConsolePage((state) => state.pick);
  const showAll = useConsolePage((state) => state.showAll);
  const collections = useConsolePage((state) => state.collections);
  const tiles = useRommLibrary((state) => state.games.length);
  return JSON.stringify([pick, showAll, collections?.length ?? 0, tiles]);
}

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
export function CoreConsolePage({ console, index, active }: {
  /** `scroller`: Library's ref, kept for its call; the page reads its own parent (tour E1). */
  console: string | undefined; index: number; active: boolean; scroller?: RefObject<HTMLDivElement | null>;
}) {
  const on = useCoreMarks() && !!console;
  const games = consoleGames(console);
  const reduced = useReducedMotionSetting();
  const box = useRef<HTMLDivElement>(null);
  /** Core 3.2.0 (tour E1): the grid's scroll, found as the page's own parent. */
  const scrollOf = () => box.current?.parentElement ?? null;
  const { pick, showAll, head, collections, options } = useConsolePage();
  const readiness = useReadiness((state) => state.list?.find((entry) => entry.console === console));
  useRommLibrary((state) => state.games.length);
  useSaves((state) => state.status);
  useEternal("rommUrl");

  // Which way the bar moved, for the name's slide (board M31Motion): from the right after R1, the left after L1.
  const previous = useRef<{ index: number; console?: string }>({ index, console });
  const [entry, setEntry] = useState<{ kind: "open" | "next" | "prev"; key: number }>({ kind: "open", key: 0 });
  useLayoutEffect(() => {
    const was = previous.current;
    previous.current = { index, console };
    if (was.console === console) return;
    const fromConsole = !!was.console;
    setEntry((current) => ({ kind: fromConsole ? tabDirection(was.index, index) : "open", key: current.key + 1 }));
  }, [console, index]);

  const all = useMemo(() => games.map(pageGame), [games]);
  const server = useMemo(() => console ? serverRoms(console) : [], [console, games]); // eslint-disable-line react-hooks/exhaustive-deps
  const here = all.filter((game) => !game.server).length;
  const serverCount = all.filter((game) => game.server).length + all.filter((game) => !game.server && server.some((rom) => rom.name === game.name)).length;
  const recent = useMemo(() => continueGames(games.map((game) => ({ ...pageGame(game), game }))).map((entry) => entry.game), [games]);
  const chips = useMemo(() => collectionChips(all, server, collections ?? []), [all, server, collections]);
  const empty = !!console && showsEmptyCard(all, !!showAll[console]);
  const noGames = !!console && all.length === 0;
  // Core 3.2.0 (tour E3): a console that isn't ready has one button, "Set up <console>", first and focused first.
  const fixable = !!readiness && readiness.state !== "ready";
  const busy = useReadiness((state) => !!state.busy && (state.busy === console || state.busy === readiness?.emulator));
  const rows = useMemo(() => headRows(recent.length, chips.length, empty || noGames, fixable), [recent.length, chips.length, empty, noGames, fixable]);
  const chosenChip = Math.max(0, chips.findIndex((chip) => chip.id === (console ? pick[console] ?? null : null)));

  // The page on screen, for Library's Up; a new console opens on Continue playing (or its first row).
  useEffect(() => {
    if (!on || !console) { useConsolePage.setState({ shown: null, head: null }); return; }
    useConsolePage.setState({ shown: { console, rows } });
  }, [on, console, rows]);
  useEffect(() => {
    if (!on || !console) return;
    refreshPage();
    // Opens on its set-up button when it isn't ready (3.2.0), else on what he was playing; with nothing to continue, the
    // first row there is (or the grid, when there's none).
    useConsolePage.setState({ head: { row: "setup", col: 0 } });
  }, [on, console]);
  useEffect(() => () => useConsolePage.setState({ shown: null, head: null }), []);

  // The top part's height is the grid's top padding (libraryRows.ts reads it), so the games start under it.
  // Core 3.2.0 (tour E1): keyed on the console, not on Library's ref object, and measured on the element the page sits in.
  useLayoutEffect(() => {
    const part = box.current;
    const scroll = part?.parentElement ?? null;
    if (!on || !part || !scroll || !console) return;
    scroll.setAttribute("data-core-console", "");
    useConsoleScroll.setState({ el: scroll });
    const size = () => scroll.style.setProperty("--core-console-head", `${part.offsetHeight}px`);
    size();
    if (!headLogged.has(console)) {
      headLogged.add(console);
      coreLog("info", `[core:console] ${console}: head ${part.offsetHeight}px, grid padding set`);
    }
    const observer = new ResizeObserver(size);
    observer.observe(part);
    return () => {
      observer.disconnect();
      scroll.removeAttribute("data-core-console");
      scroll.style.removeProperty("--core-console-head");
      if (useConsoleScroll.getState().el === scroll) useConsoleScroll.setState({ el: null });
    };
  }, [on, console]);

  const focus = active && on && !options ? head : null;
  const row = focus && rows.length ? (rows.includes(focus.row) ? focus.row : rows[0]) : undefined;
  const col = row && focus ? (focus.row === row ? focus.col : row === "chips" ? chosenChip : 0) : 0;
  // Back at the top when the top part takes the focus.
  useEffect(() => {
    const scroll = scrollOf();
    if (!row || !scroll) return;
    scroll.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  }, [!!row]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const root = scrollOf()?.closest(".library");
    root?.toggleAttribute("data-core-head", !!row);
    root?.toggleAttribute("data-core-console-empty", on && (empty || noGames));
    return () => { root?.removeAttribute("data-core-head"); root?.removeAttribute("data-core-console-empty"); };
  }, [!!row, on, empty, noGames]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Down out of the top part: the grid's first row comes into view, the top part scrolls up as far as it needs. */
  const toGrid = () => {
    useConsolePage.setState({ head: null });
    const scroll = scrollOf();
    const part = box.current;
    const tile = scroll?.querySelector<HTMLElement>(".library-windowed-grid > *");
    if (scroll && part) {
      const bottom = part.offsetHeight + (tile?.offsetHeight ?? 300) + 48;
      scroll.scrollTo({ top: Math.max(0, bottom - scroll.clientHeight), behavior: reduced ? "auto" : "smooth" });
    }
  };

  const lengthOf = (which: HeadRow) => which === "continue" ? recent.length : which === "chips" ? chips.length : 1;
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
    if (!row || !console) return;
    if (row === "setup") {
      if (readiness && !busy) fixConsole(readiness);
      return;
    }
    if (row === "continue") {
      const game = recent[col];
      if (!game) return;
      openGameDetails(game);
      queueMicrotask(() => void launchFromDetails(game));
    } else if (row === "chips") {
      const chip = chips[col];
      useConsolePage.setState((state) => ({ pick: { ...state.pick, [console]: chip?.id ?? null } }));
    } else if (noGames) {
      useConsolePage.setState({ options: console });
    } else if (empty) {
      useConsolePage.setState((state) => ({ showAll: { ...state.showAll, [console]: true } }));
      toGrid();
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
  const hints: Hint[] = [["a", row === "setup" ? "Set up" : row === "continue" ? "Play" : row === "empty" ? (noGames ? "Console options" : "Show all") : "Select"],
    ["x", "Console options"], [["lb", "rb"], "Consoles"]];
  useHints(hints, Layer.view + 1, !!row);

  if (!on || !console) return null;
  const name = consoleTitle(console, readiness?.name, emulationConsoleName(console)); // Core 3.2.0 (tour E2): the catalog's name
  const ready = readiness?.state === "ready";
  const focused = (which: HeadRow, n: number) => row === which && col === n;
  const motion = reduced ? "fade" : entry.kind;
  const at = (n: number) => ({ "--core-land": `${staggerMs(n)}ms` }) as CSSProperties;
  const where = (game: Game) => {
    const handheld = playedOn(game) === "handheld";
    return <span className="core-console-card-where">{handheld ? HANDHELD : TV}{`${t(handheld ? "Handheld" : "This TV")} · ${t(whenWords(game.lastPlayed ?? 0))}`}</span>;
  };

  return <div ref={box} className="core-console-head"><div className="core-console-inner" data-motion={motion} key={`${console}:${entry.key}`}>
    <h2 className="core-console-name" title={t(emulationConsoleName(console))}>{t(name === console ? consoleShortName(console, name) : name)}</h2>
    <div className="core-console-sub">
      <span>{t(countLine(serverCount, here))}</span>
      {readiness && ready && <span className="core-console-ready">{CHECK}{t("Ready to play")}</span>}
    </div>
    {readiness && !ready && <div className="core-console-setup-row" style={at(0)}>
      <button type="button" className={`core-console-setup${focused("setup", 0) ? " is-focused" : ""}${busy ? " is-busy" : ""}`}
        onClick={() => { useConsolePage.setState({ head: { row: "setup", col: 0 } }); if (!busy) fixConsole(readiness); }}>
        {ALERT}<span>{t(busy ? "Setting up {console}…" : readiness.state === "bios" ? "Get {console}'s system files" : "Set up {console}", { console: t(name) })}</span>
      </button>
      <span className="core-console-setup-line">{t(setupLine(readiness.state, readiness.emulator, !!coreTargetFor(console, readiness.emulator)) || readiness.line)}</span>
    </div>}
    {recent.length > 0 && <section className="core-console-section">
      <h3>{t("Continue playing")}</h3>
      <div className="core-console-cards">
        {recent.map((game, n) => <button type="button" key={game.id} style={at(n)} className={`core-console-card${focused("continue", n) ? " is-focused" : ""}`}
          onClick={() => { useConsolePage.setState({ head: { row: "continue", col: n } }); }}>
          <CardArt game={game} />
          <span className="core-console-card-shade" />
          <span className="core-console-card-title">{game.name}</span>
          <span className="core-console-card-meta">{where(game)}<span>{hoursWords(game.playtimeMinutes)}</span></span>
        </button>)}
      </div>
    </section>}
    {noGames ? <div className={`core-console-empty${focused("empty", 0) ? " is-focused" : ""}`} style={at(1)}>
      <span className="core-console-empty-icon">{CLOUD}</span>
      <strong>{t(console === "ps4" ? "No PS4 games here yet" : "No games for it yet")}</strong>
      <span>{t(console === "ps4" ? "Put each game's folder (CUSA and its number) in shadPS4's game folder. Core finds them by itself." : "Its games show here once they're on this PC or your RomM.")}</span>
    </div> : empty ? <div className={`core-console-empty${focused("empty", 0) ? " is-focused" : ""}`} style={at(1)}>
      <span className="core-console-empty-icon">{CLOUD}</span>
      <strong>{t("Nothing on this PC yet")}</strong>
      <span>{t("Pick a game and Core downloads it with everything it needs.")}</span>
      <span className="core-console-empty-button">{t("Show all {n}", { n: all.length })}</span>
    </div> : chips.length > 1 ? <section className="core-console-section">
      <h3>{t("From RomM")}</h3>
      <div className="core-console-chips" role="tablist">
        {chips.map((chip, n) => <button type="button" role="tab" aria-selected={n === chosenChip} key={chip.id ?? "all"} style={at(n + recent.length)}
          className={`core-console-chip${n === chosenChip ? " is-chosen" : ""}${focused("chips", n) ? " is-focused" : ""}`}
          onClick={() => useConsolePage.setState((state) => ({ pick: { ...state.pick, [console]: chip.id }, head: { row: "chips", col: n } }))}>
          {`${t(chip.name)} ${chip.count}`}
        </button>)}
      </div>
    </section> : null}
    </div>
    {options === console && <ConsoleOptions console={console} onClose={() => useConsolePage.setState({ options: null })} />}
  </div>;
}
