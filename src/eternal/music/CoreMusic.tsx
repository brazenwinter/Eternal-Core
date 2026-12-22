// The Music tab (Core 2.1.0, T20Music: YouTube Music's own layout, for a TV and a controller): tabs Home, Search,
// Library and Podcasts (L1/R1; Y goes to Search), the player bar at the foot (PlayerBar.tsx; down from the bottom of a
// page reaches it, Start opens the full player). One merged library (this PC, YouTube Music uploads, YouTube Music).
// A plays; X pins to Speed dial (on an episode: played or not); LT and RT change track. Aster mode keeps Aster's own
// music pages (AsterMusicSources.tsx). (1.4.0: T13Music, T14MusicPlayer; 2.0.0 had Search on Y only.)
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { MusicAccount } from "../../components/MusicAccount";
import { t } from "../../i18n";
import { Layer, navigationScrollBehavior, useInput } from "../../input";
import { skipTrack, useMusic } from "../../music";
import { useServiceLinks } from "../../serviceLinks";
import { toast } from "../../store";
import { youtubeMusicPlayer } from "../../youtubeMusic";
import { moveMusicFocus } from "../../views/musicProviderFocus";
import { loadMusicCatalog } from "./catalog";
import { MusicHome } from "./Home";
import { MusicLibrary, type LibraryFilter } from "./Library";
import { MusicPodcasts, toggleEpisodePlayed } from "./Podcasts";
import { MusicSearch } from "./Search";
import { PlayerBar } from "./PlayerBar";
import { openFullPlayer, useCoreMusic, usePlayerNow } from "./source";
import { isPinned, togglePin, type MusicRef, type PodcastShow } from "./state";
import { FocusContext } from "./ui";
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import "./core-music14.css";

type Tab = "home" | "library" | "podcasts" | "search";
const TABS: [Tab, string][] = [["home", "Home"], ["search", "Search"], ["library", "Library"], ["podcasts", "Podcasts"]];
// Core 2.1.0 (2.0.0 tour, "Search looks jarring, we can make it a full tab"): Search is a tab again, between Home and Library.
const ORDER: Tab[] = TABS.map(([id]) => id);
const BAR = "bar:";

function skip(direction: 1 | -1) {
  const local = useMusic.getState();
  if (local.playing && local.index >= 0) skipTrack(direction);
  else void youtubeMusicPlayer({ action: direction > 0 ? "next" : "previous" }).catch(() => undefined);
}

