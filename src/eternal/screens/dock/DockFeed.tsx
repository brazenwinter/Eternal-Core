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
import { useSongLyrics } from "../../music/lyricsSource";
import { lineAt } from "../../music/lyricsTiming";
import { useFps } from "../../perf/state";
import { agoText, useSuspendedGames } from "../../resume/api";
import { useEternal } from "../../settings";
import { monitorDo, useSecond } from "../second";
import { useSecondOpen } from "../openSecond";
import { useTwoScreenGame } from "../LowerScreen";
import { notify } from "../../../notifications";
import { dockDraws, dockShows, dockWord, endsAt, idleStage, pickPage, sameFeed, timeLeft, troubleShows, type DockFeed as Feed, type DockLook, type DockPin } from "./rules.ts";

export type DockGate = { passed: boolean; cost: number | null; game: string | null; at: number | null };
export const useDock = create<{ gate: DockGate | null; shown: boolean; measuring: boolean }>(() => ({ gate: null, shown: false, measuring: false }));

export async function refreshDockGate() {
  if (!isTauri) return;
  const gate = await core<DockGate>("core_dock_gate").catch(() => null);
  if (gate) useDock.setState({ gate });
}

/** The 60 second check beside the game in front (the Screens card's row). */
export async function measureDock(): Promise<DockGate> {
  useDock.setState({ measuring: true });
  try {
    const gate = await core<DockGate>("core_dock_measure");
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
  return <DockLive />;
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
  }, []);
  return null;
}

function DockLive() {
  const on = useEternal("dock");
  const pin = useEternal("dockPin") as DockPin;
  const look = useEternal("dockLook") as DockLook;
  const gate = useDock((state) => state.gate);
  const running = useStore((state) => state.running);
  const games = useStore((state) => state.games);
  const hour12 = !/^h2[34]$/.test(new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle ?? "h12");
  const playing = gamesRunning({ running, games });
  const session = playing[0];
  const game = session ? games.find((entry) => entry.id === session.id) : undefined;
  const beside = !!game;
  // A game or a film opened on the monitor, or a DS, 3DS or Wii U game's lower screen: the monitor is taken.
  const pip = usePipState();
  const opened = useSecondOpen((state) => (!!state.film && pip.active) || (!!state.game && running.some((entry) => entry.id === state.game)));
  const twoScreens = useTwoScreenGame((state) => !!state.session?.active);
  const shows = dockShows({ on, monitor: true, game: beside, gatePassed: !!gate?.passed, taken: opened || twoScreens });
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
  const lastSent = useRef(0);
  const slept = useRef(false);

  useEffect(() => { void refreshDockGate(); }, []);
  useEffect(() => {
    let off = () => {};
    let live = true;
    void import("@tauri-apps/api/event").then(({ listen }) => Promise.all([
      listen<DockGate>("core-dock-gate", ({ payload }) => useDock.setState({ gate: payload })),
      listen<{ shown: boolean }>("core-dock", ({ payload }) => useDock.setState({ shown: !!payload?.shown })),
    ])).then((stops) => { const stop = () => stops.forEach((each) => each()); if (live) off = stop; else stop(); }, () => {});
    return () => { live = false; off(); };
  }, []);
  // Rust shows or hides the window; the gate is checked there again (it's the one that measured).
  useEffect(() => {
    void core<boolean>("core_dock_show", { show: shows, besideGame: beside }).then((shown) => {
      if (shown !== useDock.getState().shown) coreLog("info", `[core:dock] ${shown ? "showing" : "hidden"}${beside ? " beside a game" : ""}`);
      useDock.setState({ shown });
    }, () => {});
  }, [shows, beside]);
  useEffect(() => {
    if (!draws) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), SEND_MS);
    return () => window.clearInterval(timer);
  }, [draws]);

  useEffect(() => {
    if (!draws) { useSecond.setState({ dockWord: null }); return; }
    const song = player.current;
    const at = song && lyrics.synced ? lineAt(lyrics.lines, song.position * 1000) : -1;
    const line = at >= 0 ? lyrics.lines[at]?.text ?? null : null;
    const nextLine = lyrics.synced ? lyrics.lines[at + 1]?.text ?? null : null;
    const film = pip.active ? pip : null;
    const quiet = rawIdleFor();
    const page = pickPage({ pin, game: !!game, film: !!film, song: !!song && song.state === "playing", quietMs: song?.state === "playing" ? 0 : quiet });
    const now = new Date();
    const art = (list: string[] | undefined) => list?.find(Boolean) ?? null;
    const feed: Feed = {
      page, look, besideGame: beside, reduced: matchMedia("(prefers-reduced-motion: reduce)").matches, hour12,
      idle: idleStage(page, quiet),
      weather: weather ? { temp: weather.temperature, sky: t(weatherConditionName(weather.code)) } : null,
      resume: suspended.slice(0, 3).map((entry) => ({ name: games.find((g) => g.id === entry.id)?.name ?? entry.title, ago: agoText(entry.suspendedAt) })),
      song: song ? { title: song.title, artist: song.artist ?? "", art: song.art ? toSrc(song.art) : null, line, nextLine,
        playing: song.state === "playing" } : null,
      game: game ? { name: game.name, art: (() => { const path = art(game.art?.hero) ?? art(game.art?.cover); return path ? toSrc(path) : null; })(),
        fps: reading ? Math.round(reading.fps) : null, low: reading ? reading.low : null, frameMs: reading ? reading.frameMs : null,
        minutes: session?.startedAt ? Math.max(0, Math.floor((Date.now() / 1000 - session.startedAt) / 60)) : null } : null,
      film: film ? { title: film.title ?? "", detail: film.detail ?? film.source ?? null, left: timeLeft(film.position, film.duration),
        ends: endsAt(film.position, film.duration, now, hour12), next: film.upNext?.[0]?.title ?? null,
        nextIn: film.nextIn != null ? `Starts by itself · ${Math.ceil(film.nextIn / 60)} min` : null } : null,
      trouble: trouble && troubleShows(trouble.at, now.getTime()) ? { title: trouble.title, line: trouble.line } : null,
      tint: null,
    };
    useSecond.setState({ dockWord: t(dockWord(page, !!pin && page === pin)) });
    // "Then black, or off": a monitor that sleeps over the cable sleeps once the dock goes black, and wakes with it.
    const canSleep = !!useSecond.getState().monitor?.canSleep;
    if (feed.idle === "black" && canSleep && !slept.current) { slept.current = true; void monitorDo("sleep").catch(() => { slept.current = false; }); }
    else if (feed.idle !== "black" && slept.current) { slept.current = false; void monitorDo("wake").catch(() => {}); }
    if (sameFeed(sent.current, feed) && Date.now() - lastSent.current < 10_000) return;
    sent.current = feed;
    lastSent.current = Date.now();
    void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", "core-dock-feed", feed)).catch(() => {});
  }, [draws, tick, pin, look, beside, game, session, player, pip, weather, suspended, reading, trouble, hour12, games, lyrics]);
  return null;
}
