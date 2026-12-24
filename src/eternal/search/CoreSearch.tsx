// One search for everything (Core 1.4.0, board T14Search). Y opens it from any screen: games (your library,
// emulated, RomM, Game Pass), apps, the stores, your music, films and series, Settings and a line from Jarvis,
// grouped with a count on each group (L1 and R1 step through them; All shows the best of each). Hold Y to talk:
// Windows' own speech recognition hears it and the words become the search. Aster mode keeps Aster's search
// (src/components/Search.tsx wraps both).
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AsterSearchField } from "../../components/AsterSearchField";
import { Glyph } from "../../components/Glyph";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { InlineKeyboard } from "../../components/InlineKeyboard";
import { t } from "../../i18n";
import { coreActionHeld, Layer, useInput } from "../../input";
import { startTrack } from "../../music";
import { openAsterSettings, type SettingsCategory as AsterCategory } from "../../settingsRoute";
import { isGame, launch, openGameDetails, openGameMenu, useStore } from "../../store";
import type { Game } from "../../types";
import { megabytes, SourceDownloadCard, sourceHitDetail, sourceHitIcon, useSourceSearch, useSources, type SourceEntry } from "../emulation/sources";
import { JarvisCore } from "../jarvis/marks";
import { recentlyPlayed, recentSearches, rememberSearch } from "../search";
import { useReducedMotionSetting } from "../shell/marks";
import { jarvisAnswer, type JarvisAnswer } from "./jarvis";
import { takeSearchFirst } from "../controls/state"; // 2.3.0 (controls)
import { searchPlaceholder } from "./placeholder"; // 2.4.0
import { GROUPS, localGames, music, settings, storeGames, watch, type Found, type GroupId } from "./sources";
import { cancelListening, startListening, stopListening, useVoice } from "./voice";
import "./core-search.css";
import { SEC } from "../look/motion";
import { isTool } from "../utilities";
import { libraryChips, playedAgo, suggestedSearches, type EmptyGame } from "./emptyRules"; // 3.2.0 (S1)

type Zone = "keys" | "bar" | "chips" | "results";
const HOLD_MS = 600; // Core 2.3.0: the controls map's one hold length (map.ts HOLD_MS)

