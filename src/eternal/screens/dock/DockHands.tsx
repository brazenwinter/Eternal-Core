// Core 3.4.0 (his 3.3.0 tour 10, 11 and 12; board M34Dock, signed off 27 Dec): the main window's new side of the dock,
// beside DockFeed.tsx. Its jobs:
// - the speed check runs by itself in the first game played with the monitor on (tour 11, his answer: "it comes on by itself
//   once its speed check passes"); if it costs frames the dock stays off beside games and says so;
// - what the dock's own pages show (Core 4.0.0: one channel each, at most once a second and only when it changed):
//   "core-dock-now" (achievements, open windows, a game starting, tonight's game, games to start, two friends),
//   "core-dock-friends" (board T35Monitor: friends on Steam, Xbox and Discord, what can be done with each) and
//   "core-dock-notices" (each notice with what A does);
// - what a controller on the monitor asks for (DOCK_ACTION_EVENT from the dock's window): music, a window brought to the TV, a
//   game started, a message sent, a notice done or cleared, a page kept, one of his three monitor settings. The dock's window
//   only draws and asks; the work is done here. Other slices' feeders take their own prefixes ("guide:", "play:", "room:").
// Core 4.0.0 (his 3.5.0 tour, item 23): a controller moved during the check no longer breaks it (dock.rs owns the window while
// it runs), and a check that couldn't measure is tried once more in the next game, which Core says once.
// Without the monitor this isn't mounted (DockFeed renders DockGone), so Core is exactly as today.
import { useEffect, useRef } from "react";
import { isTauri, toSrc } from "../../../api";
import { t } from "../../../i18n";
import { noticeText, notify, removeNotification, useNotifications } from "../../../notifications";
import { gamesRunning, launch, openGameDetails, switchTo, useStore } from "../../../store";
import { coreLog } from "../../downloads/log";
import { useAchievementLists } from "../../achievements/data";
import { usePipState, sendPipCommand } from "../../media/pip";
import { player } from "../../music/player";
import { usePlayerState } from "../../music/playerEngine";
import { useFps } from "../../perf/state";
import { agoText, resumeGame, useSuspendedGames } from "../../resume/api";
import { openFriends } from "../../friends/open";
import { xboxChatOf } from "../../friends/noticeOpen";
import { readXboxFriends, useXboxFeed } from "../../friends/xbox";
import { sendXboxMessage, useXboxMessages, xboxMessagesOn } from "../../friends/xboxMessages";
import { steamUnreadNow } from "../../friends/steamEvents";
import { eternalSettings, setEternal, useEternal } from "../../settings";
import { steamFriendsFeed } from "../../../steamFriends";
import { discordSnapshot, openDiscordTab, queueDiscordPerson } from "../../../discord";
import { startListening, useVoice } from "../../search/voice";
import { openActivitiesPage } from "../../activities/open";
import { openLiveGame } from "../../livetv/liveRequest";
import { shownScores, teamsIn, useScores } from "../../livetv/scores";
import { stateText } from "../../livetv/scoreRules";
import { measureDock, useDock } from "./DockFeed";
import { useDockHands, useDockKept, useDockReady } from "./dockPage";
import { autoCheckDue, CHAT_CHOICES, FIRST_CHOICES, friendOrder, NEWS_CHOICES, noticeAct, startList, timeLeft, type DockExtra, type DockFriend,
  type DockFriendsData, type DockNoticesData, type DockWindow } from "./rules.ts";
import { DOCK_ACTION_EVENT } from "./pages/contract.ts";
import { isAdult, notAdult, notAdultIds } from "../../adult/adult"; // Core 3.5.0 (drawing 61)

