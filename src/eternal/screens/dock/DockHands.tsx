// Core 3.4.0 (his 3.3.0 tour 10, 11 and 12; board M34Dock, signed off 27 Dec): the main window's new side of the dock,
// beside DockFeed.tsx (whose own logic the steady slice keeps). Three jobs:
// - the speed check runs by itself, once, in the first game played with the monitor on (tour 11, his answer: "it comes on by
//   itself once its speed check passes"); if it costs frames the dock stays off beside games and says so;
// - what the dock shows beside a game and in his hands: achievements, friends, notices, open windows, and while a game starts
//   its name and art (tour 10), sent as "core-dock-extra" at most once a second, only when it changed;
// - what a controller on the monitor asks for ("core-dock-action" from the dock's window): play or pause, next, previous,
//   a window brought to the TV, Friends opened. The dock's window only draws and asks; the work is done here.
// Without the monitor this isn't mounted (DockFeed renders DockGone), so Core is exactly as today.
import { useEffect, useRef } from "react";
import { isTauri, toSrc } from "../../../api";
import { t } from "../../../i18n";
import { noticeText, notify, useNotifications } from "../../../notifications";
import { gamesRunning, launch, openGameDetails, switchTo, useStore } from "../../../store";
import { coreLog } from "../../downloads/log";
import { useAchievementLists } from "../../achievements/data";
import { usePipState, sendPipCommand } from "../../media/pip";
import { player } from "../../music/player";
import { usePlayerState } from "../../music/playerEngine";
import { useFps } from "../../perf/state";
import { agoText, resumeGame, useSuspendedGames } from "../../resume/api";
import { openFriends } from "../../friends/open";
import { useEternal } from "../../settings";
import { steamFriendsFeed } from "../../../steamFriends";
import { openActivitiesPage } from "../../activities/open";
import { openLiveGame } from "../../livetv/liveRequest";
import { shownScores, teamsIn, useScores } from "../../livetv/scores";
import { stateText } from "../../livetv/scoreRules";
import { measureDock, useDock } from "./DockFeed";
import { useDockHands } from "./dockPage";
import { autoCheckDue, startList, timeLeft, type DockExtra, type DockWindow } from "./rules.ts";
import { isAdult, notAdult, notAdultIds } from "../../adult/adult"; // Core 3.5.0 (drawing 61)

