// The Music tab in Core 1.4.0 (T13Music, T13MusicLibrary, T14MusicPlayer, T14MusicSearch): tabs Home, Library
// and Podcasts, with Search on Y (2.0.0: on Y only, no tab). One merged library (this PC, YouTube Music uploads, YouTube Music), Speed dial,
// podcasts. LB and RB change tab; A plays; X pins to Speed dial (on an episode: played or not); LT and RT change
// track. Aster mode keeps Aster's own music pages (AsterMusicSources.tsx).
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
import { useCoreMusic } from "./source";
import { togglePin, type MusicRef, type PodcastShow } from "./state";
import { FocusContext } from "./ui";
import "./core-music14.css";

type Tab = "home" | "library" | "podcasts" | "search";
const TABS: [Tab, string][] = [["home", "Home"], ["library", "Library"], ["podcasts", "Podcasts"]];
// Core 2.0.0 (tour 1.4.0): Search is on Y only: no tab of its own, and LB/RB never land on it.
const ORDER: Tab[] = ["home", "library", "podcasts"];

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
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [openShow, setOpenShow] = useState<PodcastShow | null>(null);
  const [account, setAccount] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const pins = useMemo(() => new Map<string, MusicRef>(), []);
  const remembered = useRef<Partial<Record<Tab, string>>>({});
  const lastTab = useRef<Tab>("home");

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
  // Speed dial asked for a podcast's page (2.0.0).
  const showRequest = useCoreMusic((state) => state.show);
  useEffect(() => {
    if (!showRequest) return;
    useCoreMusic.setState({ show: undefined });
    setTab("podcasts");
    setOpenShow(showRequest.show);
    setFocused("");
  }, [showRequest]);

  const nodes = () => Array.from(viewport.current?.querySelectorAll<HTMLElement>("[data-cm]") ?? [])
    .filter((node) => !node.matches(":disabled") && node.getAttribute("aria-disabled") !== "true");
  const find = (key: string) => nodes().find((node) => node.dataset.cm === key);

  // Keep focus on something that exists: the remembered key, the tab's natural first stop, or the first.
  useEffect(() => {
    if (!active || account) return;
    const list = nodes();
    if (!list.length || list.some((node) => node.dataset.cm === focused)) return;
    const prefer = (test: (key: string) => boolean) => list.find((node) => test(node.dataset.cm ?? ""));
    const next = (tab === "search" ? prefer((key) => key.startsWith("r:")) : undefined)
      ?? prefer((key) => key === remembered.current[tab])
      ?? (tab === "home" ? prefer((key) => key === "player:play") : undefined)
      ?? (tab === "search" ? prefer((key) => key.startsWith("cat:")) : undefined)
      ?? (tab === "library" ? prefer((key) => key.startsWith("filter:")) : undefined)
      ?? list[0];
    setFocused(next.dataset.cm ?? "");
  });
  useEffect(() => {
    if (!active || !focused) return;
    remembered.current[tab] = focused;
    const node = find(focused);
    if (!node) return;
    if (!node.matches("input")) node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest", inline: "nearest", behavior: navigationScrollBehavior(matchMedia("(prefers-reduced-motion: reduce)").matches) });
  }, [focused, active]); // eslint-disable-line react-hooks/exhaustive-deps

  function go(next: Tab) {
    if (next === tab) return;
    if (next === "search") lastTab.current = tab;
    pins.clear();
    setTab(next);
    setFocused("");
    viewport.current?.scrollTo({ top: 0, behavior: "instant" });
  }

  useInput((action, repeat) => {
    if (action === "lb" || action === "rb") {
      const from = tab === "search" ? lastTab.current : tab;
      if (!repeat) go(ORDER[(Math.max(0, ORDER.indexOf(from)) + (action === "lb" ? ORDER.length - 1 : 1)) % ORDER.length]);
      return;
    }
    if (action === "lt" || action === "rt") { if (!repeat) skip(action === "rt" ? 1 : -1); return; }
    if (action === "y") { if (!repeat) go("search"); return; }
    if (action === "x") {
      if (repeat) return "silent";
      const pin = pins.get(focused);
      if (pin) {
        const done = togglePin(pin);
        toast(done === "full" ? t("Speed dial is full. Unpin something first.") : done === "pinned" ? t("Pinned to Speed dial") : t("Taken off Speed dial"), "info");
        return;
      }
      return toggleEpisodePlayed(focused) ? undefined : "silent";
    }
    if (action === "b") {
      if (openShow) { setOpenShow(null); setFocused(""); return; }
      if (tab !== "home") { go("home"); return; }
      return false;
    }
    const list = nodes();
    const current = list.find((node) => node.dataset.cm === focused) ?? list[0];
    if (action === "a") {
      if (!current || repeat) return current ? "silent" : "edge";
      current.click();
      return;
    }
    if (action !== "up" && action !== "down" && action !== "left" && action !== "right") return false;
    return moveMusicFocus(list, current, action, null, viewport.current, (node) => setFocused(node.dataset.cm ?? ""));
  }, Layer.view + 1, active && !account);

  const onEpisode = focused.startsWith("ep:");
  const hints: Hint[] = [
    ["a", tab === "search" ? "Open" : "Play"],
    ...(tab === "search" ? [] : pins.has(focused) ? [["x", "Pin to speed dial"] as Hint] : onEpisode ? [["x", "Played"] as Hint] : []),
    ...(tab === "search" ? [["y", "Keyboard"] as Hint, ["x", "Voice"] as Hint] : [["y", "Search"] as Hint]),
    ...(tab === "search" && focused.startsWith("recent:") ? [["menu", "Remove"] as Hint] : []),
    [["lb", "rb"], "Tabs"],
    ...(tab !== "home" || openShow ? [["b", "Back"] as Hint] : []),
  ];
  useHints(hints, Layer.view + 1, active && !account);

  const focusContext = useMemo(() => ({ focused, focus: setFocused, pins }), [focused, pins]);
  return <main className="aster-tab-page core-music14" aria-label={t("Music")} data-tab={tab}>
    <nav className="cm-tabs" aria-label={t("Music sections")}>
      {TABS.map(([id, label]) => <button key={id} type="button" tabIndex={-1} className={`core-pill cm-tab${(tab === "search" ? lastTab.current : tab) === id ? " is-active" : ""}`}
        aria-current={tab === id ? "page" : undefined} onClick={() => go(id)}>{t(label)}</button>)}
    </nav>
    <FocusContext.Provider value={focusContext}>
      <div className="cm-scroll" ref={viewport}>
        {tab === "home" && <MusicHome active={active} linked={linked} signIn={() => setAccount(true)} />}
        {tab === "library" && <MusicLibrary filter={filter} setFilter={setFilter} linked={linked} />}
        {tab === "podcasts" && <MusicPodcasts active={active} openShow={openShow} setOpenShow={(show) => { setOpenShow(show); setFocused(""); }} />}
        {tab === "search" && <MusicSearch active={active && !account} exit={() => go(lastTab.current === "search" ? "home" : lastTab.current)}
          openShow={(show) => { setOpenShow(show); setTab("podcasts"); setFocused(""); }} />}
      </div>
    </FocusContext.Provider>
    {account && active && <MusicAccount provider="youtubeMusic" startPairing completion="stay"
      onConnected={() => { setAccount(false); void loadMusicCatalog(true, true); }} onClose={() => setAccount(false)} />}
  </main>;
}