const SEND_MS = 1000;
const clock = (seconds: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(seconds * 1000);

/** Core 4.0.0 (tour 23): the game session the check last tried in (its id and start), so it tries at most once in each game; a
 *  check that couldn't measure is tried once more in the next game (dock.rs decides, `autoSession`), never in a loop. */
let autoTriedIn: string | null = null;

/** Core 4.0.0 (T35Monitor): what the monitor's Friends page last did, for its "Sent" line and "Say it". */
type FriendState = Pick<DockFriendsData, "sent" | "listening" | "heard">;
const friendState: FriendState = { sent: null, listening: null, heard: null };
const friendListeners = new Set<() => void>();
const setFriendState = (patch: Partial<FriendState>) => { Object.assign(friendState, patch); friendListeners.forEach((each) => each()); };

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
  const xbox = useXboxFeed((state) => state.friends);
  const listening = useVoice((state) => state.listening);
  const ready = useDockReady((state) => state.at);
  const sent = useRef<Record<string, string>>({});
  const sentFor = useRef(0);

  // ---- Tour 11, 23: the speed check by itself, beside a game with the monitor on ----
  const sessionKey = session ? `${session.id}:${session.startedAt ?? 0}` : null;
  const waiting = on && !!game && gate?.cost == null && !!sessionKey && autoTriedIn !== sessionKey;
  useFps(waiting); // PresentMon reads the game's frames for the check
  useEffect(() => {
    if (!waiting || !sessionKey) return;
    const timer = window.setInterval(() => {
      const state = useDock.getState();
      const now = useStore.getState();
      const live = gamesRunning(now)[0];
      if (!autoCheckDue({ on, monitor: true, game: !!live && !now.launching, playedSeconds: live?.startedAt ? Date.now() / 1000 - live.startedAt : null,
        measured: state.gate?.cost != null, tried: autoTriedIn === sessionKey, measuring: state.measuring, hands: useDockHands.getState().players.length > 0 })) return;
      autoTriedIn = sessionKey;
      coreLog("info", "[core:dock] the speed check runs by itself beside this game");
      void measureDock(sessionKey).then((result) => {
        if (result.passed) notify(t("The monitor stays on beside your games now"), "good", "system", false, { detail: t("It cost the game almost nothing") });
        else if (result.cost != null) notify(t("The monitor stays off beside games"), "info", "system", false,
          { detail: t("It cost {n}% of each frame. You can check again from the Screens card.", { n: Math.max(0, result.cost).toFixed(1) }) });
        else couldNotMeasure(result.retry === true);
      }, (error) => {
        const text = String(error);
        // Rust says when it will try again ("next game"); else it has tried its twice and stops (never a loop).
        if (/not now|later/i.test(text)) { coreLog("info", `[core:dock] the speed check waits: ${text}`); return; }
        coreLog("info", `[core:dock] the speed check couldn't measure: ${text}`);
        couldNotMeasure(/next game/i.test(text));
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [waiting, on, sessionKey]);

  // ---- What the dock's pages show ----
  useEffect(() => {
    if (!shown && !launching) return;
    // The dock's window came back (it said it listens): every channel is sent once more.
    if (sentFor.current !== ready) { sent.current = {}; sentFor.current = ready; }
    const send = (channel: string, value: unknown) => {
      const text = JSON.stringify(value);
      if (text === sent.current[channel]) return;
      sent.current[channel] = text;
      void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", channel, value)).catch(() => {});
    };
    const sendAll = () => {
      const friends = buildFriends();
      send("core-dock-now", buildNow(friends));
      if (!shown) return;
      send("core-dock-friends", { friends, dot: chatDot(), ...friendState } satisfies DockFriendsData);
      send("core-dock-notices", buildNotices(friends));
    };
    sendAll();
    const timer = window.setInterval(sendAll, SEND_MS);
    friendListeners.add(sendAll);
    return () => { window.clearInterval(timer); friendListeners.delete(sendAll); };

    function buildNow(friends: DockFriend[]): DockExtra {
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
      // Core 3.5.0 (board T34Dock): tonight's game from Live TV's scores, and three games to start on the TV.
      const first = shownScores()[0]?.game;
      const tonight = first ? { title: t("{away} at {home}", { away: first.away.name, home: first.home.name }),
        line: stateText(first, (seconds) => t("Tonight at {time}", { time: clock(seconds) })) } : null;
      const start = startList(notAdult(state.games), notAdultIds(suspended.map((entry) => entry.id)), Date.now()) /* 3.5.0: never an adult game */
        .map(({ game: entry, line }) => ({ id: entry.id, name: entry.name, line: t(line), art: art(entry.art.hero) ?? art(entry.art.cover) }));
      // Now's friends card: two, playing first (M40Page).
      const two = friends.slice(0, 2).map((friend) => ({ key: friend.key, name: friend.name, avatar: friend.avatar, line: friend.line, playing: friend.playing }));
      return { achievements, friends: two, notices: [], windows: windows.slice(0, 3), launch, tonight, start,
        songAt: song && song.duration > 0 ? Math.min(1, Math.max(0, song.position / song.duration)) : null };
    }

    function buildFriends(): DockFriend[] {
      const out: DockFriend[] = [];
      const steamOn = useStore.getState().accounts?.steam?.connected === true;
      for (const friend of steamFriendsFeed.get().friends ?? []) {
        if (friend.status === "offline") continue;
        out.push({ key: `steam:${friend.key}`, net: "steam", name: friend.name, avatar: friend.avatar ?? null,
          line: friend.game ? t("In {game}", { game: friend.game }) : t("Online"), playing: !!friend.game, message: steamOn, join: false });
      }
      const xboxSend = xboxMessagesOn();
      for (const friend of xbox ?? []) {
        if (friend.status === "offline") continue;
        out.push({ key: `xbox:${friend.key}`, net: "xbox", name: friend.name, avatar: friend.avatar ?? null,
          line: friend.game ? t("Playing {game}", { game: friend.game }) : t("Online"), playing: !!friend.game, message: xboxSend, join: false });
      }
      // Discord: what Aster's Discord page read last. Core has no way to send a Discord message from here: Open on the TV only.
      for (const friend of discordSnapshot()?.friends ?? []) {
        if (!friend.status || friend.status === "offline" || friend.bot) continue;
        out.push({ key: `discord:${friend.id}`, net: "discord", name: friend.name, avatar: friend.avatar ?? null,
          line: friend.gameName ? t("Playing {game}", { game: friend.gameName }) : t("Online"), playing: !!friend.gameName, message: false, join: false });
      }
      // Never name an adult game a friend plays here either (3.5.0's rule for every place that shows games).
      const adult = new Set(games.filter((entry) => isAdult(entry)).map((entry) => entry.name.toLowerCase()));
      return friendOrder(out.map((friend) => adult.size && [...adult].some((name) => friend.line.toLowerCase().includes(name))
        ? { ...friend, line: t("Playing"), playing: true } : friend));
    }

    function buildNotices(friends: DockFriend[]): DockNoticesData {
      return { notices: history.filter((notice) => !(notice.media?.gameId && isAdult(notice.media.gameId))).slice(0, 12).map((notice) => {
        const { act, word } = noticeAct(notice);
        const title = noticeText(notice);
        const xboxKey = xboxChatOf(notice);
        const friend = act === "answer" ? (xboxKey ? `xbox:${xboxKey}` : friends.find((entry) => entry.name === title)?.key ?? null) : null;
        const known = !!friend && friends.some((entry) => entry.key === friend && entry.message);
        return { id: notice.id, title, line: notice.media?.detail ?? agoText(notice.at), act: act === "answer" && !known ? "open" : act,
          word: act === "answer" && !known ? t("See it") : t(word), friend: known ? friend : null, gameId: notice.media?.gameId ?? null };
      }) };
    }
  }, [shown, launching, game, lists, history, pip, music, suspended, scores, xbox, ready, games]);

  // "Say it": the friends page shows that Core is listening.
  useEffect(() => { if (!listening && friendState.listening) setFriendState({ listening: null }); }, [listening]);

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

  // Friends while the dock shows: the lists stay fresh (the Friends page does the same while it's open).
  useEffect(() => {
    if (!shown) return;
    const stop = steamFriendsFeed.show(() => true);
    void steamFriendsFeed.refresh();
    void readXboxFriends();
    const timer = window.setInterval(() => { void steamFriendsFeed.refresh(); void readXboxFriends(); }, 30_000);
    return () => { window.clearInterval(timer); stop(); };
  }, [shown]);

  // ---- What a controller on the monitor asks for ----
  useEffect(() => {
    if (!isTauri) return;
    let off = () => {};
    let live = true;
    void import("@tauri-apps/api/event").then(({ listen }) => listen<{ action: string; payload?: unknown }>(DOCK_ACTION_EVENT,
      ({ payload }) => runDockAction(payload?.action ?? "", payload?.payload)))
      .then((stop) => { if (live) off = stop; else stop(); }, () => {});
    return () => { live = false; off(); };
  }, []);
  return null;
}

/** The check couldn't measure (no steady frames, or the dock didn't stay up): one calm notice, never a loop. */
function couldNotMeasure(again: boolean) {
  notify(t("The monitor's speed check didn't finish"), "info", "system", false,
    { detail: again ? t("Core tries again in your next game") : t("You can run it from the Screens card") });
}

/** Other chat waiting (Steam chats, Xbox messages): a dot on the monitor's Friends mark. */
function chatDot(): boolean {
  try {
    const xbox = useXboxMessages.getState().inbox?.conversations.some((row) => row.unread > 0 && !row.mine) ?? false;
    return steamUnreadNow() > 0 || xbox;
  } catch { return false; }
}

/** The dock's own action prefixes (other slices' feeders take "guide:", "play:", "room:" and so on). */
export const DOCK_ACTIONS = ["music:", "friends:", "friend:", "window:", "film:", "notices:", "notice:", "tonight:", "start:", "page:", "dock:"] as const;
const ours = (action: string) => DOCK_ACTIONS.some((prefix) => action.startsWith(prefix));

const KEYS = { dockNews: NEWS_CHOICES, dockChat: CHAT_CHOICES, dockFirstPage: FIRST_CHOICES } as const;
const PAGE_ID = /^[a-z]{2,20}$/;

/** One press from the dock, done in the main window. Logged (its prefix only), so his log says what the dock asked for. */
export function runDockAction(action: string, payload?: unknown) {
  if (!ours(action)) return;
  coreLog("info", `[core:dock] the dock asked: ${action.replace(/:.*/, "")}${action.startsWith("friend:") || action.startsWith("notice:") || action.startsWith("dock:") ? ` (${action.split(":")[1]})` : ""}`);
  const data = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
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
  // ---- Core 4.0.0 (board T35Monitor): Friends on the monitor ----
  if (action.startsWith("friend:")) return friendAction(action.slice("friend:".length), text(data.key), text(data.text));
  if (action === "notice:clear") { const id = text(data.id); if (id) removeNotification(id); return; }
  if (action === "notice:act") return noticeAction(text(data.id));
  // ---- Core 4.0.0 (board M40Strip): the X sheet and the first page ----
  if (action === "dock:keep") {
    const page = text(data.page);
    useDockKept.setState({ page: page && PAGE_ID.test(page) ? page : null });
    return;
  }
  if (action === "dock:setting") {
    const key = text(data.key) as keyof typeof KEYS;
    const value = text(data.value);
    if (!(key in KEYS) || !(KEYS[key] as readonly string[]).includes(value)) return;
    void setEternal({ [key]: value }).catch(() => coreLog("warn", "[core:dock] a monitor setting wasn't saved"));
    return;
  }
  if (action === "dock:last-page") {
    const gameId = text(data.gameId);
    const page = text(data.page);
    if (!gameId || !PAGE_ID.test(page)) return;
    const game = useStore.getState().games.find((entry) => entry.id === gameId);
    if (!game || isAdult(game)) return;
    const all = { ...(eternalSettings().dockLastPage ?? {}) };
    if (all[gameId] === page) return;
    delete all[gameId];
    all[gameId] = page;
    const keys = Object.keys(all);
    for (const old of keys.slice(0, Math.max(0, keys.length - 200))) delete all[old]; // the newest 200 games
    void setEternal({ dockLastPage: all }).catch(() => {});
  }
}

/** "steam:<key>" → the network and its own key. */
function splitKey(key: string): { net: string; id: string } {
  const at = key.indexOf(":");
  return at < 0 ? { net: "", id: "" } : { net: key.slice(0, at), id: key.slice(at + 1) };
}

/** Message, Say it, Type on the TV, Open on the TV. Joining is never offered: Core reads no sign that a friend's game allows it. */
function friendAction(what: string, key: string, words: string) {
  const { net, id } = splitKey(key);
  if (!id) return;
  if (what === "reply") {
    const clean = words.trim();
    if (!clean || clean.length > 500) return;
    void sendTo(net, id, clean).then((ok) => {
      coreLog(ok ? "info" : "warn", `[core:dock] a message from the monitor ${ok ? "went" : "didn't go"} (${net})`);
      setFriendState({ sent: { key, ok, text: clean, at: Date.now() }, heard: null });
    });
    return;
  }
  if (what === "say") {
    setFriendState({ listening: key, heard: null });
    void startListening((heard) => {
      const clean = heard.trim();
      setFriendState({ listening: null, heard: clean ? { key, text: clean } : null });
    }, "reply", "dictate");
    return;
  }
  if (what === "type" || what === "open") {
    // On the TV: the game there keeps running; Core's Friends page opens on that friend.
    if (net === "steam") openFriends("steam", what === "type" ? { steamChat: id } : {});
    else if (net === "xbox") openFriends("xbox", what === "type" ? { xboxChat: id } : {});
    else if (net === "discord") { queueDiscordPerson(id); openDiscordTab(); }
  }
}

async function sendTo(net: string, id: string, text: string): Promise<boolean> {
  try {
    if (net === "steam") {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("steam_chat_send", { key: id, text });
      return true;
    }
    if (net === "xbox") return (await sendXboxMessage(id, text)) === "sent";
  } catch { /* never sent again by itself: it may have arrived and not said so */ }
  return false;
}

/** A on a notice on the monitor: starting and watching open on the TV; anything else opens Activities there. */
function noticeAction(id: string) {
  const notice = useNotifications.getState().history.find((entry) => entry.id === id);
  if (!notice) return;
  const { act } = noticeAct(notice);
  const gameId = notice.media?.gameId;
  if (act === "start" && gameId) {
    const game = useStore.getState().games.find((entry) => entry.id === gameId);
    if (game && !isAdult(game)) return void launch(game);
  }
  if (act === "watch") { const first = shownScores()[0]?.game; if (first) return openLiveGame(teamsIn(first)); }
  return openActivitiesPage();
}