const SEND_MS = 1000;
const clock = (seconds: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(seconds * 1000);

/** Tried in this run of Core: a failed start (no frames yet) waits for the next game, never loops. */
let autoTried = false;

export function DockHands() {
  const on = useEternal("dock");
  const gate = useDock((state) => state.gate);
  const shown = useDock((state) => state.shown);
  const running = useStore((state) => state.running);
  const games = useStore((state) => state.games);
  const launching = useStore((state) => state.launching);
  const session = gamesRunning({ running, games })[0];
  const game = session ? games.find((entry) => entry.id === session.id) : undefined;
  const lists = useAchievementLists((state) => state.lists);
  const history = useNotifications((state) => state.history);
  const pip = usePipState();
  const music = usePlayerState(shown);
  const suspended = useSuspendedGames();
  const scores = useScores((state) => state.history);
  const hands = useDockHands((state) => state.players.length > 0);
  const sent = useRef("");

  // ---- Tour 11: the speed check by itself, in the first game with the monitor on ----
  const waiting = on && !!game && gate?.cost == null && !autoTried;
  useFps(waiting); // PresentMon reads the game's frames for the check
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      const state = useDock.getState();
      const now = useStore.getState();
      const live = gamesRunning(now)[0];
      if (!autoCheckDue({ on, monitor: true, game: !!live && !now.launching, playedSeconds: live?.startedAt ? Date.now() / 1000 - live.startedAt : null,
        measured: state.gate?.cost != null, tried: autoTried, measuring: state.measuring, hands: useDockHands.getState().players.length > 0 })) return;
      autoTried = true;
      coreLog("info", "[core:dock] the speed check runs by itself, beside the first game played with the monitor on");
      void measureDock().then((result) => {
        if (result.passed) notify(t("The monitor stays on beside your games now"), "good", "system", false, { detail: t("It cost the game almost nothing") });
        else notify(t("The monitor stays off beside games"), "info", "system", false,
          { detail: result.cost != null ? t("It cost {n}% of each frame. You can check again from the Screens card.", { n: Math.max(0, result.cost).toFixed(1) }) : t("The game didn't draw steadily enough to tell") });
      }, (error) => {
        autoTried = false; // no frames yet, or the game ended: the next game tries again
        coreLog("info", `[core:dock] the speed check couldn't run yet: ${String(error)}`);
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [waiting, on]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- What the dock shows beside a game and in his hands ----
  useEffect(() => {
    if (!shown && !launching) return;
    const send = () => {
      const extra = buildExtra();
      const text = JSON.stringify(extra);
      if (text === sent.current) return;
      sent.current = text;
      void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", "core-dock-extra", extra)).catch(() => {});
    };
    send();
    const timer = window.setInterval(send, SEND_MS);
    return () => window.clearInterval(timer);

    function buildExtra(): DockExtra {
      const state = useStore.getState();
      const art = (list: string[] | undefined) => { const path = list?.find(Boolean); return path ? toSrc(path) : null; };
      // Core 3.5.0 (drawing 61, review): the monitor hears nothing of an adult game: not its achievements, its window, its
      // Quick Resume entry or its launch.
      const shownGame = game && !isAdult(game) ? game : undefined;
      const kept = shownGame ? lists[shownGame.id] : undefined;
      const unlocked = kept?.list.filter((item) => item.unlocked).sort((a, b) => (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0)) ?? [];
      const summary = shownGame?.achievements;
      const achievements = shownGame && summary && summary.total > 0 ? {
        unlocked: summary.unlocked, total: summary.total, last: unlocked[0]?.name ?? null, lastAt: unlocked[0]?.unlockedAt ? clock(unlocked[0].unlockedAt) : null,
      } : null;
      const friends = (steamFriendsFeed.get().friends ?? []).filter((friend) => friend.status !== "offline")
        .sort((a, b) => Number(!!b.game) - Number(!!a.game)).slice(0, 8)
        .map((friend) => ({ key: friend.key, name: friend.name, avatar: friend.avatar ?? null, line: friend.game ? t("In {game}", { game: friend.game }) : t("Online"), playing: !!friend.game }));
      const notices = history.slice(0, 8).map((notice) => ({ id: notice.id, title: noticeText(notice), line: notice.media?.detail ?? agoText(notice.at) }));
      const windows: DockWindow[] = [];
      for (const live of gamesRunning(state)) {
        const entry = state.games.find((item) => item.id === live.id);
        if (entry && !isAdult(entry)) windows.push({ id: `game:${entry.id}`, kind: "game", name: entry.name, line: t("On the TV"), art: art(entry.art.hero) ?? art(entry.art.cover) });
      }
      if (pip.active) windows.push({ id: "film", kind: "film", name: pip.title || t("Picture in picture"),
        line: [pip.playing === false ? t("Paused") : null, timeLeft(pip.position, pip.duration)].filter(Boolean).join(", ") || t("Playing"), art: null });
      for (const entry of suspended.filter((item) => !isAdult(item.id)).slice(0, 3)) {
        const known = state.games.find((item) => item.id === entry.id);
        windows.push({ id: `resume:${entry.id}`, kind: "resume", name: known?.name ?? entry.title, line: t("Suspended {ago}", { ago: agoText(entry.suspendedAt) }),
          art: known ? art(known.art.hero) ?? art(known.art.cover) : null });
      }
      const launch = launching ? (() => {
        const entry = state.games.find((item) => item.id === launching.id);
        return entry && !isAdult(entry) ? { name: entry.name, art: art(entry.art.hero) ?? art(entry.art.cover) } : null;
      })() : null;
      const song = music.current;
      // Core 3.5.0 (board T34Dock): Home's own two: tonight's game from Live TV's scores, and three games to start on the TV.
      const first = shownScores()[0]?.game;
      const tonight = first ? { title: t("{away} at {home}", { away: first.away.name, home: first.home.name }),
        line: stateText(first, (seconds) => t("Tonight at {time}", { time: clock(seconds) })) } : null;
      const start = startList(notAdult(state.games), notAdultIds(suspended.map((entry) => entry.id)), Date.now()) /* 3.5.0: never an adult game */
        .map(({ game: entry, line }) => ({ id: entry.id, name: entry.name, line: t(line), art: art(entry.art.hero) ?? art(entry.art.cover) }));
      return { achievements, friends, notices, windows: windows.slice(0, 3), launch, tonight, start,
        songAt: song && song.duration > 0 ? Math.min(1, Math.max(0, song.position / song.duration)) : null };
    }
  }, [shown, launching, game, lists, history, pip, music, suspended, scores]);

  // Core 3.5.0 (T34Dock, "With a film on the monitor, its pause and time line take the controller"): Rust sends a controller's
  // presses here while a film opened on the monitor has it (dock_pad.rs).
  useEffect(() => {
    if (!isTauri) return;
    let off = () => {};
    let live = true;
    void import("@tauri-apps/api/event").then(({ listen }) => listen<{ press: string }>("core-dock-film-pad", ({ payload }) => {
      const press = payload?.press ?? "";
      if (press === "a" || press === "x") runDockAction("window:film");
      else if (press === "left") runDockAction("film:back");
      else if (press === "right") runDockAction("film:forward");
    })).then((stop) => { if (live) off = stop; else stop(); }, () => {});
    return () => { live = false; off(); };
  }, []);
  // The red edge and the ring land with the controller: the log says when the dock is answering one.
  useEffect(() => { if (hands) coreLog("info", "[core:dock] a controller is on the monitor: the dock answers it"); }, [hands]);

  // Friends while the dock shows: the list stays fresh (the Friends page does the same while it's open).
  useEffect(() => {
    if (!shown) return;
    const stop = steamFriendsFeed.show(() => true);
    void steamFriendsFeed.refresh();
    const timer = window.setInterval(() => void steamFriendsFeed.refresh(), 30_000);
    return () => { window.clearInterval(timer); stop(); };
  }, [shown]);

  // ---- What a controller on the monitor asks for ----
  useEffect(() => {
    if (!isTauri) return;
    let off = () => {};
    let live = true;
    void import("@tauri-apps/api/event").then(({ listen }) => listen<{ action: string }>("core-dock-action", ({ payload }) => runDockAction(payload?.action ?? "")))
      .then((stop) => { if (live) off = stop; else stop(); }, () => {});
    return () => { live = false; off(); };
  }, []);
  return null;
}

/** One press from the dock, done in the main window. Logged, so his log says what the dock asked for. */
export function runDockAction(action: string) {
  coreLog("info", `[core:dock] the dock asked: ${action.replace(/:.*/, "")}`);
  if (action === "music:toggle") return player.toggle();
  if (action === "music:next") return player.next();
  if (action === "music:previous") return player.previous();
  if (action === "friends:open") return openFriends("steam");
  if (action === "window:film") return sendPipCommand("play-pause");
  // Core 3.5.0 (board T34Dock): Home's cards, and a film's time line.
  if (action === "film:back") return sendPipCommand("back-10");
  if (action === "film:forward") return sendPipCommand("forward-10");
  if (action === "notices:open") return openActivitiesPage();
  if (action === "tonight:watch") { const first = shownScores()[0]?.game; if (first) openLiveGame(teamsIn(first)); return; }
  if (action.startsWith("start:") || action.startsWith("page:")) {
    const id = action.slice(action.indexOf(":") + 1);
    const game = useStore.getState().games.find((entry) => entry.id === id);
    if (!game) return;
    // Starting any game gives every controller back to the TV (launcher.rs); its page opens on the TV.
    return void (action.startsWith("start:") ? launch(game) : openGameDetails(game));
  }
  if (action.startsWith("window:game:")) return void switchTo(action.slice("window:game:".length));
  if (action.startsWith("window:resume:")) return void resumeGame(action.slice("window:resume:".length));
}
