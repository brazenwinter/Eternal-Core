// Core 3.3.0 (S3, boards Tour32Dock, DockLooks): the dock's own window on the monitor under the TV. It only draws what the
// main window sends (DockFeed.tsx, DockHands.tsx and every slice's feeder): no settings, no saving, no background jobs of its
// own (settings_guard.rs's rule for overlay windows). The clock ticks here; everything else waits for the feed.
//
// Core 4.0.0 (boards M40Page, M40Strip, T35Monitor, M40Motion, M40Motion2; his yes of 29 Dec): the monitor's page host.
// - Pages with marks along the top (pages/index.ts, the contract in pages/contract.ts): Now, Friends, Notices, then the other
//   slices' Achievements, Guide, Controller and Gauges. L1 and R1 move between the marks (round the ends); B goes back to Now;
//   X opens "This page" (keep it, News, Chat, First page); Home twice brings or takes a controller. Every other press goes to
//   the page first. Marks and the red edge show only with a controller here; without one the same page stands still.
// - Each page's data arrives on its own channel; the host keeps the latest and passes it. "core-dock-room" (the room slice:
//   dark during a film, dimmed, the dark layer) applies to whatever page shows; a page he keeps stays, dimmed.
// - One strip for news (strip.ts): any feeder posts with DOCK_STRIP_EVENT; with nothing open and News set to a full card, a
//   card for 10 s. The bottom 96 px of every page stay free for it.
// - First page in a game: what he used last there, else achievements when it has ones he can miss, else the guide.
// Beside a game only the strip (and play's gauges page) move. Presses come from Rust (dock_pad.rs, "core-dock-pad"); what they
// ask for goes back to the main window (DOCK_ACTION_EVENT), which does the work. No button hints at the foot.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CHAT_CHOICES, CHAT_WORDS, dataHasMissable, dockMarks, firstPage, FIRST_CHOICES, FIRST_WORDS, nextChoice, NEWS_CHOICES, NEWS_WORDS,
  nothingOpen, roomLook, stepMark, type DockFeed, type DockRoom } from "./rules.ts";
import { EMPTY_STRIP, newsAllows, stripDone, stripHold, stripPush, stripStep, stripWake, type StripState } from "./strip.ts";
import { DOCK_ACTION_EVENT, DOCK_STRIP_EVENT, type DockPageDef, type DockPageId, type DockPress, type DockStripItem } from "./pages/contract.ts";
import { DOCK_PAGES } from "./pages/index.ts";
import { DockHostContext, type DockHost } from "./pages/host.ts";
import { FullCard, Strip, TroubleLine } from "./pages/Strip.tsx";
import "../../look/motion.css";
import "./dock.css";

const PRESSES = new Set<string>(["up", "down", "left", "right", "a", "b", "x", "y", "l2", "r2", "rs-up", "rs-down", "rs-left", "rs-right"]);
const isPress = (press: string): press is DockPress => PRESSES.has(press);
const pageOf = (id: string) => DOCK_PAGES.find((page) => page.id === id);
/** The first page waits this long after a game starts for its page's data (a guide or achievements arrive a moment later). */
const FIRST_WAIT_MS = 6000;

const ask = (action: string, payload?: unknown) =>
  void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("main", DOCK_ACTION_EVENT, payload === undefined ? { action } : { action, payload })).catch(() => {});

