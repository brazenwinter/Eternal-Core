// The Music tab (Core 2.4.0; 2.3.0 tour, "for its high importance it is very poorly done all around"). Tabs Home, Search,
// Library and Podcasts (L1/R1; Y goes to Search), album, artist and playlist pages over them (Pages.tsx), the full player
// on Start (FullPlayer.tsx) and the player bar at the foot (PlayerBar.tsx). Everything plays through the one player
// (player.ts) and reads the one library (library.ts).
//
// Focus moves by rows on every screen (focus/rows.ts, focus/useRowFocus.ts): Up and Down between rows, Left and Right along
// one, each row remembering its place, the focused row a third of the way down. The right stick scrolls; L2/R2 go to the
// screen's ends; X opens one Options sheet for what's focused; Start opens the full player (with nothing playing: the
// Music menu, Play from phone and Refresh library); B goes back one step. Every highlight readies its song (prefetch).
// Aster mode keeps Aster's own music pages (AsterMusicSources.tsx). (1.4.0: T13Music; 2.1.0: T20Music.)
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { MusicAccount } from "../../components/MusicAccount";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useServiceLinks } from "../../serviceLinks";
import { useMeanings } from "../controls/useMeanings";
import { useStickScrollHandler } from "../controls/useStickScroll";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { loadMusicCatalog } from "./catalog";
import { keepOnFocusLine, useRowFocus } from "./focus/useRowFocus";
import { FullPlayer } from "./FullPlayer";
import { MusicHome, playFromPhone } from "./Home";
import type { MusicItem } from "./item";
import { itemRows } from "./itemSheet";
import { MusicLibrary, type LibraryFilter } from "./LibraryScreen";
import { prefetch, refreshLibrary } from "./library";
import { musicBack, openMusicPlayer, useMusicNav } from "./nav";
import { CollectionPage } from "./Pages";
import { usePlayer } from "./player";
import { PlayerBar } from "./PlayerBar";
import { episodeMarkOf, episodeSheetRows, MusicPodcasts, toggleEpisodePlayed } from "./Podcasts";
import { screenSheetRows } from "./screenOptions";
import { MusicSearch } from "./Search";
import { useCoreMusic } from "./source";
import type { MusicRef, PodcastShow } from "./state";
import { FocusContext, ScrollRootContext } from "./ui";
import "./core-music14.css";
import "./core-music24.css";

type Tab = "home" | "library" | "podcasts" | "search";
const TABS: [Tab, string][] = [["home", "Home"], ["search", "Search"], ["library", "Library"], ["podcasts", "Podcasts"]];
const ORDER: Tab[] = TABS.map(([id]) => id);
const BAR = "bar:";