/** The answers that arrive later (the stores, Cinemeta, your music), kept with the words they answer. */
function useLater(query: string, open: boolean, load: (query: string) => Promise<Found[]>, wait: number) {
  const [state, setState] = useState<{ for: string; found: Found[]; busy: boolean }>({ for: "", found: [], busy: false });
  useEffect(() => {
    const text = query.trim();
    if (!open || text.length < 2) { setState({ for: "", found: [], busy: false }); return; }
    let live = true;
    setState((current) => ({ ...current, busy: true }));
    const timer = window.setTimeout(() => void load(text).then((found) => { if (live) setState({ for: text, found, busy: false }); },
      () => { if (live) setState({ for: text, found: [], busy: false }); }), wait);
    return () => { live = false; window.clearTimeout(timer); };
  }, [query, open]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

const art = (game: Game) => game.art.hero.length ? game.art.hero : game.art.cover;
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();

function Icon({ group }: { group: GroupId }) {
  const paths: Record<string, ReactNode> = {
    apps: <><rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" /></>,
    store: <><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1.5" /></>,
    music: <><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></>,
    watch: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></>,
    games: <><rect x="2" y="7" width="20" height="11" rx="5" /><path d="M7 11v3M5.5 12.5h3M16 12h.01M18 14h.01" /></>,
    sources: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[group] ?? paths.games}</svg>;
}

/** The name a result shows, whatever its group. */
const titleOf = (found: Found) => found.group === "music" ? found.title : found.group === "watch" ? found.meta.name : found.group === "settings" ? found.label
  : found.group === "sources" ? found.entry.name : found.game.name;

function Row({ found, focused, onPick }: { found: Found; focused: boolean; onPick: () => void }) {
  const title = titleOf(found);
  const picture = found.group === "music" ? found.art : found.group === "watch" ? found.meta.poster : found.group === "settings" || found.group === "sources" ? null
    : found.game.art.icon[0] ?? found.game.art.cover[0];
  const value = (found.group === "store" && found.owned && t("Owned")) || (found.group === "store" && found.game.price) || (found.group === "sources" && found.entry.size != null && megabytes(found.entry.size)) || "";
  const icon = found.group === "sources" ? sourceHitIcon(found.entry) : <Icon group={found.group} />;
  return <button type="button" data-sk={found.key} className={`core-sr${focused ? " is-focused" : ""}`} onClick={onPick}>
    <span className="core-sr-art">{picture ? <Img srcs={[picture]} lazy fallback={icon} /> : icon}</span>
    <span className="core-sr-text"><span className="core-sr-title">{title}</span><span className="core-sr-sub">{found.detail}</span></span>
    {value && <span className={`core-sr-value${found.group === "store" && found.owned ? " is-owned" : ""}`}>{value}</span>}
  </button>;
}

function Tile({ found, focused, onPick, big }: { found: Extract<Found, { game: Game }>; focused: boolean; onPick: () => void; big?: boolean }) {
  return <button type="button" data-sk={found.key} className={`core-gt${big ? " is-big" : ""}${focused ? " is-focused" : ""}`} onClick={onPick}>
    <Img srcs={art(found.game)} lazy className="core-gt-img" fallback={<span className="core-gt-initials">{initials(found.game.name)}</span>} />
    <span className="core-gt-badge">{found.group === "store" && found.owned ? t("Owned") : found.detail}</span>
    <span className="core-gt-name">{found.game.name}</span>
  </button>;
}

function Head({ group, count, note, all }: { group: string; count: number; note?: string; all?: boolean }) {
  return <div className="core-sg-head"><span className="core-sg-name">{t(group)}</span><span className="core-cnt">{count}</span>
    {note && <span className="core-sg-note">{note}</span>}{all && <span className="core-sg-all">{t("See all")} ›</span>}</div>;
}

export function CoreSearch() {
  const open = useStore((s) => s.overlay === "search");
  const games = useStore((s) => s.games);
  const [query, setQuery] = useState("");
  const [zone, setZone] = useState<Zone>("keys");
  const [barAt, setBarAt] = useState<0 | 1>(0);
  const [group, setGroup] = useState<GroupId | "all">("all");
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [chipAt, setChipAt] = useState(0);
  const [placeholder, setPlaceholder] = useState("Search");
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const voice = useVoice();
  const reduced = useReducedMotionSetting();
  const holdFrom = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!open) { cancelListening(); return; }
    if (useStore.getState().resumeSearch) { useStore.setState({ resumeSearch: false }); return; }
    setQuery(""); setZone("keys"); setGroup(takeSearchFirst()); setPlaceholder(searchPlaceholder(useStore.getState().view)); setFocusKey(null); setPicked(null); // 2.3.0: the screen's own results first
    // Y held from the screen behind: talk.
    holdFrom.current = performance.now();
  }, [open]);

  const local = useMemo(() => localGames(query), [query, games]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = useMemo(() => settings(query), [query]);
  const store = useLater(query, open, storeGames, 350);
  const watching = useLater(query, open, watch, 450);
  const songs = useLater(query, open, music, 250);
  // Core 1.4.0: files on his own sources (Settings › Emulation › My sources), only when he has added some.
  const hasSources = useSourceSearch(query, open);
  const hits = useSources((state) => state.hits);
  const fromSources = useMemo(() => hasSources && query.trim().length >= 2 ? hits.map((entry): Found =>
    ({ group: "sources", key: `source:${entry.source}:${entry.path}`, entry, detail: sourceHitDetail(entry) })) : [], [hasSources, hits, query]);
  const [picked, setPicked] = useState<SourceEntry | null>(null);
  const groups = useMemo(() => hasSources ? GROUPS : GROUPS.filter((entry) => entry.id !== "sources"), [hasSources]);
  const lists: Record<GroupId, Found[]> = { games: local.games, apps: local.apps, store: store.found, music: songs.found, watch: watching.found,
    settings: found, sources: fromSources, jarvis: [] };
  const total = Object.values(lists).reduce((sum, list) => sum + list.length, 0);
  const answer: JarvisAnswer | null = useMemo(() => jarvisAnswer(query, local.games.flatMap((f) => "game" in f ? [f.game] : []), total), [query, local, total]);
  const counts: Record<string, number> = { all: total + (answer ? 1 : 0), jarvis: answer ? 1 : 0,
    ...Object.fromEntries(Object.entries(lists).map(([id, list]) => [id, list.length])) };
  counts.jarvis = answer ? 1 : 0;
  const busy = store.busy || watching.busy || songs.busy;
  const top: Found | undefined = local.games[0] ?? local.apps[0] ?? store.found[0] ?? watching.found[0] ?? songs.found[0];
  const empty = !query.trim();
  const recents = empty ? recentSearches() : [];
  const played = useMemo(() => empty ? recentlyPlayed(games).slice(0, 6).map((game): Found => ({ group: "games", key: `recent:${game.id}`, game, detail: t("Recently played") })) : [], [empty, games]);
  // 3.2.0 (S1, board Tour31Search): before the first letter the screen fills with the library's parts and searches that find
  // something, not a black void.
  const chips = useMemo(() => empty ? libraryChips(games as EmptyGame[], (game) => isTool(game as Game),
    { library: t("Your library"), installed: t("Installed"), emulation: t("Emulation"), apps: t("Apps") }) : [], [empty, games]);
  const suggestions = useMemo(() => empty ? suggestedSearches(games as EmptyGame[], (text) => localGames(text).games.length > 0,
    [t("something short"), t("under 10 hours")]) : [], [empty, games]);

  const close = () => { cancelListening(); useStore.setState({ overlay: null }); };
  const pick = (item: Found) => {
    rememberSearch(query);
    switch (item.group) {
      case "games": case "store": return openGameDetails(item.game);
      case "apps": close(); return void launch(item.game);
      case "music": {
        const queue = lists.music.flatMap((entry) => entry.group === "music" ? [entry.track] : []);
        close();
        return startTrack(queue, Math.max(0, queue.indexOf(item.track)));
      }
      case "watch":
        close();
        useStore.setState({ view: "streaming", detailsId: null });
        // The Streaming tab opens the title's page (src/eternal/watch/watch.ts holds the ask until the tab is ready).
        return void window.dispatchEvent(new CustomEvent("core:open-title", { detail: { type: item.meta.type, id: item.meta.id, name: item.meta.name, poster: item.meta.poster, background: item.meta.background } }));
      case "settings": close(); return openAsterSettings(item.category as AsterCategory, item.row);
      case "sources": return setPicked(item.entry);
    }
  };
  const pickTop = (item: Found) => {
    if ((item.group === "games") && item.game.installed && isGame(item.game)) { rememberSearch(query); close(); return void launch(item.game); }
    pick(item);
  };
  const goToResults = () => {
    input.current?.blur();
    if (!query.trim() && !played.length && !recents.length && !chips.length && !suggestions.length) { setZone("chips"); return true; }
    setZone("results");
    setFocusKey(null);
    return true;
  };

  // What the focus can land on, in reading order.
  const focusables = () => [...(results.current?.querySelectorAll<HTMLElement>("[data-sk]") ?? [])];
  useEffect(() => {
    if (zone !== "results") return;
    const nodes = focusables();
    if (!nodes.length) { setZone("chips"); return; }
    if (!focusKey || !nodes.some((node) => node.dataset.sk === focusKey)) setFocusKey(nodes[0].dataset.sk ?? null);
  }); // after every render: results arrive while focused
  const focusedNode = () => focusables().find((node) => node.dataset.sk === focusKey);
  useEffect(() => { focusedNode()?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduced ? "instant" : "smooth" }); }, [focusKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The nearest target in a direction, by where things are on screen (the groups have different shapes). */
  const move = (direction: "up" | "down" | "left" | "right") => {
    const from = focusedNode()?.getBoundingClientRect();
    if (!from) return "edge" as const;
    const cx = from.left + from.width / 2, cy = from.top + from.height / 2;
    let best: { key: string; score: number } | null = null;
    for (const node of focusables()) {
      if (node.dataset.sk === focusKey) continue;
      const box = node.getBoundingClientRect();
      const x = box.left + box.width / 2, y = box.top + box.height / 2;
      const ahead = direction === "right" ? box.left >= from.right - 4 : direction === "left" ? box.right <= from.left + 4
        : direction === "down" ? box.top >= from.bottom - 4 : box.bottom <= from.top + 4;
      if (!ahead) continue;
      const along = direction === "left" || direction === "right" ? Math.abs(x - cx) : Math.abs(y - cy);
      const across = direction === "left" || direction === "right" ? Math.abs(y - cy) : Math.abs(x - cx);
      const score = along + across * 2.2;
      if (!best || score < best.score) best = { key: node.dataset.sk!, score };
    }
    if (!best) return "edge" as const;
    setFocusKey(best.key);
  };
  const stepGroup = (by: -1 | 1) => {
    const at = groups.findIndex((entry) => entry.id === group) + by;
    if (at < 0 || at >= groups.length) return "edge" as const;
    setGroup(groups[at].id);
    setChipAt(at);
    setFocusKey(null);
  };
  const findItem = (key: string | null): Found | undefined => {
    if (!key) return undefined;
    if (key === "top" && top) return top;
    return [...Object.values(lists).flat(), ...played].find((item) => item.key === key);
  };

  // Core 2.0.0: Jarvis's hold-Y panel (../controls/VoicePanel.tsx) hands its words over when A asks to search for them.
  useEffect(() => {
    const take = (event: Event) => {
      const text = (event as CustomEvent<string>).detail;
      if (typeof text === "string" && text) { setQuery(text); setGroup("all"); setZone("results"); setFocusKey(null); }
    };
    window.addEventListener("core-search-words", take);
    return () => window.removeEventListener("core-search-words", take);
  }, []);

  // Hold Y: talk. Let go: search for what was said.
  const listen = () => void startListening((text) => { setQuery(text); setGroup("all"); setZone("results"); setFocusKey(null); });
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      const since = holdFrom.current;
      if (since === null) return;
      if (!coreActionHeld("y")) {
        holdFrom.current = null;
        if (useVoice.getState().listening) stopListening();
        return;
      }
      if (!useVoice.getState().listening && performance.now() - since >= HOLD_MS) listen();
    }, 60);
    return () => window.clearInterval(timer);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useInput((action) => {
    if (voice.listening) {
      if (action === "b") { cancelListening(); return; }
      if (action === "a") { stopListening(); return; }
      return "silent";
    }
    if (action === "b" || action === "search") return close();
    if (action === "lb") return stepGroup(-1);
    if (action === "rb") return stepGroup(1);
    if (action === "y") { holdFrom.current = performance.now(); return "silent"; }
    if (zone === "bar") {
      if (action === "left") return barAt === 1 ? setBarAt(0) : "edge";
      if (action === "right") return barAt === 0 ? setBarAt(1) : "edge";
      if (action === "down") return setZone("chips");
      if (action === "a") return barAt === 0 ? setZone("keys") : listen();
      return action === "up" ? "edge" : "silent";
    }
    if (zone === "chips") {
      if (action === "left") return chipAt > 0 ? (setChipAt(chipAt - 1), undefined) : "edge";
      if (action === "right") return chipAt < groups.length - 1 ? (setChipAt(chipAt + 1), undefined) : "edge";
      if (action === "a") { setGroup(groups[chipAt].id); setFocusKey(null); return; }
      if (action === "up") return setZone("bar");
      if (action === "down") return goToResults();
      return "silent";
    }
    // results
    if (action === "left" || action === "right" || action === "down") {
      const moved = move(action);
      if (moved === "edge" && action === "down") return setZone("keys");
      return moved;
    }
    if (action === "up") { const moved = move("up"); if (moved === "edge") { setChipAt(groups.findIndex((entry) => entry.id === group)); setZone("chips"); } return; }
    const item = findItem(focusKey);
    if (action === "a") {
      if (focusKey?.startsWith("recent-search:")) { setQuery(focusKey.slice(14)); setZone("results"); setFocusKey(null); return; }
      if (focusKey?.startsWith("suggest:")) { setQuery(focusKey.slice(8)); setGroup("all"); setZone("results"); setFocusKey(null); return; } // 3.2.0 (S1)
      if (focusKey?.startsWith("lib:")) { const chip = chips.find((entry) => `lib:${entry.id}` === focusKey); if (chip) { close(); useStore.setState({ view: chip.view as never, detailsId: null }); } return; }
      if (focusKey === "jarvis") return answer?.game ? openGameDetails(answer.game) : "edge";
      if (focusKey === "top" && top) return pickTop(top);
      return item ? pick(item) : "silent";
    }
    // Core 2.3.0 (the 22 Dec control rules): X is a game's Options (was Start).
    if (action === "x") return item && "game" in item && isGame(item.game) ? openGameMenu(item.game) : "edge";
    return "silent";
  }, Layer.overlay, open && !picked && (zone !== "keys" || voice.listening));
  const onSourceFile = zone === "results" && !!focusKey?.startsWith("source:");
  const hints: Hint[] = voice.listening ? [["a", "Search"], ["b", "Cancel"]]
    : [["a", zone === "bar" && barAt === 1 ? "Talk" : onSourceFile ? "Download" : "Open"],
      ...(zone === "results" && (() => { const item = findItem(focusKey); return !!item && "game" in item && isGame(item.game); })() ? [["x", "Game options"] as Hint] : []),
      [["lb", "rb"], "Groups"], ["y", "Hold to talk"], ["b", "Close"]];
  useHints(hints, Layer.overlay, open && !picked && (zone !== "keys" || voice.listening));

  const focused = (key: string) => zone === "results" && focusKey === key;
  const listFor = (id: GroupId, limit: number) => lists[id].slice(0, limit);
  const topKey = top?.key;

  const allView = () => <>
    {(top || answer) && <div className="core-s-row1">
      {top && <button type="button" data-sk="top" className={`core-top${focused("top") ? " is-focused" : ""}`} onClick={() => pickTop(top)}>
        <span className="core-top-art">{"game" in top ? <Img srcs={art(top.game)} className="core-gt-img" fallback={<span className="core-gt-initials">{initials(top.game.name)}</span>} />
          : top.group === "watch" && top.meta.background ? <Img srcs={[top.meta.background]} className="core-gt-img" /> : <Icon group={top.group} />}</span>
        <span className="core-top-text">
          <span className="core-cap">{t("Top result")} · {t(GROUPS.find((entry) => entry.id === top.group)?.label ?? "")}</span>
          <span className="core-top-title">{titleOf(top)}</span>
          <span className="core-top-sub">{top.detail}</span>
          <span className="core-top-act"><Glyph b="a" />{"game" in top && top.group === "games" && top.game.installed && isGame(top.game) ? t("Play") : t("Open")}</span>
        </span>
      </button>}
      {answer && <button type="button" data-sk="jarvis" className={`core-s-jarvis${focused("jarvis") ? " is-focused" : ""}`}
        onClick={() => answer.game && openGameDetails(answer.game)}>
        <JarvisCore size="4rem" expression="rest" />
        <span className="core-s-jarvis-text"><span className="core-cap">Jarvis</span><span className="core-s-jarvis-line">{answer.text}</span></span>
      </button>}
    </div>}
    {(lists.games.length > (topKey && local.games[0]?.key === topKey ? 1 : 0) || lists.apps.length > 0) && <div className="core-s-row2">
      {lists.games.filter((item) => item.key !== topKey).length > 0 && <section>
        <Head group="Games" count={lists.games.length} note={t("Library, emulated, RomM and Game Pass")} all={lists.games.length > 7} />
        <div className="core-gt-row">{lists.games.filter((item) => item.key !== topKey).slice(0, 6).map((item) =>
          <Tile key={item.key} found={item as Extract<Found, { game: Game }>} focused={focused(item.key)} onPick={() => pick(item)} />)}</div>
      </section>}
      {lists.apps.length > 0 && <section className="core-s-apps">
        <Head group="Apps" count={lists.apps.length} />
        <div className="core-sr-list">{listFor("apps", 2).map((item) => <Row key={item.key} found={item} focused={focused(item.key)} onPick={() => pick(item)} />)}</div>
      </section>}
    </div>}
    <div className="core-s-row3">
      {(["music", "watch", "store", "settings"] as const).filter((id) => lists[id].length).map((id) => <section key={id}>
        <Head group={GROUPS.find((entry) => entry.id === id)!.label} count={lists[id].length} all={lists[id].length > 3} />
        <div className="core-sr-list">{listFor(id, 3).map((item) => <Row key={item.key} found={item} focused={focused(item.key)} onPick={() => pick(item)} />)}</div>
      </section>)}
    </div>
    {lists.sources.length > 0 && <section className="core-s-sources">
      <Head group="Sources" count={lists.sources.length} note={t("Files on the places you added")} all={lists.sources.length > 3} />
      <div className="core-sr-grid">{listFor("sources", 3).map((item) => <Row key={item.key} found={item} focused={focused(item.key)} onPick={() => pick(item)} />)}</div>
    </section>}
  </>;

  const groupView = (id: GroupId) => {
    if (id === "jarvis") return answer ? <div className="core-s-row1"><button type="button" data-sk="jarvis" className={`core-s-jarvis is-wide${focused("jarvis") ? " is-focused" : ""}`}>
      <JarvisCore size="4rem" expression="rest" /><span className="core-s-jarvis-text"><span className="core-cap">Jarvis</span><span className="core-s-jarvis-line">{answer.text}</span></span>
    </button></div> : null;
    const list = lists[id];
    if (id === "games" || id === "store" || id === "apps") return <div className="core-gt-grid">{list.slice(0, 40).map((item) =>
      <Tile key={item.key} found={item as Extract<Found, { game: Game }>} focused={focused(item.key)} onPick={() => pick(item)} />)}</div>;
    return <div className="core-sr-grid">{list.slice(0, 60).map((item) => <Row key={item.key} found={item} focused={focused(item.key)} onPick={() => pick(item)} />)}</div>;
  };

  // 3.2.0 (S1, board Tour31Search): before typing, Jump back in (real covers, the last one's line under them) beside the keys,
  // then the library's parts as chips, suggested searches in Jarvis cyan, and recent searches. Every chip is a focus stop.
  const emptyView = () => {
    const covers = played.slice(0, 5).flatMap((item) => "game" in item ? [item] : []);
    const first = covers[0]?.game;
    return <>
      {covers.length > 0 && <section className="core-s-jump">
        <div className="core-s-jump-head"><span className="core-s-jump-title">{t("Jump back in")}</span><span className="core-s-jump-note">{t("Recently played")}</span></div>
        <div className="core-s-covers">{covers.map((item) => <button key={item.key} type="button" data-sk={item.key}
          className={`core-s-cover${focused(item.key) ? " is-focused" : ""}`} onClick={() => pick(item)}>
          <Img srcs={item.game.art.cover.length ? item.game.art.cover : art(item.game)} lazy className="core-gt-img"
            fallback={<span className="core-gt-initials">{initials(item.game.name)}</span>} />
          <span className="core-s-cover-name">{item.game.name}</span>
        </button>)}</div>
        {first?.lastPlayed ? <span className="core-s-jump-line">{first.name} · {playedAgo(first.lastPlayed * (first.lastPlayed < 1e12 ? 1000 : 1), Date.now(),
          { minutes: t("{n} min ago"), hours: t("{n} h ago"), yesterday: t("yesterday"), days: t("{n} days ago") })}</span> : null}
      </section>}
      {chips.length > 0 && <section className="core-s-block"><span className="core-s-block-title">{t("Your library")}</span>
        <div className="core-s-chiprow">{chips.map((chip) => <button key={chip.id} type="button" data-sk={`lib:${chip.id}`}
          className={`core-s-libchip${focused(`lib:${chip.id}`) ? " is-focused" : ""}`}>{chip.label}<span className="core-s-libchip-count">{chip.count.toLocaleString()}</span></button>)}</div></section>}
      {suggestions.length > 0 && <section className="core-s-block"><span className="core-s-block-title">{t("Suggested searches")}<JarvisCore size="1.75rem" expression="rest" /></span>
        <div className="core-s-chiprow">{suggestions.map((text) => <button key={text} type="button" data-sk={`suggest:${text}`}
          className={`core-s-suggest${focused(`suggest:${text}`) ? " is-focused" : ""}`} onClick={() => setQuery(text)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>{text}</button>)}</div></section>}
      {recents.length > 0 && <section className="core-s-recents"><span className="core-cap">{t("Recent searches")}</span>
        <div className="core-s-recent-row">{recents.map((text) => <button key={text} type="button" data-sk={`recent-search:${text}`}
          className={`core-s-recent${focused(`recent-search:${text}`) ? " is-focused" : ""}`} onClick={() => setQuery(text)}>{text}</button>)}</div></section>}
    </>;
  };

  const nothing = !empty && !busy && counts.all === 0;
  return <AnimatePresence>{open && <motion.div key="core-search" className={`core-search${zone === "keys" && !voice.listening ? " is-typing" : ""}${empty ? " is-empty" : ""}`} role="dialog" aria-modal="true" aria-label={t("Search")}
    initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <div className="core-s-bar">
      <AsterSearchField className={`core-s-field${zone === "bar" && barAt === 0 ? " is-focused" : ""}`} ref={input} value={voice.listening ? voice.words : query} maxLength={60}
        focused={zone === "keys" || (zone === "bar" && barAt === 0)} aria-label={t("Search")} placeholder={t(placeholder)}
        onChange={(event) => { setQuery(event.target.value); setZone("keys"); }} onFocus={() => setZone("keys")} submit={goToResults} submitLabel={t("Search")} />
      <button type="button" className={`core-s-mic${voice.listening ? " is-live" : ""}${zone === "bar" && barAt === 1 ? " is-focused" : ""}`}
        aria-label={t("Talk")} onClick={() => voice.listening ? stopListening() : listen()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
      </button>
    </div>
    <nav className="core-s-chips" aria-label={t("Groups")}>
      {groups.map((entry, n) => <span key={entry.id} className={`core-pill core-s-chip${group === entry.id ? " is-active" : ""}${zone === "chips" && chipAt === n ? " is-focused" : ""}`}>
        {t(entry.label)}{!empty && <span className="core-cnt">{counts[entry.id] ?? 0}</span>}</span>)}
    </nav>
    <div className={`core-s-results${zone === "results" ? " is-active" : ""}`} ref={results}>
      {/* 3.1.0 (S1, board Tour30Search): while typing, the results stay live on the right, beside the keys. */}
      {!empty && zone === "keys" && !voice.listening && <header className="core-s-live">
        <span className="core-s-live-title">{t("Results for “{query}”", { query: query.trim() })}</span>
        <span className="core-s-live-note">{busy ? t("Live as you type · still asking") : t("Live as you type · {n} found", { n: counts.all })}</span>
      </header>}
      {empty ? emptyView() : nothing ? <p className="core-s-empty">{t("Nothing matches «{query}».", { query })}</p>
        : group === "all" ? allView() : groupView(group)}
      {!empty && busy && <p className="core-s-busy">{t("Still asking the stores and catalogs…")}</p>}
    </div>
    <AnimatePresence>{(voice.listening || voice.error) && <motion.section key="listening" className="core-s-listening" aria-live="polite"
      initial={reduced ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
      <JarvisCore size="5.5rem" expression={voice.error ? "rest" : "listening"} />
      <div className="core-s-listening-text">
        {voice.error ? <span className="core-s-listening-error">{voice.error}</span> : <>
          <span className="core-s-wave" aria-hidden="true">{Array.from({ length: 12 }, (_, n) => <i key={n} style={{ animationDelay: `-${(n * .37) % 1}s` }} />)}</span>
          <span className="core-s-heard">{voice.words || t("Listening. Words appear as you speak.")}</span>
          <span className="core-s-listening-hint">{t("Let go to search")} · <Glyph b="b" /> {t("cancel")}</span>
        </>}
      </div>
    </motion.section>}</AnimatePresence>
    {zone === "keys" && !voice.listening && <InlineKeyboard search className="core-s-dock" field={input} value={query} maxLength={60} onChange={setQuery}
      inputPriority={Layer.overlay + 1} onConfirm={() => goToResults()} onExitUp={goToResults} restoreOnCancel={false} onCancel={close} />}
    {/* A file from his sources: its download card (src/eternal/emulation/sources.tsx). */}
    <AnimatePresence>{picked && <SourceDownloadCard key={picked.source + picked.path} entry={picked} onClose={() => setPicked(null)} />}</AnimatePresence>
  </motion.div>}</AnimatePresence>;
}