export function CoreMusic({ active, setHomeWaiting, selectedFolderId }: {
  active: boolean; setHomeWaiting: (waiting: boolean) => void; selectedFolderId?: string | null;
}) {
  const linked = useServiceLinks((links) => links.youtubeMusic);
  const signIn = useCoreMusic((state) => state.signIn);
  const [tab, setTab] = useState<Tab>("home");
  const [focused, setFocused] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("playlists");
  const now = usePlayerNow(active);
  const [openShow, setOpenShow] = useState<PodcastShow | null>(null);
  const [account, setAccount] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const pins = useMemo(() => new Map<string, MusicRef>(), []);
  const remembered = useRef<Partial<Record<Tab, string>>>({});

  useLayoutEffect(() => setHomeWaiting(false), [setHomeWaiting]);
  // A music folder opened from Home: its music is in the Library.
  useEffect(() => { if (selectedFolderId) { setTab("library"); setFilter("albums"); setFocused(""); } }, [selectedFolderId]);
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
    setTab("podcasts");
    setOpenShow(showRequest.show);
    setFocused("");
  }, [showRequest]);

  const page = useRef<HTMLElement>(null);
  /** Everything focusable: the page's own items, and the player bar's buttons (`bar` true) on their own. */
  const nodes = (bar = false) => Array.from((bar ? page.current : viewport.current)?.querySelectorAll<HTMLElement>(bar ? "[data-cm-bar]" : "[data-cm]") ?? [])
    .filter((node) => !node.matches(":disabled") && node.getAttribute("aria-disabled") !== "true");
  const onBar = focused.startsWith(BAR);
  const find = (key: string) => (key.startsWith(BAR) ? nodes(true) : nodes()).find((node) => node.dataset.cm === key);

  // Keep focus on something that exists: the remembered key, the tab's natural first stop, or the first.
  useEffect(() => {
    if (!active || account) return;
    if (onBar && nodes(true).some((node) => node.dataset.cm === focused)) return;
    const list = nodes();
    if (!list.length || list.some((node) => node.dataset.cm === focused)) return;
    const prefer = (test: (key: string) => boolean) => list.find((node) => test(node.dataset.cm ?? ""));
    const next = (tab === "search" ? prefer((key) => key.startsWith("r:")) : undefined)
      ?? prefer((key) => key === remembered.current[tab])
      ?? (tab === "home" ? prefer((key) => key.startsWith("dial:")) ?? prefer((key) => key.startsWith("pick:")) : undefined)
      ?? (tab === "search" ? prefer((key) => key === "search:field") : undefined)
      ?? (tab === "library" ? prefer((key) => key.startsWith("filter:")) : undefined)
      ?? list[0];
    setFocused(next.dataset.cm ?? "");
  });
  useEffect(() => {
    if (!active || !focused) return;
    const node = find(focused);
    if (!node) return;
    if (!node.matches("input")) node.focus({ preventScroll: true });
    if (focused.startsWith(BAR)) return;
    remembered.current[tab] = focused;
    node.scrollIntoView({ block: "nearest", inline: "nearest", behavior: navigationScrollBehavior(matchMedia("(prefers-reduced-motion: reduce)").matches) });
  }, [focused, active]); // eslint-disable-line react-hooks/exhaustive-deps

  function go(next: Tab) {
    if (next === tab) return;
    pins.clear();
    setTab(next);
    setFocused("");
    viewport.current?.scrollTo({ top: 0, behavior: "instant" });
  }

  useInput((action, repeat) => {
    if (action === "b") {
      if (onBar) { setFocused(remembered.current[tab] ?? ""); return; }
      if (openShow) { setOpenShow(null); setFocused(""); return; }
      if (tab !== "home") { go("home"); return; }
      return false;
    }
    const bar = nodes(true);
    const list = onBar ? bar : nodes();
    const current = list.find((node) => node.dataset.cm === focused) ?? list[0];
    if (action === "a") {
      if (!current || repeat) return current ? "silent" : "edge";
      current.click();
      return;
    }
    if (action !== "up" && action !== "down" && action !== "left" && action !== "right") return false;
    if (onBar) {
      // The bar: left and right along its buttons, up back to where you were on the page.
      if (action === "up") { setFocused(remembered.current[tab] ?? ""); return; }
      if (action === "down") return "edge";
      const index = bar.findIndex((node) => node.dataset.cm === focused) + (action === "left" ? -1 : 1);
      if (index < 0 || index >= bar.length) return "edge";
      setFocused(bar[index].dataset.cm ?? "");
      return;
    }
    const moved = moveMusicFocus(list, current, action, null, viewport.current, (node) => setFocused(node.dataset.cm ?? ""));
    if (moved === "edge" && action === "down" && bar.length) {
      setFocused((bar.find((node) => node.dataset.cm === "bar:play") ?? bar[0]).dataset.cm ?? "");
      return;
    }
    return moved;
  }, Layer.view + 1, active && !account);

  // Core 2.3.0 (the controls map): L1/R1 tabs, L2/R2 the list's top and end, X this item's Options (pin, played, the
  // track before or after), Y search, Start the full player. The search tab's own keys stay with MusicSearch.
  const [sheet, setSheet] = useState(false);
  const toEnd = (side: number) => {
    const list = nodes();
    const node = side < 0 ? list[0] : list[list.length - 1];
    if (!node) return "edge" as const;
    setFocused(node.dataset.cm ?? "");
  };
  useMeanings("screen", {
    tabs: (side) => go(ORDER[(Math.max(0, ORDER.indexOf(tab)) + (side < 0 ? ORDER.length - 1 : 1)) % ORDER.length]),
    listEnds: (side) => toEnd(side),
    options: () => { if (tab === "search") return false; if (onBar || !sheetRows.length) return "silent"; setSheet(true); },
    search: () => { if (tab === "search") return false; go("search"); },
    more: () => { if (!now || (tab === "search" && (focused.startsWith("recent:") || focused.startsWith("pick:")))) return false; openFullPlayer(now); },
  }, Layer.view + 1, active && !account && !sheet);
  const pin = pins.get(focused);
  const sheetRows: SheetRow[] = [
    ...(pin ? [{ id: "pin", label: isPinned(pin.key) ? t("Take off Speed dial") : t("Pin to Speed dial"), icon: SHEET_ICONS.pin, run: () => {
      const done = togglePin(pin);
      toast(done === "full" ? t("Speed dial is full. Unpin something first.") : done === "pinned" ? t("Pinned to Speed dial") : t("Taken off Speed dial"), "info");
    } }] : []),
    ...(focused.startsWith("ep:") ? [{ id: "played", label: t("Played or not played"), icon: SHEET_ICONS.check, run: () => { toggleEpisodePlayed(focused); } }] : []),
    ...(now ? [
      { id: "prev", label: t("Previous track"), icon: SHEET_ICONS.undo, run: () => { skip(-1); return "stay" as const; } },
      { id: "next", label: t("Next track"), icon: SHEET_ICONS.play, run: () => { skip(1); return "stay" as const; } },
      { id: "full", label: t("Full player"), icon: SHEET_ICONS.note, chevron: true, run: () => openFullPlayer(now) },
    ] : []),
  ];

  const removable = tab === "search" && (focused.startsWith("recent:") || focused.startsWith("pick:"));
  const hints: Hint[] = [
    ["a", onBar ? "Select" : focused.startsWith("watch:") ? "Watch"
      : (tab === "search" && !focused.startsWith("r:") && !focused.startsWith("pick:")) || focused.startsWith("r:mood:") ? "Open" : "Play"],
    // 2.3.0: Search's X no longer asks by voice (it never listened); elsewhere X is this item's Options.
    ...(tab !== "search" && !onBar && sheetRows.length ? [["x", "Options"] as Hint] : []),
    ...(tab === "search" ? [["y", "Keyboard"] as Hint] : [["y", "Search"] as Hint]),
    ...(removable ? [["menu", "Remove"] as Hint] : now ? [["menu", "Full player"] as Hint] : []),
    [["lb", "rb"], "Tabs"],
    ...(tab !== "home" || openShow || onBar ? [["b", "Back"] as Hint] : []),
  ];
  useHints(hints, Layer.view + 1, active && !account);

  const focusContext = useMemo(() => ({ focused, focus: setFocused, pins }), [focused, pins]);
  return <main ref={page} className={`aster-tab-page core-music14${now ? " has-playerbar" : ""}`} aria-label={t("Music")} data-tab={tab}>
    <nav className="cm-tabs" aria-label={t("Music sections")}>
      {TABS.map(([id, label]) => <button key={id} type="button" tabIndex={-1} className={`core-pill cm-tab${tab === id ? " is-active" : ""}`}
        aria-current={tab === id ? "page" : undefined} onClick={() => go(id)}>{t(label)}</button>)}
    </nav>
    <FocusContext.Provider value={focusContext}>
      <div className="cm-scroll" ref={viewport}>
        {tab === "home" && <MusicHome active={active} linked={linked} signIn={() => setAccount(true)} />}
        {tab === "library" && <MusicLibrary filter={filter} setFilter={setFilter} linked={linked} active={active}
          openShow={(show) => { setOpenShow(show); setTab("podcasts"); setFocused(""); }} />}
        {tab === "podcasts" && <MusicPodcasts active={active} openShow={openShow} setOpenShow={(show) => { setOpenShow(show); setFocused(""); }} />}
        {tab === "search" && <MusicSearch active={active && !account} exit={() => go("home")} podcasts={() => go("podcasts")}
          openShow={(show) => { setOpenShow(show); setTab("podcasts"); setFocused(""); }} />}
      </div>
      <PlayerBar active={active} />
      <OptionsSheet open={sheet} context={t("Music")} sections={[{ rows: sheetRows }]} onClose={() => setSheet(false)} />
    </FocusContext.Provider>
    {account && active && <MusicAccount provider="youtubeMusic" startPairing completion="stay"
      onConnected={() => { setAccount(false); void loadMusicCatalog(true, true); }} onClose={() => setAccount(false)} />}
  </main>;
}
