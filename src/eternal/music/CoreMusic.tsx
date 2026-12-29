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
import { OptionsSheet, SHEET_ICONS, type SheetRow, type SheetSection } from "../ui/OptionsSheet";
import { api } from "../../api";
import { toast } from "../../store";
import { core } from "../coreApi";
import qrcode from "qrcode-generator";
import { collectionSections, queueSection, songSections, type SongSheetNext } from "./songSheet"; // 3.1.0 (U2)
import { shareAddress } from "./songRows";
import { useSongExtras } from "./source";
import { useSleepTimer } from "./sleepTimer";
import { videoIdOf } from "./item";
import "./core-music31.css";
import { loadMusicCatalog } from "./catalog";
import { keepOnFocusLine, useRowFocus } from "./focus/useRowFocus";
import { FullPlayer } from "./FullPlayer";
import { MusicHome, playFromPhone } from "./Home";
import type { MusicItem } from "./item";
import { MusicLibrary, resetLibraryOrder, type LibraryFilter } from "./LibraryScreen";
import { prefetch, refreshLibrary } from "./library";
import { musicBack, openMusicPlayer, useMusicNav } from "./nav";
import { CollectionPage } from "./Pages";
import { usePlayer } from "./player";
import { PlayerBar } from "./PlayerBar";
import { episodeMarkOf, episodeSheetRows, MusicPodcasts, toggleEpisodePlayed } from "./Podcasts";
import { screenSheetRows } from "./screenOptions";
import { MusicSearch, resetSearchScreen } from "./Search";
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
    // Core 3.4.0 (code check N1213): the full player opens with its Up next panel closed, so a remembered Up next row
    // (hidden and inert then) isn't taken back; it starts on Play as it places itself.
    const kept = remembered.current[screen];
    const back = screen === "player" && kept?.startsWith("fp:q:") ? undefined : kept;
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
    if (next !== tab) { resetSearchScreen(); resetLibraryOrder(); }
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
  /** Down past a screen's end: focus goes to the player bar (false when there is none). */
  function toBar() {
    const bar = barNodes();
    if (!bar.length) return false;
    remembered.current[screen] = focused;
    setFocused((bar.find((node) => node.dataset.cm === "bar:play") ?? bar[0]).dataset.cm ?? "");
    return true;
  }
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
    if (moved === "edge" && action === "down" && screen !== "player") return toBar() ? undefined : "edge";
    return moved;
  }, Layer.view + 1, ready);

  // The control map: L1/R1 tabs, L2/R2 the screen's ends, X Options, Y Search, Start the full player (or the Music menu),
  // the right stick scrolls. Search's own Y (the keyboard), the Library's list and the full player bind over these.
  const [sheet, setSheet] = useState<"item" | "musicMenu" | SongSheetNext | null>(null);
  // Core 3.4.0 (code check N1220): an Options sheet closes when Music leaves the front, so it can't hold the controller.
  useEffect(() => { if (!active) setSheet(null); }, [active]);
  const stick = useStickScrollHandler(viewport);
  useMeanings("screen", {
    tabs: (side) => go(ORDER[(Math.max(0, ORDER.indexOf(tab)) + (side < 0 ? ORDER.length - 1 : 1)) % ORDER.length]),
    listEnds: (side) => rows.end(screen, side < 0 ? -1 : 1),
    options: () => { setSheet("item"); },
    search: () => { go("search"); },
    more: () => { if (current) openMusicPlayer(); else setSheet("musicMenu"); },
    scroll: stick,
  }, Layer.view + 1, ready && !sheet);

  // X's sheet. 3.1.0 (U2, "All options menus across music are mostly empty"; board Tour30Music): a song (the one playing
  // on the full player or the bar, an Up next song, a song in any list) has its 13 rows in three groups (songSheet.tsx),
  // a list's song Play next and Add to queue before them; an album, artist or playlist its own; then the screen's rows
  // (Library: order, Jump to letter; Search: Remove; the full player: Up next's), then the full player and Play from
  // phone. Rows that can't work are dimmed with why. Nothing at all to offer: a calm line instead.
  const focusedItem = items.get(focused);
  const onPlayerButton = screen === "player" && !focused.startsWith("fp:q:");
  const isSong = (item: MusicItem | undefined | null): item is MusicItem => !!item && (item.kind === "song" || item.kind === "episode");
  const subject: MusicItem | null = onBar || onPlayerButton ? current : isSong(focusedItem) ? focusedItem : null;
  const playingIt = !!subject && !!current && subject.key === current.key && (onBar || onPlayerButton);
  const sheetOpen = sheet !== null && sheet !== "musicMenu";
  const extras = useSongExtras(sheetOpen && subject ? videoIdOf(subject) : null, sheetOpen && !!subject);
  useSleepTimer((state) => state.step); // the Sleep timer row shows its value as it changes
  // The song or collection the second sheets (Add to playlist, Credits, Share to phone) are about, kept as they open.
  const [about, setAbout] = useState<MusicItem | null>(null);
  const openNext = (next: SongSheetNext) => { setAbout(subject ?? focusedItem ?? null); setSheet(next); };
  const pageRows = screenSheetRows();
  const tailRows: SheetRow[] = [
    ...(current && screen !== "player" ? [{ id: "full", label: t("Full player"), icon: SHEET_ICONS.note, chevron: true, run: () => openMusicPlayer() }] : []),
    ...(screen === "home" || screen === "player" ? [{ id: "phone", label: t("Play from phone"), icon: SHEET_ICONS.share, run: playFromPhone }] : []),
  ];
  const sheetSections: SheetSection[] = sheet !== "item" ? [] : [
    { rows: episodeSheetRows(focused) }, // 2.5.0: a video episode's Watch in picture in picture comes first
    ...(subject ? [
      ...(!onBar && !onPlayerButton && screen !== "player" ? [queueSection(subject)] : []),
      ...songSections(subject, subject.source === "ytm" ? extras : null, playingIt && current ? { position: current.position } : null, openNext),
    ] : focusedItem && !onBar ? collectionSections(focusedItem, openNext, pins.get(focused)) : []),
    // 3.0.0 (L10): a Continue card's episode too, as on its row.
    { rows: episodeMarkOf(focused) ? [{ id: "played", label: t("Played or not played"), icon: SHEET_ICONS.check, run: () => { toggleEpisodePlayed(focused); } }] : [] },
    { title: pageRows.length ? (screen === "player" ? t("Up next") : t("This page")) : undefined, rows: pageRows },
    { rows: tailRows },
  ].filter((section) => section.rows.length);
  const sheetRowCount = sheetSections.reduce((sum, section) => sum + section.rows.length, 0);
  // One line per opening: how many rows the sheet had, so "mostly empty" can be checked in the log.
  useEffect(() => {
    if (sheet !== "item") return;
    api.log("info", `[core:music] options: ${screen.split(":")[0]}${subject ? " song" : focusedItem ? ` ${focusedItem.kind}` : ""} ${sheetRowCount} rows`);
  }, [sheet]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3.1.0 (U2): the second sheets. Add to playlist lists your playlists (YouTube Music's own Save to playlist list);
  // Credits lists the song's credits; Share to phone shows a QR code of the song's (or list's) YouTube Music page.
  const [playlists, setPlaylists] = useState<{ state: "loading" | "ready" | "error"; lists: { id: string; title: string; has: boolean }[] }>({ state: "loading", lists: [] });
  const [credits, setCredits] = useState<{ state: "loading" | "ready" | "error"; lines: string[] }>({ state: "loading", lines: [] });
  const aboutId = about ? videoIdOf(about) : null;
  useEffect(() => {
    if (sheet !== "playlists" || !aboutId) return;
    let live = true;
    setPlaylists({ state: "loading", lists: [] });
    void core<{ signedIn: boolean; lists: { id: string; title: string; has: boolean }[] } | null>("ytm_playlists", { id: aboutId })
      .then((answer) => { if (live) setPlaylists({ state: answer?.signedIn === false ? "error" : "ready", lists: answer?.lists ?? [] }); },
        () => { if (live) setPlaylists({ state: "error", lists: [] }); });
    return () => { live = false; };
  }, [sheet, aboutId]);
  useEffect(() => {
    if (sheet !== "credits" || !aboutId) return;
    let live = true;
    setCredits({ state: "loading", lines: [] });
    void core<{ lines: string[] } | null>("ytm_credits", { id: aboutId })
      .then((answer) => { if (live) setCredits({ state: "ready", lines: answer?.lines ?? [] }); }, () => { if (live) setCredits({ state: "error", lines: [] }); });
    return () => { live = false; };
  }, [sheet, aboutId]);
  const addTo = (list: { id: string; title: string }) => {
    if (!aboutId) return;
    void core<boolean>("ytm_add_to_playlist", { id: aboutId, playlistId: list.id }).then(
      (done) => toast(done ? t("Added to {list}", { list: list.title }) : t("YouTube Music didn't say yes to that. Check {list} in a moment.", { list: list.title }), done ? "info" : "warn"),
      () => toast(t("That didn't reach YouTube Music. Try again in a moment."), "warn"));
  };
  const playlistRows: SheetRow[] = playlists.state === "loading" ? [{ id: "wait", label: t("Reading your playlists…"), disabled: true, run: () => "stay" as const }]
    : playlists.state === "error" ? [{ id: "none", label: t("Your playlists didn't come through"), sub: t("Signed in to YouTube Music? Try again in a moment."), disabled: true, run: () => "stay" as const }]
    : playlists.lists.length ? playlists.lists.map((list) => ({ id: `pl:${list.id}`, label: list.title, icon: SHEET_ICONS.list, disabled: list.has,
      value: list.has ? t("Already in it") : undefined, run: () => { addTo(list); setSheet(null); return "stay" as const; } }))
    : [{ id: "none", label: t("No playlists yet"), sub: t("Make one in YouTube Music and it shows here."), disabled: true, run: () => "stay" as const }];
  const creditRows: SheetRow[] = credits.state === "loading" ? [{ id: "wait", label: t("Reading the credits…"), disabled: true, run: () => "stay" as const }]
    : credits.lines.length ? credits.lines.map((line, index) => ({ id: `c:${index}`, label: line, run: () => "stay" as const }))
    : [{ id: "none", label: credits.state === "error" ? t("The credits didn't come through") : t("YouTube Music lists no credits for this one"), disabled: true, run: () => "stay" as const }];
  const shareUrl = about ? shareAddress(about) : null;
  const shareImage = useMemo(() => {
    if (!shareUrl) return null;
    const code = qrcode(0, "M");
    code.addData(shareUrl);
    code.make();
    return code.createDataURL(6, 12);
  }, [shareUrl]);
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
          {!top && tab === "library" && <MusicLibrary filter={filter} setFilter={setFilter} linked={linked} active={ready && !sheet} toBar={toBar}
            openShow={(show) => { setOpenShow(show); setTab("podcasts"); }} />}
          {!top && tab === "podcasts" && <MusicPodcasts active={active} openShow={openShow} setOpenShow={(show) => setOpenShow(show)} />}
          {!top && tab === "search" && <MusicSearch active={ready && !sheet} exit={() => go("home")} podcasts={() => go("podcasts")}
            openShow={(show) => { setOpenShow(show); setTab("podcasts"); }} />}
        </div>
      </ScrollRootContext.Provider>
      {!fullPlayer && <PlayerBar active={active} />}
      <OptionsSheet open={sheet === "item"} context={sheetRowCount ? t("Options · {n}", { n: String(sheetRowCount) }) : t("Music")} title={subject?.title ?? focusedItem?.title}
        sections={sheetSections.length ? sheetSections : [{ rows: [{ id: "none", label: t("Nothing to change here"), disabled: true, run: () => "stay" as const }] }]}
        onClose={() => setSheet(null)} />
      <OptionsSheet open={sheet === "playlists"} context={about?.title} title={t("Add to playlist")} sections={[{ rows: playlistRows }]} onClose={() => setSheet("item")} />
      <OptionsSheet open={sheet === "credits"} context={about?.title} title={t("Credits")} sections={[{ rows: creditRows }]} onClose={() => setSheet("item")} />
      <OptionsSheet open={sheet === "share"} onClose={() => setSheet("item")} context={about?.title} title={t("Share to phone")}
        lead={<div className="cm-share">{shareImage ? <img src={shareImage} alt="" /> : null}
          <p>{shareUrl ? t("Scan it with your phone's camera to open it in YouTube Music.") : t("This one has no page to share.")}</p></div>}
        sections={[{ rows: [{ id: "done", label: t("Done"), icon: SHEET_ICONS.check, run: () => { setSheet("item"); return "stay" as const; } }] }]} />
      <OptionsSheet open={sheet === "musicMenu"} context={t("Music")} title={t("Music")} sections={[{ rows: menuRows }]} onClose={() => setSheet(null)} />
    </FocusContext.Provider>
    {account && active && <MusicAccount provider="youtubeMusic" startPairing completion="stay"
      onConnected={() => { setAccount(false); void loadMusicCatalog(true, true); }} onClose={() => setAccount(false)} />}
  </main>;
}
