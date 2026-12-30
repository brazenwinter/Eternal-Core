// Core 3.3.0 (S3, boards Tour32Dock, DockBoth): the main window's side of the dock. It decides whether the dock shows (the
// monitor on, his switch on, and beside a game only once the frame-cost check passed: src-tauri/src/eternal/dock.rs), and
// sends the dock's window what to draw: at most once a second, and only when something changed.
//
// Without the monitor this renders nothing, asks nothing and sends nothing: Core is exactly as today.
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { isTauri, toSrc } from "../../../api";
import { useShellWeather } from "../../../components/TopBarWeather";
import { t } from "../../../i18n";
import { rawIdleFor } from "../../../input";
import { gamesRunning, useStore } from "../../../store";
import { weatherConditionName } from "../../../weatherLocations";
import { coreLog } from "../../downloads/log";
import { core } from "../../coreApi";
import { usePipState } from "../../media/pip";
import { usePlayerState } from "../../music/playerEngine";
import { songStaysOnMonitor } from "../../music/skipQueue"; // Core 3.5.0 (media slice, tour 19)
import { useSongLyrics } from "../../music/lyricsSource";
import { lineAt } from "../../music/lyricsTiming";
import { useFps } from "../../perf/state";
import { agoText, useSuspendedGames } from "../../resume/api";
import { useEternal } from "../../settings";
import { monitorDo, useSecond } from "../second";
import { useSecondOpen } from "../openSecond";
import { useTwoScreenGame } from "../LowerScreen";
import { notify } from "../../../notifications";
import { useDockHands, useDockKept, useDockPage, useDockReady } from "./dockPage";
import { DOCK_FEEDERS } from "./feeders.ts"; // Core 4.0.0: every slice's feeder for the monitor's pages
import { DockHands } from "./DockHands"; // Core 3.4.0 (tour 10 to 12, M34Dock)
import { isAdult } from "../../adult/adult"; // Core 3.5.0
import { dockDraws, dockRefusal, dockShows, dockWord, endsAt, idleStage, pickPage, sameFeed, timeLeft, troubleShows, type DockFeed as Feed, type DockLook, type DockPin } from "./rules.ts";

export type DockGate = { passed: boolean; cost: number | null; game: string | null; at: number | null;
  /** Core 4.0.0 (tour 23): a check that couldn't measure will be tried once more in the next game (dock.rs). */
  retry?: boolean };
export const useDock = create<{ gate: DockGate | null; shown: boolean; measuring: boolean }>(() => ({ gate: null, shown: false, measuring: false }));

export async function refreshDockGate() {
  if (!isTauri) return;
  const gate = await core<DockGate>("core_dock_gate").catch(() => null);
  if (gate) useDock.setState({ gate });
}

/** The 60 second check beside the game in front (the Screens card's row). Core 4.0.0 (tour 23): `autoSession`, the game
 *  session the check runs by itself in; Rust allows that once per game, and once more in the next game when it couldn't measure. */
export async function measureDock(autoSession?: string): Promise<DockGate> {
  useDock.setState({ measuring: true });
  try {
    const gate = await core<DockGate>("core_dock_measure", autoSession ? { autoSession } : {});
    useDock.setState({ gate });
    return gate;
  } finally { useDock.setState({ measuring: false }); }
}

const SEND_MS = 1000;
const NO_YTM_LYRICS = { state: "idle", lines: [] as string[], source: null };

/** Mounted once in the main window (CoreViews.tsx). */
export function DockFeed() {
  const present = useSecond((state) => !!state.layout?.lower);
  if (!isTauri || !present) return <DockGone />;
  return <><DockLive /><DockHands /></>;
}

/** The monitor went (or never came): the dock is hidden by Rust; once it had shown beside a game, one short notice. */
function DockGone() {
  useEffect(() => {
    const { shown } = useDock.getState();
    if (!shown) return;
    useDock.setState({ shown: false });
    if (gamesRunning(useStore.getState()).length) {
      notify(t("The monitor went away"), "info", "system", false, { detail: t("The dock comes back with it"), overGame: true });
    }
    useSecond.setState({ dockWord: null });
    useDockPage.setState({ page: null });
  }, []);
  return null;
}