export function CoreMusic({ active, setHomeWaiting, selectedFolderId }: {
  active: boolean; setHomeWaiting: (waiting: boolean) => void; selectedFolderId?: string | null;
}) {
  const linked = useServiceLinks((links) => links.youtubeMusic);
  const signIn = useCoreMusic((state) => state.signIn);
  const [tab, setTab] = useState<Tab>("home");
  const [focused, setFocused] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("songs"); // 2.5.0: the Library opens on Songs (Uploads is last)
  const { current } = usePlayer(active);
  const [openShow, setOpenShow] = useState<PodcastShow | null>(null);
  const [account, setAccount] = useState(false);
  const stack = useMusicNav((state) => state.stack);
  const top = stack[stack.length - 1];
  const viewport = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const pins = useMemo(() => new Map<string, MusicRef>(), []);
  const items = useMemo(() => new Map<string, MusicItem>(), []);
  const remembered = useRef<Partial<Record<string, string>>>({});
  const focus = useCallback((key: string) => setFocused(key), []);
  const rows = useRowFocus(() => viewport.current, () => viewport.current, focused, focus);
  /** Which screen is on show: a tab, or a page over it (each remembers its own focus). */
  const screen = top ? (top.kind === "player" ? "player" : `page:${top.item.key}`) : openShow ? `show:${openShow.feed}` : tab;

  useLayoutEffect(() => setHomeWaiting(false), [setHomeWaiting]);
  useEffect(() => { if (selectedFolderId) { go("library"); setFilter("albums"); } }, [selectedFolderId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (active) void loadMusicCatalog(linked); }, [active, linked]);
  // The Music widget asked for YouTube Music's sign-in.
  const seenSignIn = useRef(signIn);
  useEffect(() => {
    if (signIn === seenSignIn.current) return;
    seenSignIn.current = signIn;
    if (!linked) setAccount(true);
  }, [signIn, linked]);
  useEffect(() => { if (linked) setAccount(false); }, [linked]);
  // The full player of a podcast asked for Podcasts (2.1.0).
  const tabRequest = useCoreMusic((state) => state.tab);
  useEffect(() => {
    if (!tabRequest) return;
    useCoreMusic.setState({ tab: undefined });
    go(tabRequest);
  }, [tabRequest]); // eslint-disable-line react-hooks/exhaustive-deps
  // Speed dial asked for a podcast's page (2.0.0).
  const showRequest = useCoreMusic((state) => state.show);
  useEffect(() => {
    if (!showRequest) return;
    useCoreMusic.setState({ show: undefined });
    useMusicNav.setState({ stack: [] });
    setTab("podcasts");
    setOpenShow(showRequest.show);
  }, [showRequest]);

  // A screen change: keep where the last one was, go back to where this one was (or its natural start).
  // A page that placed its own first focus as it opened (the full player on Play) keeps it.
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    const left = focused;
    if (left && !left.startsWith(BAR)) remembered.current[shown.current] = left;
    shown.current = screen;
    const back = remembered.current[screen];
    setFocused((prev) => back ?? (prev !== left ? prev : ""));
    if (!back) viewport.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [screen]); // eslint-disable-line react-hooks/exhaustive-deps

  const onBar = focused.startsWith(BAR);
  const barNodes = () => Array.from(page.current?.querySelectorAll<HTMLElement>("[data-cm-bar]") ?? []);
  const find = (key: string) => (key.startsWith(BAR) ? barNodes() : Array.from(viewport.current?.querySelectorAll<HTMLElement>("[data-cm]") ?? []))
    .find((node) => node.dataset.cm === key);

  // Keep focus on something that exists: the remembered key, the screen's natural first stop, or the first.
  useEffect(() => {
    if (!active || account || screen === "library") return; // the Library places its own (its list draws only what's on screen)
    setFocused((prev) => {
      if (prev && (find(prev) || (prev.startsWith(BAR) && barNodes().some((node) => node.dataset.cm === prev)))) return prev;
      return rows.first(screen, screen === "home" ? "dial" : screen === "search" ? (id) => id.startsWith("search:r:") || id.startsWith("r:") : undefined) ?? prev;
    });
  });
  // The focused item: on screen on the focus line, readied to play (the engine waits a moment and takes the newest).
  useEffect(() => {
    if (!active || !focused) return;
    prefetch(items.get(focused));
    const node = find(focused);
    if (!node) return;
    if (!node.matches("input")) node.focus({ preventScroll: true });
    if (onBar || screen === "library") return;
    // The full player doesn't scroll as a page: only Up next does, keeping the focused song in view. 3.0.0 (L10): only
    // its own list moves (scrollIntoView would also slide the shell sideways to reach a side menu still sliding in).
    if (screen === "player") {
      const list = node.closest<HTMLElement>(".cm-fp-queue");
      if (!list) return;
      const box = list.getBoundingClientRect();
      const at = node.getBoundingClientRect();
      const by = at.top < box.top ? at.top - box.top - 8 : at.bottom > box.bottom ? at.bottom - box.bottom + 8 : 0;
      if (by) list.scrollBy({ top: by, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      return;
    }
    keepOnFocusLine(viewport.current, node);
  }, [focused, active]); // eslint-disable-line react-hooks/exhaustive-deps

  function go(next: Tab) {
    useMusicNav.setState({ stack: [] });
    setOpenShow(null);
    if (next !== tab) setTab(next);
  }
  const back = () => {
    if (onBar) { setFocused(remembered.current[screen] ?? ""); return; }
    if (musicBack()) return;
    if (openShow) { setOpenShow(null); return; }
    if (tab !== "home") { go("home"); return; }
    return false as const;
  };

  const ready = active && !account;
  useInput((action, repeat) => {
    if (action === "b") return back();
    if (action === "a") {
      const node = find(focused);
      if (!node || repeat) return node ? "silent" : "edge";
      node.click();
      return;
    }
    if (action !== "up" && action !== "down" && action !== "left" && action !== "right") return false;
    if (onBar) {
      // The bar: left and right along its buttons, up back to where you were.
      const bar = barNodes();
      if (action === "up") { setFocused(remembered.current[screen] ?? ""); return; }
      if (action === "down") return "edge";
      const index = bar.findIndex((node) => node.dataset.cm === focused) + (action === "left" ? -1 : 1);
      if (index < 0 || index >= bar.length) return "edge";
      setFocused(bar[index].dataset.cm ?? "");
      return;
    }
    const moved = rows.move(screen, action);
    if (moved === "edge" && action === "down" && screen !== "player") {
      const bar = barNodes();
      if (!bar.length) return "edge";
      remembered.current[screen] = focused;
      setFocused((bar.find((node) => node.dataset.cm === "bar:play") ?? bar[0]).dataset.cm ?? "");
      return;
    }
    return moved;
  }, Layer.view + 1, ready);

  // The control map: L1/R1 tabs, L2/R2 the screen's ends, X Options, Y Search, Start the full player (or the Music menu),
  // the right stick scrolls. Search's own Y (the keyboard), the Library's list and the full player bind over these.
  const [sheet, setSheet] = useState<"item" | "musicMenu" | null>(null);
  const stick = useStickScrollHandler(viewport);
  useMeanings("screen", {
    tabs: (side) => go(ORDER[(Math.max(0, ORDER.indexOf(tab)) + (side < 0 ? ORDER.length - 1 : 1)) % ORDER.length]),
    listEnds: (side) => rows.end(screen, side < 0 ? -1 : 1),
    options: () => { setSheet("item"); },
    search: () => { go("search"); },
    more: () => { if (current) openMusicPlayer(); else setSheet("musicMenu"); },
    scroll: stick,
  }, Layer.view + 1, ready && !sheet);

  // X's sheet: the focused item's own rows, then the screen's (Library: order, Jump to letter; Search: Remove; the full
  // player: Up next's), then the full player and Home's Play from phone. Nothing to offer: a calm line instead.
  const focusedItem = items.get(focused);
  const sheetRows: SheetRow[] = sheet !== "item" ? [] : [
    ...episodeSheetRows(focused), // 2.5.0: a video episode's Watch in picture in picture comes first
    ...(onBar ? [] : itemRows(focusedItem, pins.get(focused)).filter((row) => screen !== "player" || (row.id !== "next" && row.id !== "queue"))),
    // 3.0.0 (L10): a Continue card's episode too, as on its row.
    ...(episodeMarkOf(focused) ? [{ id: "played", label: t("Played or not played"), icon: SHEET_ICONS.check, run: () => { toggleEpisodePlayed(focused); } }] : []),
    ...screenSheetRows(),
    ...(current && screen !== "player" ? [{ id: "full", label: t("Full player"), icon: SHEET_ICONS.note, chevron: true, run: () => openMusicPlayer() }] : []),
    ...(screen === "home" || screen === "player" ? [{ id: "phone", label: t("Play from phone"), icon: SHEET_ICONS.share, run: playFromPhone }] : []),
  ];
  const menuRows: SheetRow[] = [
    { id: "phone", label: t("Play from phone"), sub: t("Cast from YouTube Music on your phone"), icon: SHEET_ICONS.share, run: playFromPhone },
    ...(linked ? [{ id: "refresh", label: t("Refresh library"), sub: t("Reads every list again"), icon: SHEET_ICONS.refresh, run: () => { void refreshLibrary(); } }] : []),
  ];

  const plays = !!focusedItem && (focusedItem.kind === "song" || focusedItem.kind === "episode" || focusedItem.kind === "station" || focused.startsWith("dial:"));
  // 3.0.0 (L10): an episode's row or Continue card plays on A, so it says Play.
  const aLabel = onBar ? "Select" : !focusedItem ? (focused.startsWith("watch:") ? "Watch" : episodeMarkOf(focused) ? "Play" : "Select")
    : plays || focused.startsWith("fp:q:") ? "Play" : "Open";
  const hints: Hint[] = [
    ["a", aLabel],
    ["x", "Options"],
    ["y", "Search"],
    current && screen !== "player" ? ["menu", "Full player"] as Hint : ["menu", "More"] as Hint,
    [["lb", "rb"], screen === "player" ? "Previous / next" : "Tabs"],
    ...(screen !== "home" || onBar ? [["b", "Back"] as Hint] : []),
  ];
  useHints(hints, Layer.view + 1, ready);

  const focusContext = useMemo(() => ({ focused, focus, pins, items }), [focused, focus, pins, items]);
  const fullPlayer = top?.kind === "player";
  return <main ref={page} className={`aster-tab-page core-music14 core-music24${current && !fullPlayer ? " has-playerbar" : ""}${fullPlayer ? " is-player" : ""}`}
    aria-label={t("Music")} data-tab={tab}>
    {!fullPlayer && <nav className="cm-tabs" aria-label={t("Music sections")}>
      {TABS.map(([id, label]) => <button key={id} type="button" tabIndex={-1} className={`core-pill cm-tab${tab === id && !top ? " is-active" : ""}`}
        aria-current={tab === id ? "page" : undefined} onClick={() => go(id)}>{t(label)}</button>)}
    </nav>}
    <FocusContext.Provider value={focusContext}>
      <ScrollRootContext.Provider value={viewport}>
        <div className={`cm-scroll${screen === "library" ? " is-fixed" : ""}`} ref={viewport}>
          {top?.kind === "player" && <FullPlayer active={ready && !sheet} openSheet={() => setSheet("item")} back={() => { musicBack(); }} />}
          {top?.kind === "collection" && <CollectionPage key={top.item.key} item={top.item} active={ready && !sheet} />}
          {!top && tab === "home" && <MusicHome active={active} linked={linked} signIn={() => setAccount(true)} />}
          {!top && tab === "library" && <MusicLibrary filter={filter} setFilter={setFilter} linked={linked} active={ready && !sheet}
            openShow={(show) => { setOpenShow(show); setTab("podcasts"); }} />}
          {!top && tab === "podcasts" && <MusicPodcasts active={active} openShow={openShow} setOpenShow={(show) => setOpenShow(show)} />}
          {!top && tab === "search" && <MusicSearch active={ready && !sheet} exit={() => go("home")} podcasts={() => go("podcasts")}
            openShow={(show) => { setOpenShow(show); setTab("podcasts"); }} />}
        </div>
      </ScrollRootContext.Provider>
      {!fullPlayer && <PlayerBar active={active} />}
      <OptionsSheet open={sheet === "item"} context={t("Music")} title={focusedItem?.title}
        sections={[{ rows: sheetRows.length ? sheetRows : [{ id: "none", label: t("Nothing to change here"), disabled: true, run: () => "stay" as const }] }]}
        onClose={() => setSheet(null)} />
      <OptionsSheet open={sheet === "musicMenu"} context={t("Music")} title={t("Music")} sections={[{ rows: menuRows }]} onClose={() => setSheet(null)} />
    </FocusContext.Provider>
    {account && active && <MusicAccount provider="youtubeMusic" startPairing completion="stay"
      onConnected={() => { setAccount(false); void loadMusicCatalog(true, true); }} onClose={() => setAccount(false)} />}
  </main>;
}
