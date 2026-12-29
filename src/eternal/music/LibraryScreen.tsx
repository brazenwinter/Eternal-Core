// Music › Library (Core 2.4.0, board T23MusicLibrary; 2.3.0 tour, "only 25 of 1,000+ uploads show"). Sections on the
// left, Uploads first, each with its real count; the chosen section's whole list on the right, read from the library
// kept on this PC (library.ts: every page, the first 25 at once and the rest as they arrive). The list draws only the
// lines on screen, so a thousand songs scroll smoothly; L2/R2 go to its ends, the right stick scrolls it, X has Jump to
// letter and the order, and Shuffle and Play all take the whole list. A on a song plays it with the list after it; A
// on an album, artist or playlist opens its page.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import { Layer, navigationScrollBehavior, useInput } from "../../input";
import { useStickScrollHandler } from "../controls/useStickScroll";
import { useMeanings } from "../controls/useMeanings";
import { SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { focusLine, libraryStep, type LibraryPos } from "./focus/rows";
import { PlayIcon, ShuffleIcon } from "./icons";
import type { MusicItem } from "./item";
import { hasPage } from "./itemsFrom";
import { LIBRARY_SECTIONS, useList, type LibrarySection } from "./library";
import { openMusicPage } from "./nav";
import { player, usePlayer } from "./player";
import { useScreenSheetRows } from "./screenOptions";
import { useMusicMemory, type PodcastShow } from "./state";
import { Art, Empty, Tile, useFocusProps, useMusicFocus } from "./ui";
import { loadYouTubePodcasts, useYouTubePodcasts } from "./ytm";
import { musicTimeLabel } from "../../musicPlayer";

export type LibraryFilter = LibrarySection | "podcasts";
/** Songs, Albums, Artists, Playlists, Podcasts, Uploads (2.5.0: Uploads last). */
export const SECTIONS: { id: LibraryFilter; label: string }[] = [
  ...LIBRARY_SECTIONS.filter((section) => section.id !== "uploads"), { id: "podcasts", label: "Podcasts" },
  ...LIBRARY_SECTIONS.filter((section) => section.id === "uploads"),
];
type Order = "title" | "recent";
const SONG_SECTIONS = new Set<LibraryFilter>(["uploads", "songs"]);
/** Line heights (rem at 1080p, board: song rows 66 px, tiles 214 px art + two lines). */
const SONG_LINE = 4.375;
const TILE_LINE = 17.25;
const TILES_PER_LINE = 6;

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
/** The letter an item files under: A to Z, or # for anything else. */
export function letterOf(title: string): string {
  const first = title.trim().replace(/^(the|a|an)\s+/i, "").charAt(0).toUpperCase();
  return first >= "A" && first <= "Z" ? first : "#";
}
const sortKey = (title: string) => title.trim().replace(/^(the|a|an)\s+/i, "");
/** A to Z by title (articles left out, as the letter strip files them), # first. */
export function sortByTitle(items: MusicItem[]): MusicItem[] {
  return [...items].sort((a, b) => {
    const la = letterOf(a.title), lb = letterOf(b.title);
    if (la !== lb) return la === "#" ? -1 : lb === "#" ? 1 : la < lb ? -1 : 1;
    return collator.compare(sortKey(a.title), sortKey(b.title));
  });
}
/** "71 hours", "45 min" for a list's songs, or null without lengths. */
function lengthOf(items: MusicItem[]) {
  let seconds = 0;
  for (const item of items) seconds += item.duration ?? 0;
  if (seconds < 60) return null;
  const hours = Math.round(seconds / 3600);
  return hours >= 2 ? t("{n} hours", { n: hours.toLocaleString() }) : t("{n} min", { n: Math.round(seconds / 60) });
}
function shuffled<T>(list: T[]) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** Plays a whole list from its first song, or shuffled (every song, not a page of them). */
export function playList(items: MusicItem[], shuffle: boolean) {
  const songs = items.filter((item) => item.kind === "song" || item.kind === "episode");
  if (!songs.length) return;
  if (shuffle) { void player.playQueue(shuffled(songs), 0); return; }
  void player.playQueue(songs, 0);
}

/** A on a Library item: a song plays with the list after it; a collection opens its page (files play). */
function press(item: MusicItem, list: MusicItem[], index: number) {
  if (item.kind === "song" || item.kind === "episode") { void player.playQueue(list, index); return; }
  if (hasPage(item) || item.source === "file") { openMusicPage(item); return; }
  void player.playQueue([item], 0);
}

type Shows = PodcastShow[];
function usePodcastShows(active: boolean): Shows {
  const ytShows = useYouTubePodcasts((podcasts) => podcasts.shows);
  const followed = useMusicMemory((memory) => memory.shows);
  useEffect(() => { if (active) void loadYouTubePodcasts(); }, [active]);
  return useMemo(() => [
    ...ytShows.map((show) => ({ id: show.id, title: show.title, author: show.author, art: show.art, feed: `ytm:${show.id}` })),
    ...followed.filter((show) => !ytShows.some((own) => own.title === show.title)),
  ], [ytShows, followed]);
}

/** Core 3.4.0 (code check N1215): the order chosen for each list, kept while a page is open over the Library. */
let keptOrder: Record<LibraryFilter, Order> | null = null;
export function resetLibraryOrder() { keptOrder = null; }

export function MusicLibrary({ filter, setFilter, active = true, openShow, toBar }: {
  filter: LibraryFilter; setFilter: (filter: LibraryFilter) => void; linked?: boolean; active?: boolean; openShow: (show: PodcastShow) => void;
  /** Core 3.4.0 (code check N0468): Down past the end goes to the player bar (false when there is none). */
  toBar?: () => boolean;
}) {
  const { focused, focus } = useMusicFocus();
  const lists = {
    uploads: useList("uploads"), songs: useList("songs"), albums: useList("albums"), artists: useList("artists"), playlists: useList("playlists"),
  };
  const shows = usePodcastShows(active);
  const [order, setOrder] = useState<Record<LibraryFilter, Order>>(() => keptOrder ?? { uploads: "title", songs: "title", albums: "title", artists: "title", playlists: "recent", podcasts: "title" });
  useEffect(() => { keptOrder = order; }, [order]);
  const view = filter === "podcasts" ? null : lists[filter];
  const items = useMemo(() => !view ? [] : order[filter] === "title" ? sortByTitle(view.items) : view.items, [view, order, filter]);
  const songs = SONG_SECTIONS.has(filter);
  const perLine = songs ? 1 : TILES_PER_LINE;
  const count = filter === "podcasts" ? shows.length : items.length;
  const current = usePlayer(active).current;

  // Where focus is: the sections column, the header's buttons, or the list (an index into it).
  const at = useRef<Partial<Record<LibraryFilter, number>>>({});
  const zone = focused.startsWith("sec:") ? "sections" : focused.startsWith("libhead:") ? "head" : focused.startsWith("li:") ? "list" : null;
  const index = zone === "list" ? Number(focused.slice(3)) : -1;
  const box = useRef<HTMLDivElement>(null);
  const linePx = useRemPx() * (songs ? SONG_LINE : TILE_LINE);

  // Opening the Library: focus starts on the chosen section.
  // Core 3.4.0 (code check N0468): the player bar under the Library is the Music shell's; while it has focus, the Library
  // neither takes it back nor reads the D-pad.
  const onBar = focused.startsWith("bar:");
  useEffect(() => { if (active && !zone && !onBar) focus(`sec:${filter}`); }, [active, zone, onBar, filter, focus]);
  // A section that shrank under the focus (a refresh) keeps it on the list's last item.
  useEffect(() => { if (zone === "list" && index >= count) focus(count ? `li:${count - 1}` : `sec:${filter}`); }, [zone, index, count, filter, focus]);
  useEffect(() => { if (zone === "list" && index >= 0) at.current[filter] = index; }, [zone, index, filter]);

  // The focused line sits a third of the way down the list.
  useEffect(() => {
    const scroller = box.current;
    if (!scroller || zone !== "list" || index < 0) return;
    const top = Math.floor(index / perLine) * linePx;
    const target = focusLine(top, scroller.clientHeight, Math.ceil(count / perLine) * linePx);
    if (Math.abs(target - scroller.scrollTop) > 1) scroller.scrollTo({ top: target, behavior: navigationScrollBehavior(matchMedia("(prefers-reduced-motion: reduce)").matches) });
  }, [zone, index, perLine, linePx, count]);

  const choose = (next: LibraryFilter) => { if (next !== filter) { setFilter(next); box.current?.scrollTo({ top: 0, behavior: "instant" }); } };
  const firstVisible = () => {
    const scroller = box.current;
    if (!scroller) return 0;
    return Math.min(count - 1, Math.max(0, Math.ceil(scroller.scrollTop / linePx) * perLine));
  };
  const visibleIndex = (i: number) => {
    const scroller = box.current;
    return !scroller || (Math.floor(i / perLine) * linePx >= scroller.scrollTop - 1 && (Math.floor(i / perLine) + 1) * linePx <= scroller.scrollTop + scroller.clientHeight + 1);
  };
  const enterList = () => {
    if (!count) return;
    const kept = at.current[filter];
    focus(`li:${typeof kept === "number" && kept < count && visibleIndex(kept) ? kept : firstVisible()}`);
  };
  const hasHead = songs && items.length > 0;

  // The D-pad: the pure model the focus test walks (focus/rows.ts libraryStep).
  useInput((action) => {
    if (action !== "up" && action !== "down" && action !== "left" && action !== "right") return false;
    const sectionIndex = SECTIONS.findIndex((section) => section.id === filter);
    // After the right stick moved the list, the next press starts from what's on screen.
    const scroller = box.current;
    if (zone === "list" && scroller) {
      const top = Math.floor(index / perLine) * linePx;
      if (top < scroller.scrollTop - linePx || top > scroller.scrollTop + scroller.clientHeight) { focus(`li:${firstVisible()}`); return; }
    }
    const kept = at.current[filter];
    const pos: LibraryPos = zone === "list" ? { zone: "list", index } : zone === "head" ? { zone: "head", index: focused === "libhead:playall" ? 1 : 0 }
      : { zone: "sections", index: sectionIndex };
    const next = libraryStep(pos, action, { sections: SECTIONS.length, count, perLine, head: hasHead,
      entry: typeof kept === "number" && kept < count && visibleIndex(kept) ? kept : kept === undefined && zone === "sections" ? 0 : firstVisible() });
    if (!next) return action === "down" && toBar?.() ? undefined : "edge";
    if (next.zone === "sections") {
      const section = SECTIONS[next.index < 0 ? sectionIndex : next.index];
      if (section.id !== filter) choose(section.id);
      focus(`sec:${section.id}`);
      return;
    }
    focus(next.zone === "head" ? (next.index ? "libhead:playall" : "libhead:shuffle") : `li:${next.index}`);
  }, Layer.view + 2, active && !onBar);

  // L2/R2: the list's top and end. The right stick scrolls the list.
  const stick = useStickScrollHandler(box);
  useMeanings("screen", {
    listEnds: (side) => { if (!count) return "edge"; focus(`li:${side < 0 ? 0 : count - 1}`); },
    scroll: stick,
  }, Layer.view + 2, active);

  // X adds the order and Jump to letter (A to Z only) to the focused item's own rows.
  const [letters, setLetters] = useState(false);
  // Core 3.4.0 (code check N1220): the letter sheet doesn't keep the controller once Music isn't in front.
  useEffect(() => { if (!active) setLetters(false); }, [active]);
  const extra: SheetRow[] = filter === "podcasts" ? [] : [
    ...(order[filter] === "title" && count > 20 ? [{ id: "letter", label: t("Jump to letter"), icon: SHEET_ICONS.sort, chevron: true, run: () => { setLetters(true); } }] : []),
    { id: "order", label: t("Order"), icon: SHEET_ICONS.list, value: order[filter] === "title" ? t("A to Z") : t("Recently added"),
      run: () => { setOrder((before) => ({ ...before, [filter]: before[filter] === "title" ? "recent" : "title" })); focus(`li:0`); return "stay" as const; } },
    ...(songs && count ? [{ id: "shuffleall", label: t("Shuffle all {n}", { n: count.toLocaleString() }), icon: SHEET_ICONS.play, run: () => playList(items, true) }] : []),
  ];
  useScreenSheetRows("library", extra, active);

  const letterIndex = useMemo(() => {
    const first = new Map<string, number>();
    if (order[filter] === "title") items.forEach((item, i) => { const letter = letterOf(item.title); if (!first.has(letter)) first.set(letter, i); });
    return first;
  }, [items, order, filter]);
  const [topIndex, setTopIndex] = useState(0);
  const topLetter = items[zone === "list" && index >= 0 ? index : topIndex] ? letterOf(items[zone === "list" && index >= 0 ? index : topIndex].title) : null;

  const playingKey = current?.key;
  const lineText = (() => {
    if (!view) return `${count.toLocaleString()} ${t(count === 1 ? "show" : "shows")}`;
    const noun = songs ? (count === 1 ? "song" : "songs") : filter === "albums" ? (count === 1 ? "album" : "albums") : filter === "artists" ? (count === 1 ? "artist" : "artists") : (count === 1 ? "playlist" : "playlists");
    const parts = [view.complete ? `${count.toLocaleString()} ${t(noun)}` : t("{n} so far, still reading", { n: count.toLocaleString() })];
    const hours = songs ? lengthOf(items) : null;
    if (hours) parts.push(hours);
    parts.push(order[filter] === "title" ? t("A to Z") : t("Recently added"));
    return parts.join(" · ");
  })();

  return <div className="cm-lib24">
    <nav className="cm-lib24-sections" aria-label={t("Library sections")}>
      {SECTIONS.map((section) => <SectionRow key={section.id} id={section.id} label={t(section.label)} chosen={filter === section.id}
        count={section.id === "podcasts" ? shows.length : lists[section.id].items.length} reading={section.id !== "podcasts" && !lists[section.id].complete}
        onPress={() => { choose(section.id); enterList(); }} />)}
    </nav>
    <section className="cm-lib24-main" aria-label={t(SECTIONS.find((section) => section.id === filter)?.label ?? "Library")}>
      <header className="cm-lib24-head">
        <div>
          <h2>{t(SECTIONS.find((section) => section.id === filter)?.label ?? "Library")}</h2>
          <p>{lineText}</p>
        </div>
        {hasHead && <span className="cm-actions">
          <HeadButton id="libhead:shuffle" onPress={() => playList(items, true)}><ShuffleIcon size={22} />{t("Shuffle")}</HeadButton>
          <HeadButton id="libhead:playall" main onPress={() => playList(items, false)}><PlayIcon size={20} />{t("Play all")}</HeadButton>
        </span>}
      </header>
      {view?.error && !count && <Empty title={t("Your library didn't load")}>{t("Core tries again on its own. What it read before stays here.")}</Empty>}
      {view && !view.error && !count && view.loading && <p className="cm-muted" role="status">{t("Reading your library…")}</p>}
      {view && !view.error && !count && !view.loading && <Empty title={filter === "uploads" ? t("No uploads yet") : t("Nothing here yet")}>
        {filter === "uploads" ? t("Songs you upload to YouTube Music show here and play inside Core.") : t("Add a music folder in Settings › Music, or sign in to YouTube Music on Home.")}</Empty>}
      {filter === "podcasts" && !shows.length && <Empty title={t("No shows yet")}>{t("Shows you follow, here or in YouTube Music, gather here. Search finds new ones.")}</Empty>}
      {count > 0 && <div className="cm-lib24-body">
        <VirtualList box={box} count={count} perLine={perLine} linePx={linePx} onTop={setTopIndex} className={songs ? "is-songs" : "is-tiles"}>
          {(i) => filter === "podcasts"
            ? <Tile key={shows[i].feed} id={`li:${i}`} title={shows[i].title} subtitle={shows[i].author ?? undefined} art={shows[i].art} onPress={() => openShow(shows[i])} />
            : songs
              ? <LibSong key={items[i].key} id={`li:${i}`} number={i + 1} item={items[i]} playing={items[i].key === playingKey} onPress={() => press(items[i], items, i)} />
              : <Tile key={items[i].key} id={`li:${i}`} title={items[i].title} subtitle={items[i].artist ?? undefined} art={items[i].art} round={items[i].kind === "artist"}
                  item={items[i]} onPress={() => press(items[i], items, i)} />}
        </VirtualList>
        {order[filter] === "title" && count > 20 && filter !== "podcasts" && <LetterStrip present={letterIndex} current={topLetter} />}
      </div>}
    </section>
    {letters && <LetterSheet present={letterIndex} onPick={(letter) => { const i = letterIndex.get(letter); if (i !== undefined) focus(`li:${i}`); }} onClose={() => setLetters(false)} />}
  </div>;
}

function useRemPx() {
  const [px, setPx] = useState(() => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
  useEffect(() => {
    const read = () => setPx(parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    addEventListener("resize", read);
    return () => removeEventListener("resize", read);
  }, []);
  return px;
}

/** Draws only the lines on screen (and a few either side) of a long list or grid. */
function VirtualList({ box, count, perLine, linePx, children, onTop, className }: {
  box: React.RefObject<HTMLDivElement | null>; count: number; perLine: number; linePx: number; children: (index: number) => ReactNode;
  onTop: (index: number) => void; className: string;
}) {
  const [range, setRange] = useState({ from: 0, to: 24 });
  const lines = Math.ceil(count / perLine);
  useLayoutEffect(() => {
    const scroller = box.current;
    if (!scroller) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const first = Math.floor(scroller.scrollTop / linePx);
      const seen = Math.ceil(scroller.clientHeight / linePx);
      setRange((before) => {
        const from = Math.max(0, first - 4), to = Math.min(lines, first + seen + 6);
        return before.from === from && before.to === to ? before : { from, to };
      });
      onTop(Math.min(count - 1, first * perLine));
    };
    read();
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(read); };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const resize = new ResizeObserver(read);
    resize.observe(scroller);
    return () => { scroller.removeEventListener("scroll", onScroll); resize.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [box, linePx, lines, count, perLine, onTop]);
  const drawn: ReactNode[] = [];
  for (let line = range.from; line < Math.min(range.to, lines); line++) {
    const cells: ReactNode[] = [];
    for (let i = line * perLine; i < Math.min(count, (line + 1) * perLine); i++) cells.push(children(i));
    drawn.push(<div key={line} className="cm-vline" style={{ top: line * linePx, height: linePx, gridTemplateColumns: `repeat(${perLine}, minmax(0, 1fr))` }}>{cells}</div>);
  }
  return <div ref={box} className={`cm-vlist ${className}`}>
    <div className="cm-vlist-inner" style={{ height: lines * linePx }}>{drawn}</div>
  </div>;
}

/** A section in the left column: its icon, name and count (still counting while pages arrive). */
function SectionRow({ id, label, count, reading, chosen, onPress }: { id: LibraryFilter; label: string; count: number; reading: boolean; chosen: boolean; onPress: () => void }) {
  const props = useFocusProps(`sec:${id}`, `cm-lib24-section${chosen ? " is-chosen" : ""}`);
  return <button type="button" {...props} aria-current={chosen ? "page" : undefined} onClick={onPress}>
    <span className="cm-lib24-icon" aria-hidden="true">{SECTION_ICONS[id]}</span>
    <span className="cm-lib24-name">{label}</span>
    <span className="cm-lib24-count">{count ? count.toLocaleString() : ""}{reading && count ? "…" : ""}</span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

const icon = (d: ReactNode) => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const SECTION_ICONS: Record<LibraryFilter, ReactNode> = {
  uploads: icon(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />),
  songs: icon(<><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></>),
  albums: icon(<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /></>),
  artists: icon(<><circle cx="12" cy="8" r="4" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></>),
  playlists: icon(<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />),
  podcasts: icon(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>),
};

function HeadButton({ id, main = false, children, onPress }: { id: string; main?: boolean; children: ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, `cm-action${main ? "" : " is-light"}`);
  return <button type="button" {...props} onClick={onPress}>{children}<span className="cm-focus-line" aria-hidden="true" /></button>;
}

/** A song line, as the board draws it: number, cover, title, artist, album, length (four bars when it plays). */
function LibSong({ id, number, item, playing, onPress }: { id: string; number: number; item: MusicItem; playing: boolean; onPress: () => void }) {
  const props = useFocusProps(id, "cm-lib24-song", item);
  return <button type="button" {...props} onClick={onPress}>
    <span className="cm-lib24-n">{playing ? <Bars /> : number.toLocaleString()}</span>
    <Art src={item.art} className="cm-lib24-art" title={item.art ? undefined : item.title} />
    <strong className="cm-ell">{item.title}</strong>
    <span className="cm-ell cm-lib24-artist">{item.artist ?? ""}</span>
    <span className="cm-ell cm-lib24-album">{item.album ?? ""}</span>
    <span className="cm-lib24-time">{item.duration ? musicTimeLabel(item.duration) : ""}</span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

/** The playing song's mark: four bars in the accent. */
export function Bars() {
  return <span className="cm-bars" aria-label={t("Playing")}><i /><i /><i /><i /></span>;
}

/** The A to Z strip beside the list: the letters there are, the one on screen lit. */
function LetterStrip({ present, current }: { present: Map<string, number>; current: string | null }) {
  return <div className="cm-letters" aria-hidden="true">
    {["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter) => <span key={letter} className={`${present.has(letter) ? "" : "is-none"}${letter === current ? " is-on" : ""}`}>{letter}</span>)}
  </div>;
}

/** Jump to letter: a grid of letters in a sheet (X › Jump to letter). Letters with nothing under them are dimmed. */
function LetterSheet({ present, onPick, onClose }: { present: Map<string, number>; onPick: (letter: string) => void; onClose: () => void }) {
  const letters = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].filter((letter) => present.has(letter));
  const [at, setAt] = useState(0);
  const PER = 7;
  useInput((action) => {
    if (action === "b") { onClose(); return; }
    if (action === "a") { onPick(letters[at]); onClose(); return; }
    const by = action === "left" ? -1 : action === "right" ? 1 : action === "up" ? -PER : action === "down" ? PER : 0;
    if (!by) return "silent";
    const next = at + by;
    if (next < 0 || next >= letters.length) return "edge";
    setAt(next);
  }, Layer.modal, true);
  return <div className="cm-letter-sheet" role="dialog" aria-label={t("Jump to letter")}>
    <div className="cm-letter-scrim" onClick={onClose} />
    <div className="cm-letter-panel">
      <h3>{t("Jump to letter")}</h3>
      <div className="cm-letter-grid" style={{ gridTemplateColumns: `repeat(${PER}, 1fr)` }}>
        {letters.map((letter, i) => <button key={letter} type="button" tabIndex={-1} className={i === at ? "is-focused" : ""} onClick={() => { onPick(letter); onClose(); }}>{letter}</button>)}
      </div>
    </div>
  </div>;
}

export type { LibrarySection };