export function Dock() {
  const [feed, setFeed] = useState<DockFeed | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [marker, setMarker] = useState<{ text: string; detail?: string; at: number } | null>(null);
  const [hands, setHands] = useState(false);
  const [data, setData] = useState<Record<string, unknown>>({});
  const [room, setRoom] = useState<Partial<DockRoom> | null>(null);
  const [page, setPage] = useState<string>("now");
  const [sheet, setSheet] = useState<number | null>(null);
  const [strip, setStrip] = useState<StripState>(EMPTY_STRIP);
  const [arrive, setArrive] = useState<DockHost["arrive"]>(null);
  // M40Motion "From the TV to the monitor": what he sent comes in at the top.
  const [arrival, setArrival] = useState<{ title: string; at: number } | null>(null);
  const handlers = useRef<((press: DockPress) => boolean)[]>([]);
  const pressRef = useRef<(press: string) => void>(() => {});
  const stripRef = useRef<(item: DockStripItem) => void>(() => {});
  const handsRef = useRef<(on: boolean) => void>(() => {});

  useEffect(() => {
    document.documentElement.classList.add("core-dock-window");
    let off = () => {};
    let live = true;
    const channels = [...new Set(DOCK_PAGES.map((def) => def.channel))];
    void import("@tauri-apps/api/event").then(({ listen, emitTo }) => Promise.all([
      listen<DockFeed>("core-dock-feed", ({ payload }) => setFeed(payload), { target: "core-dock" }),
      // A controller moved here (Home twice): "Controller 1 is here", for 2 s.
      listen<{ text: string; detail?: string }>("core-dock-marker", ({ payload }) => setMarker({ text: payload.text, detail: payload.detail, at: Date.now() }), { target: "core-dock" }),
      listen<{ on: boolean }>("core-dock-hands", ({ payload }) => handsRef.current(!!payload?.on), { target: "core-dock" }),
      listen<{ press: string }>("core-dock-pad", ({ payload }) => pressRef.current(payload?.press ?? ""), { target: "core-dock" }),
      listen<DockStripItem>(DOCK_STRIP_EVENT, ({ payload }) => stripRef.current(payload), { target: "core-dock" }),
      listen<Partial<DockRoom>>("core-dock-room", ({ payload }) => setRoom(payload ?? null), { target: "core-dock" }),
      listen<{ title: string }>("core-dock-arrive", ({ payload }) => setArrival(payload?.title ? { title: payload.title, at: Date.now() } : null), { target: "core-dock" }),
      ...channels.map((channel) => listen<unknown>(channel, ({ payload }) => setData((all) => ({ ...all, [channel]: payload })), { target: "core-dock" })),
    ]).then((stops) => {
      // Core 4.0.0 (code check N1413): the main window sends everything again once this window listens, so a first feed sent
      // before it was ready isn't lost (the dock stayed black for about 10 seconds).
      void emitTo("main", "core-dock-ready", {}).catch(() => {});
      return stops;
    })).then((stops) => { const stop = () => stops.forEach((each) => each()); if (live) off = stop; else stop(); }, () => {});
    return () => { live = false; off(); };
  }, []);
  // The clock: once a second, on the second.
  useEffect(() => {
    let timer = 0;
    const next = () => { setNow(new Date()); timer = window.setTimeout(next, 1000 - (Date.now() % 1000)); };
    timer = window.setTimeout(next, 1000 - (Date.now() % 1000));
    return () => window.clearTimeout(timer);
  }, []);

  const besideGame = !!feed?.besideGame;
  const film = feed?.page === "stremio";
  const hasData = useCallback((id: string) => { const def = pageOf(id); return !!def && data[def.channel] != null; }, [data]);
  const marks = useMemo(() => dockMarks(DOCK_PAGES, { besideGame, film }, hasData), [besideGame, film, hasData]);
  const kept = feed?.kept ?? null;
  // The page he's on, if it's still a mark (else Now).
  const current = marks.includes(page) ? page : "now";
  const setupDef = pageOf("setup");
  const followDef = pageOf("follow");
  const setupOn = !!setupDef && data[setupDef.channel] != null;
  const followOn = !setupOn && current === "now" && !!followDef && data[followDef.channel] != null && !besideGame && feed?.page === "home";
  const shownDef: DockPageDef<never> | undefined = setupOn ? setupDef : followOn ? followDef : pageOf(current);
  const feedPage = !feed ? "" : feed.page;
  const open = !nothingOpen({ page: setupOn || followOn ? "open" : current, feedPage, kept });
  const look = useMemo(() => ({ news: feed?.news ?? "strip", nothingOpen: !open }), [feed?.news, open]);

  // ---- The strip ----
  stripRef.current = (item) => {
    if (!item || typeof item.title !== "string" || !newsAllows(item.kind, feed?.news ?? "strip")) return;
    const at = Date.now();
    setStrip((state) => stripStep(stripPush(state, item, at), at, look));
  };
  useEffect(() => {
    const wake = stripWake(strip, Date.now());
    if (wake == null) return;
    const timer = window.setTimeout(() => setStrip((state) => stripStep(state, Date.now(), look)), wake + 5);
    return () => window.clearTimeout(timer);
  }, [strip, look]);

  // ---- A controller arrives or leaves (Home twice) ----
  handsRef.current = (on) => {
    setHands(on);
    setSheet(null);
    // A full card's timer stops: it waits for A or B.
    if (on) setStrip(stripHold);
    // 4.0.0 review (M40Light "Home twice wakes it"): a controller arriving while a film keeps the monitor dark wakes it for
    // this film (the room slice's feeder answers "room:wake"); nothing else sent it, so the monitor stayed black.
    if (on && room?.dark) ask("room:wake");
  };

  // ---- First page in a game ----
  const firstFor = useRef<{ game: string | null; until: number; moved: boolean }>({ game: null, until: 0, moved: false });
  useEffect(() => {
    const game = feed?.gameId ?? null;
    if (game === firstFor.current.game) return;
    firstFor.current = { game, until: Date.now() + FIRST_WAIT_MS, moved: false };
    if (kept) return; // a page he keeps wins over everything
    if (!game) setPage("now");
  }, [feed?.gameId, kept]);
  useEffect(() => {
    const first = firstFor.current;
    if (!first.game || first.moved || kept || Date.now() > first.until) return;
    if (gaugesOn) return; // Core 4.0.0 (join): Forza's gauges came up by themselves (below); the first page doesn't take them away
    const achievements = pageOf("achievements");
    const target = firstPage({ setting: feed?.firstPage ?? "last", last: feed?.lastPage, marks,
      missable: !!achievements && dataHasMissable(data[achievements.channel]) });
    if (target !== "now") { first.moved = true; setPage(target); }
  }, [marks, data, feed?.firstPage, feed?.lastPage, kept, now]);
  // Core 4.0.0 (join, M40Gauges: "It comes up when you start driving and goes when you stop"): play's gauges page comes up by
  // itself when its data arrives (driving, or the one Data Out step), unless he keeps a page; when it goes, the page he was on
  // comes back. Only this page moves to the front by itself.
  const gaugesOn = hasData("gauges");
  const beforeGauges = useRef<string | null>(null);
  useEffect(() => {
    if (gaugesOn) {
      if (kept || !marks.includes("gauges")) return;
      beforeGauges.current = page === "gauges" ? beforeGauges.current : page;
      setPage("gauges");
    } else if (beforeGauges.current != null) {
      const back = beforeGauges.current;
      beforeGauges.current = null;
      setPage((now) => now === "gauges" ? back : now);
    }
  }, [gaugesOn]); // eslint-disable-line react-hooks/exhaustive-deps
  // A kept page shows when the window comes back.
  useEffect(() => { if (kept && marks.includes(kept)) setPage(kept); }, [kept]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- What he used last in this game (the main window keeps it: setting dockLastPage) ----
  useEffect(() => {
    if (!hands || !feed?.gameId || current === (feed.lastPage ?? "now")) return;
    ask("dock:last-page", { gameId: feed.gameId, page: current });
  }, [current, hands]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = useCallback((target: DockPageId, focus?: string) => {
    firstFor.current.moved = true;
    setPage(target);
    setSheet(null);
    if (focus) setArrive({ page: target, focus, at: Date.now() });
  }, []);
  const leaveTo = (target: string) => {
    firstFor.current.moved = true;
    // He leaves a page he kept: it isn't kept any more.
    if (kept && kept === current && target !== current) ask("dock:keep", { page: null });
    setPage(target);
  };

  // ---- Presses, in his hands only ----
  const sheetRows = sheetChoices(feed, current, kept);
  pressRef.current = (press) => {
    if (!hands || !press) return;
    if (sheet != null) {
      if (press === "b" || press === "x") setSheet(null);
      else if (press === "up" || press === "down") setSheet(Math.max(0, Math.min(sheetRows.length - 1, sheet + (press === "down" ? 1 : -1))));
      else if (press === "a") sheetRows[sheet]?.run();
      return;
    }
    const showing = strip.showing;
    if (showing?.as === "card") {
      if (press === "a") {
        setStrip((state) => stripDone(state, Date.now()));
        if (showing.kind === "jump" && showing.action) { ask(showing.action); if (marks.includes("guide")) go("guide"); }
        else if ((showing.kind === "achievement" || showing.kind === "missable") && marks.includes("achievements")) go("achievements");
        else if (showing.kind === "message") go("friends");
        return;
      }
      if (press === "b") { setStrip((state) => stripDone(state, Date.now())); return; }
    }
    if (press === "lb" || press === "rb") { leaveTo(stepMark(marks, current, press === "lb" ? -1 : 1)); return; }
    if (press === "x") { setSheet(0); return; }
    if (press === "a" && showing?.kind === "jump" && showing.action) {
      // "Jump to this part?": A takes it, with a controller here (the guide slice's action), and the guide comes up
      // (4.0.0 review: the guide moved to that part on a page he couldn't see).
      ask(showing.action);
      if (marks.includes("guide")) go("guide");
      setStrip((state) => stripDone(state, Date.now()));
      return;
    }
    if (!isPress(press)) return;
    const handler = handlers.current[handlers.current.length - 1];
    if (handler && handler(press)) return;
    if (press === "b" && current !== "now") leaveTo("now");
  };

  const onPress = useCallback((handler: (press: DockPress) => boolean) => {
    handlers.current.push(handler);
    return () => { handlers.current = handlers.current.filter((each) => each !== handler); };
  }, []);

  if (!feed) return <div className="core-dock is-black" />;
  const light = roomLook(room, !!kept && kept === current);
  const still = besideGame || feed.reduced;
  const classes = ["core-dock", `look-${feed.look}`, hands ? "has-hands" : "", still ? "is-still" : "", light.dimmed ? "is-dimmed" : ""].filter(Boolean).join(" ");
  const host: DockHost = { feed, now, marks, go, arrive };
  const friendsData = data[pageOf("friends")?.channel ?? ""] as { dot?: boolean } | undefined;
  const Page = shownDef?.Page;
  return <div className={classes} style={{ ["--dock-scale" as string]: String(Math.min(2, Math.max(0.6, feed.scale ?? 1))),
    ...(feed.tint ? { ["--dock-tint" as string]: feed.tint } : {}) }}>
    {feed.look === "core" && <div className="core-dock-stars" aria-hidden="true" />}
    <DockHostContext.Provider value={host}>
      <div className="core-dock-stage">
        {hands && !setupOn && marks.length > 1 && <Marks marks={marks} current={current} dot={!!friendsData?.dot} />}
        {Page && <div className={`core-dock-page${still ? "" : " is-moving"}`} key={shownDef!.id}>
          <Page data={(data[shownDef!.channel] ?? null) as never} hands={hands} besideGame={besideGame} dimmed={light.dimmed} onPress={onPress} ask={ask} />
        </div>}
      </div>
    </DockHostContext.Provider>
    <FullCard entry={strip.showing} still={still} />
    {strip.showing?.as !== "card" && <Strip entry={strip.showing} />}
    {!strip.showing && feed.trouble && <TroubleLine title={feed.trouble.title} line={feed.trouble.line} />}
    {marker && now.getTime() - marker.at < (marker.detail ? 3500 : 2000) && <div className="core-dock-marker" role="status" key={marker.at}>
      <span>{marker.text}{marker.detail && <small>{marker.detail}</small>}</span></div>}
    {arrival && !besideGame && now.getTime() - arrival.at < 2600 && <div className="core-dock-arrive" key={arrival.at} aria-hidden="true"><span>{arrival.title}</span></div>}
    {/* 3.5.0 (T34Dock), 4.0.0 (M40Motion2 "Your controller changes screens"): the red edge lands with the controller. */}
    {hands && <div className="core-dock-edge" aria-hidden="true" />}
    {sheet != null && <Sheet rows={sheetRows} at={sheet} still={still} />}
    {light.overlay > 0 && <div className="core-dock-shade" style={{ opacity: light.overlay }} aria-hidden="true" />}
    {light.black && <div className="core-dock-black" aria-hidden="true" />}
  </div>;
}

type SheetRow = { id: string; label: string; sub?: string; value?: string; run: () => void };

/** M40Strip "X on any page": keep this page, and his three settings. Each press asks the main window, which saves it. */
function sheetChoices(feed: DockFeed | null, current: string, kept: string | null): SheetRow[] {
  const keeping = !!kept && kept === current;
  const news = feed?.news ?? "strip";
  const chat = feed?.chat ?? "direct";
  const first = feed?.firstPage ?? "last";
  return [
    { id: "keep", label: keeping ? "Let this page go" : "Keep this page here", sub: keeping ? "It stays until you let it go" : "Until you let it go",
      run: () => ask("dock:keep", { page: keeping ? null : current }) },
    { id: "news", label: "News", value: NEWS_WORDS[news], run: () => ask("dock:setting", { key: "dockNews", value: nextChoice(NEWS_CHOICES, news) }) },
    { id: "chat", label: "Chat", value: CHAT_WORDS[chat], run: () => ask("dock:setting", { key: "dockChat", value: nextChoice(CHAT_CHOICES, chat) }) },
    { id: "first", label: "First page", value: FIRST_WORDS[first], run: () => ask("dock:setting", { key: "dockFirstPage", value: nextChoice(FIRST_CHOICES, first) }) },
  ];
}

function Sheet({ rows, at, still }: { rows: SheetRow[]; at: number; still: boolean }) {
  return <div className={`core-dock-sheet${still ? " is-still" : ""}`} role="menu" aria-label="This page">
    <div className="core-dock-sheet-panel">
      <h2>This page</h2>
      {rows.map((row, index) => <div key={row.id} role="menuitem" className={`core-dock-sheet-row${row.sub ? " is-tall" : ""}${index === at ? " is-focus" : ""}`}>
        <span className="core-dock-sheet-icon"><MarkIcon id={row.id === "keep" ? "pin" : row.id === "news" ? "notices" : row.id === "chat" ? "friends" : "now"} /></span>
        <strong>{row.label}</strong>
        {row.sub && <span className="is-sub">{row.sub}</span>}
        {row.value && <em>{row.value}</em>}
        {index === at && <i className="dock-line" aria-hidden="true" />}
      </div>)}
    </div>
  </div>;
}

/** The marks along the top (M40Page): the page he's on with its name, the others as icons. */
function Marks({ marks, current, dot }: { marks: string[]; current: string; dot: boolean }) {
  return <nav className="core-dock-marks" aria-label="Pages">
    {marks.map((id) => {
      const on = id === current;
      return <span key={id} className={`core-dock-mark${on ? " is-on" : ""}`}>
        <MarkIcon id={id} />
        {on && <b>{pageOf(id)?.mark ?? id}</b>}
        {on && <i className="core-dock-mark-line" aria-hidden="true" />}
        {id === "friends" && dot && !on && <i className="core-dock-mark-dot" aria-hidden="true" />}
      </span>;
    })}
  </nav>;
}

const ICONS: Record<string, ReactNode> = {
  now: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5.2l3.4 2" /></>,
  friends: <><circle cx="9" cy="9" r="3.2" /><path d="M3.5 19c.6-3.6 2.8-5 5.5-5s4.9 1.4 5.5 5" /><circle cx="16.5" cy="10" r="2.4" /><path d="M17 14.5c2 .2 3.3 1.5 3.6 4" /></>,
  notices: <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4" />,
  achievements: <path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.4 5M17 6h3c0 3-1 5-3.4 5M12 14v4M8.5 20h7" />,
  guide: <path d="M12 6c-2.5-1.8-5.5-2-8-1.5v13c2.5-.5 5.5-.3 8 1.5 2.5-1.8 5.5-2 8-1.5v-13C17.5 4 14.5 4.2 12 6zM12 6v13" />,
  controller: <path d="M7 8h10a4 4 0 0 1 4 4.5c-.3 3-1.3 5.5-3 5.5-1.5 0-2-2-3.5-2h-5C8 16 7.5 18 6 18c-1.7 0-2.7-2.5-3-5.5A4 4 0 0 1 7 8z" />,
  gauges: <><path d="M4 17a8 8 0 1 1 16 0" /><path d="M12 17l4-5" /></>,
  pin: <path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" />,
};

function MarkIcon({ id }: { id: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICONS[id] ?? <circle cx="12" cy="12" r="3" />}
  </svg>;
}