function DockLive() {
  const on = useEternal("dock");
  const pin = useEternal("dockPin") as DockPin;
  const look = useEternal("dockLook") as DockLook;
  // Core 4.0.0 (M40Page, M40Strip): his size and his three X settings, and the page he keeps, go with the feed.
  const scale = useEternal("dockScale");
  const news = useEternal("dockNews");
  const chat = useEternal("dockChat");
  const firstPage = useEternal("dockFirstPage");
  const lastPages = useEternal("dockLastPage");
  const kept = useDockKept((state) => state.page);
  const gate = useDock((state) => state.gate);
  const running = useStore((state) => state.running);
  const games = useStore((state) => state.games);
  const hour12 = !/^h2[34]$/.test(new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle ?? "h12");
  const playing = gamesRunning({ running, games });
  const session = playing[0];
  const game = session ? games.find((entry) => entry.id === session.id) : undefined;
  // 3.4.0 (tour 10): while a game starts the dock stays up with its art ("Starting on the TV"), so no launcher shows
  // through on the monitor; it counts as beside the game once Core's launch screen hands over.
  const launching = useStore((state) => !!state.launching);
  const beside = !!game && !launching;
  // A game or a film opened on the monitor, or a DS, 3DS or Wii U game's lower screen: the monitor is taken.
  const pip = usePipState();
  const opened = useSecondOpen((state) => (!!state.film && pip.active) || (!!state.game && running.some((entry) => entry.id === state.game)));
  const filmThere = useSecondOpen((state) => !!state.film && pip.active);
  const twoScreens = useTwoScreenGame((state) => !!state.session?.active);
  // Core 3.5.0 (tour 3, board T34Dock): a controller moved here (Home twice) shows the dock at once, beside a game too; the
  // speed check still runs by itself later and says if the monitor costs frames.
  const hands = useDockHands((state) => state.players.length > 0);
  const shows = dockShows({ on, monitor: true, game: beside, gatePassed: !!gate?.passed, taken: opened || twoScreens, hands });
  const refusal = dockRefusal({ on, twoScreens });
  const measuring = useDock((state) => state.measuring);
  const up = useDock((state) => state.shown);
  const draws = dockDraws({ shows, measuring, shown: up });
  const weather = useShellWeather();
  const player = usePlayerState(draws);
  const current = player.current;
  // The dock's Music page: lyrics line by line (synced lyrics from LRCLIB, as the full player reads them).
  const lyrics = useSongLyrics(current ? { id: current.id, title: current.title, artist: current.artist, album: current.album, duration: current.duration } : null,
    NO_YTM_LYRICS, draws && !!current);
  const suspended = useSuspendedGames();
  const { reading } = useFps(draws && beside);
  const trouble = useSecond((state) => state.trouble);
  const [tick, setTick] = useState(0);
  const sent = useRef<Feed | null>(null);
  const songPlayedAt = useRef(0); // Core 3.5.0 (media slice, tour 19)
  const lastSent = useRef(0);
  const slept = useRef(false);
  // Core 3.4.0 (second screen 3): a film full screen on the TV (mpv's see-through, aster-mpv-active) counts as a film, so
  // the dock never dims or sleeps the monitor under it.
  const mpvFull = useMpvActive();
  // Core 3.4.0 (second screen 4): the monitor's wake or sleep, one at a time; "slept" changes only once it worked, a
  // failed wake is tried again after a few seconds, and a failed sleep waits a minute before the next try.
  const asking = useRef(false);
  const sleepAgainAt = useRef(0);
  const wakeMonitor = (why: string) => {
    if (asking.current || !slept.current) return;
    asking.current = true;
    const attempt = (left: number) => void monitorDo("wake").then(() => { slept.current = false; asking.current = false; }, () => {
      if (left > 0) { window.setTimeout(() => attempt(left - 1), 3000); return; }
      asking.current = false;
      coreLog("warn", `[core:dock] the monitor didn't wake (${why}); tried three times`);
    });
    attempt(2);
  };
  useEffect(() => { if (!draws) wakeMonitor("the dock stopped drawing"); }, [draws]);

  useEffect(() => { void refreshDockGate(); }, []);
  useEffect(() => {
    let off = () => {};
    let live = true;
    void import("@tauri-apps/api/event").then(({ listen }) => Promise.all([
      listen<DockGate>("core-dock-gate", ({ payload }) => useDock.setState({ gate: payload })),
      listen<{ shown: boolean }>("core-dock", ({ payload }) => useDock.setState({ shown: !!payload?.shown })),
      // Core 4.0.0 (code check N1413): the dock's window listens now; what was sent before it did is sent again at once.
      listen("core-dock-ready", () => { sent.current = null; useDockReady.setState({ at: Date.now() }); setTick((value) => value + 1); }),
    ])).then((stops) => { const stop = () => stops.forEach((each) => each()); if (live) off = stop; else stop(); }, () => {});
    return () => { live = false; off(); };
  }, []);
  // Rust shows or hides the window; the gate is checked there again (it's the one that measured). 3.5.0: it also keeps why the
  // monitor can't take a controller now (`why`), and whether a film opened there takes its presses (`film`).
  useEffect(() => {
    void core<boolean>("core_dock_show", { show: shows, besideGame: beside, why: refusal, film: filmThere }).then((shown) => {
      if (shown !== useDock.getState().shown) coreLog("info", `[core:dock] ${shown ? "showing" : "hidden"}${beside ? " beside a game" : ""}`);
      useDock.setState({ shown });
    }, () => {});
  }, [shows, beside, refusal, filmThere]);
  useEffect(() => {
    if (!draws) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), SEND_MS);
    return () => window.clearInterval(timer);
  }, [draws]);
  // Core 4.0.0 (the page contract, point 5): every slice's feeder runs while the dock is shown, and stops with it.
  useEffect(() => {
    if (!draws) return;
    const stops = DOCK_FEEDERS.map((start) => {
      try { return start(() => useDock.getState().shown); } catch (error) { coreLog("warn", `[core:dock] a feeder didn't start: ${String(error)}`); return () => {}; }
    });
    return () => stops.forEach((stop) => { try { stop(); } catch { /* already stopped */ } });
  }, [draws]);

  useEffect(() => {
    if (!draws) { useSecond.setState({ dockWord: null }); useDockPage.setState({ page: null }); return; }
    const song = player.current;
    const at = song && lyrics.synced ? lineAt(lyrics.lines, song.position * 1000) : -1;
    const line = at >= 0 ? lyrics.lines[at]?.text ?? null : null;
    const nextLine = lyrics.synced ? lyrics.lines[at + 1]?.text ?? null : null;
    const film = pip.active ? pip : null;
    const filmOn = !!film || mpvFull;
    const quiet = rawIdleFor();
    // Core 3.5.0 (media slice, tour 19): the song stays on the monitor while the next one loads, and a moment after.
    if (song?.state === "playing") songPlayedAt.current = Date.now();
    const songOn = !!song && songStaysOnMonitor(song.state, songPlayedAt.current, Date.now());
    // Core 3.5.0 (adult games, drawing 61): the monitor keeps its clock and music page beside an adult game; never its art or name.
    const shownGame = game && !isAdult(game) ? game : undefined;
    const page = pickPage({ pin, game: !!shownGame, film: filmOn, song: songOn, quietMs: songOn ? 0 : quiet, hands });
    const now = new Date();
    const art = (list: string[] | undefined) => list?.find(Boolean) ?? null;
    const feed: Feed = {
      page, look, besideGame: beside, reduced: matchMedia("(prefers-reduced-motion: reduce)").matches, hour12,
      idle: idleStage(page, quiet),
      weather: weather ? { temp: weather.temperature, sky: t(weatherConditionName(weather.code)) } : null,
      resume: suspended.filter((entry) => !isAdult(entry.id)).slice(0, 3).map((entry) => ({ name: games.find((g) => g.id === entry.id)?.name ?? entry.title, ago: agoText(entry.suspendedAt) })), // 3.5.0: never an adult game
      song: song ? { title: song.title, artist: song.artist ?? "", art: song.art ? toSrc(song.art) : null, line, nextLine,
        playing: song.state === "playing" } : null,
      game: shownGame ? { name: shownGame.name, art: (() => { const path = art(shownGame.art?.hero) ?? art(shownGame.art?.cover); return path ? toSrc(path) : null; })(),
        fps: reading ? Math.round(reading.fps) : null, low: reading ? reading.low : null, frameMs: reading ? reading.frameMs : null,
        minutes: session?.startedAt ? Math.max(0, Math.floor((Date.now() / 1000 - session.startedAt) / 60)) : null } : null,
      film: film ? { title: film.title ?? "", detail: film.detail ?? film.source ?? null, left: timeLeft(film.position, film.duration),
        ends: endsAt(film.position, film.duration, now, hour12), next: film.upNext?.[0]?.title ?? null,
        nextIn: film.nextIn != null ? `Starts by itself · ${Math.ceil(film.nextIn / 60)} min` : null }
        : mpvFull ? { title: t("Playing on the TV"), detail: null, left: null, ends: null, next: null, nextIn: null } : null,
      trouble: trouble && troubleShows(trouble.at, now.getTime()) ? { title: trouble.title, line: trouble.line } : null,
      tint: null,
      // Core 4.0.0: the game's id (never an adult game's), the page he used last in it, his settings and the page he keeps.
      scale: typeof scale === "number" && scale > 0 ? scale : 1, news, chat, firstPage,
      gameId: shownGame && beside ? shownGame.id : null, lastPage: shownGame && beside ? lastPages?.[shownGame.id] ?? null : null, kept,
    };
    useSecond.setState({ dockWord: t(dockWord(page, !!pin && page === pin)) });
    if (useDockPage.getState().page !== page) useDockPage.setState({ page }); // 3.4.0 (M34Bar): the top bar's cover-only look
    // "Then black, or off": a monitor that sleeps over the cable sleeps once the dock goes black, and wakes with it.
    const canSleep = !!useSecond.getState().monitor?.canSleep;
    if (feed.idle === "black" && canSleep && !slept.current && !asking.current && Date.now() >= sleepAgainAt.current) {
      asking.current = true;
      void monitorDo("sleep").then(() => { slept.current = true; asking.current = false; },
        () => { asking.current = false; sleepAgainAt.current = Date.now() + 60_000; });
    } else if (feed.idle !== "black" && slept.current) wakeMonitor("the dock woke");
    if (sameFeed(sent.current, feed) && Date.now() - lastSent.current < 10_000) return;
    sent.current = feed;
    lastSent.current = Date.now();
    void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", "core-dock-feed", feed)).catch(() => {});
  }, [draws, tick, pin, look, beside, game, session, player, pip, weather, suspended, reading, trouble, hour12, games, lyrics, mpvFull, hands, scale, news, chat, firstPage, lastPages, kept]);
  return null;
}

/** Core 3.4.0 (second screen 3): whether mpv's full-screen film is up in Core's window (MpvPlayback.tsx's class). */
function useMpvActive(): boolean {
  const [on, setOn] = useState(() => typeof document !== "undefined" && document.documentElement.classList.contains("aster-mpv-active"));
  useEffect(() => {
    if (typeof MutationObserver === "undefined") return;
    const html = document.documentElement;
    const watch = new MutationObserver(() => setOn(html.classList.contains("aster-mpv-active")));
    watch.observe(html, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, []);
  return on;
}
