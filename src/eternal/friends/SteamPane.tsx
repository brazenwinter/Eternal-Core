// Core 3.3.0 (boards T25Friends, T25FriendsChat): the Steam page of Friends, in the shape of Discord's: who's on and what
// they play, one-to-one messages, the call in the corner, and Steam's own notification switches. The list is Aster's
// (steamFriends.ts, the sign-in he has); messages and calls go through the Steam app running on this PC (Aster's
// steam_chat.rs), which needs "Let Core run Steam updates" on. What stands in the way is said in a line, with the button
// that helps. Aster's rules stay: plain text up to 500 characters, one friend at a time, and only while Core's own window
// is in front, so over a game the page says so instead of offering to write.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useReducedMotion } from "motion/react";
import { DiscordIcon } from "../../components/DiscordParts";
import { FilterRibbon } from "../../components/FilterRibbon";
import { useHints, type Hint } from "../../components/Hints";
import { SectionRibbon } from "../../components/SectionRibbon";
import { SetupScroll } from "../../components/SetupScroll";
import { FriendScene, useCall, useChat, type History } from "../../components/SteamFriendsWidget";
import { TextPrompt } from "../../components/TextPrompt";
import { ToggleMark } from "../../design";
import { language, t } from "../../i18n";
import { setSteamFriendNotify } from "../../steamFriendNotices";
import { steamFriendNotifySettings, type SteamFriendNotifySettings } from "../../steamFriendNoticeModel";
import { useSteamFriends } from "../../steamFriends";
import { libraryGame, type FriendView } from "../../steamFriendsModel";
import { openGameDetails, openSignIn, toast, useStore } from "../../store";
import { clockTime, dayKey, dayLabel } from "../activities/timeRules";
import { useMeanings } from "../controls/useMeanings";
import { useStickScroll } from "../controls/useStickScroll";
import { core } from "../coreApi";
import { refreshSteamTools, setSteamRemoteControl, useSteamTools } from "../devices/steam";
import { setEternal, useEternal } from "../settings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { useColumns } from "./columns";
import {
  chatBubbles, conversationOrder, coreSteamNotify, rememberChat, ROWS_STEP, rowsDrawn, steamBlock, STEAM_QUICK_REPLIES, STEAM_TEXT_LIMIT, steamTextProblem,
  type FriendsPlace, type UnreadChat,
} from "./friendsRules";
import { openFriends, showService, useFriendsPage, useSteamFriendsOn } from "./open";
import { CallDock, callSteamFriend, FriendBones, FriendColumn, FriendFace, FriendRow, FriendState, presenceText, type Leave, type RowPerson, type StateAction } from "./parts";
import { sawSteamChat, useSteamEventState, useSteamUnread } from "./steamEvents";

const TABS: readonly { id: FriendsPlace; label: string }[] = [
  { id: "friends", label: "Friends" }, { id: "messages", label: "Messages" }, { id: "settings", label: "Notifications" }];

export const steamPerson = (friend: FriendView, line?: string): RowPerson => ({ key: friend.key, name: friend.name, avatar: friend.avatar, status: friend.status,
  playing: friend.playing, line: line ?? (friend.playing ? friend.title || t("In game") : presenceText(friend.status)) });

// The chats opened here lately, newest first: the friend's opaque key, never a name or a word.
const RECENT = "core.friends.steamRecent";
function readRecent(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
    return Array.isArray(kept) ? kept.filter((key): key is string => typeof key === "string" && /^[0-9a-f]{18}$/.test(key)).slice(0, 20) : [];
  } catch { return []; }
}

/** What Core knows of the Steam app on this PC, looked at again while a page that needs it shows. */
function useSteamLink(active: boolean) {
  const state = useSteamTools((tools) => tools.state);
  const restarting = useSteamTools((tools) => tools.restarting);
  useEffect(() => {
    if (!active) return;
    void refreshSteamTools();
    const timer = window.setInterval(() => void refreshSteamTools(), 10_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return { block: steamBlock(state), restarting };
}

const sending = new Set<string>();

export function SteamPane({ active, priority, embedded }: {
  active: boolean; priority: number;
  /** Drawn in the Control Center (Start on the card). */
  embedded?: { leave: Leave; onExit: () => void };
}) {
  const root = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const reduced = !!useReducedMotion();
  const signedIn = useSteamFriendsOn();
  const { place, steamChat } = useFriendsPage();
  const feed = useSteamFriends(root);
  const views = feed.views;
  const unread = useSteamUnread(active && signedIn, root);
  const newest = useSteamEventState((state) => state.events?.messages.find((entry) => entry.key === steamChat)?.at);
  const { block, restarting } = useSteamLink(active && signedIn);
  const call = useCall();
  const [recent, setRecent] = useState(readRecent);
  const [drawn, setDrawn] = useState(ROWS_STEP);
  const [sheet, setSheet] = useState<FriendView | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [writing, setWriting] = useState<string | null>(null); // the friend the open prompt writes to
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  // Over a game the Control Center is a window of its own: Steam takes nothing from there.
  const [overGame, setOverGame] = useState(false);
  useLayoutEffect(() => { setOverGame(!!root.current && root.current.ownerDocument !== document); }, []);

  const friend = views?.find((entry) => entry.key === steamChat);
  const { chat, refresh } = useChat(place === "messages" && !block && friend ? friend.key : "", active && signedIn, root);
  const history = chat?.history;
  const waiting = chat !== undefined && !history;

  // A message that came in after the last read: read the chat again. What is on screen counts as seen here.
  const readAt = useRef<{ key: string; at?: number }>({ key: "" });
  useEffect(() => {
    const before = readAt.current;
    readAt.current = { key: steamChat, at: newest };
    if (before.key === steamChat && newest && newest !== before.at) refresh();
  }, [steamChat, newest]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (active && history && friend) sawSteamChat(friend.key); }, [active, history, friend?.key, newest]); // eslint-disable-line react-hooks/exhaustive-deps

  // The prompt keeps its own recipient: the card can change the open chat while he types.
  const writer = writing ? views?.find((entry) => entry.key === writing) : undefined;
  useEffect(() => { if (writing && views && !writer) setWriting(null); }, [writing, views, writer]);
  const open = active && !sheet && !writing;
  const columns = useColumns(root, { place: "steam:" + place, priority, active: open, reduced, onExit: embedded?.onExit });
  const { focus, focusLater } = columns;
  const go = (action: () => void) => embedded ? embedded.leave(action, false, true) : action();
  const show = (next: FriendsPlace) => { setFailed(""); setDrawn(ROWS_STEP); showService("steam", { place: next }); };

  function openChat(key: string) {
    setFailed("");
    setRecent((old) => {
      const next = rememberChat(old, key);
      try { localStorage.setItem(RECENT, JSON.stringify(next)); } catch { /* for this run only */ }
      return next;
    });
    showService("steam", { place: "messages", steamChat: key });
    focusLater("chat", "write");
  }

  async function send(text: string, to: FriendView | undefined = friend) {
    if (!to) return;
    const { key } = to;
    const problem = steamTextProblem(text);
    if (problem) { toast(t(problem), "warn"); return; }
    if (sending.has(key)) return;
    sending.add(key);
    setBusy(true);
    setFailed("");
    try {
      await invoke("steam_chat_send", { key, text });
      setDraft((all) => all[key]?.trim() === text ? { ...all, [key]: "" } : all); // a quick reply leaves his own draft alone
      refresh();
    } catch {
      // Never sent again by itself: Steam may have delivered it and not said so.
      setDraft((all) => ({ ...all, [key]: all[key] || text }));
      setFailed(key);
      refresh();
    } finally { sending.delete(key); setBusy(false); }
  }

  const byKey = (key?: string) => views?.find((entry) => key === "steam:" + entry.key || key === "now:" + entry.key);
  useMeanings("screen", {
    tabs: (side) => {
      const next = TABS[TABS.findIndex((tab) => tab.id === place) + (side < 0 ? -1 : 1)];
      if (!next) return "edge";
      show(next.id);
      return undefined;
    },
    options: () => {
      const about = focus.options ? byKey(focus.key) : undefined;
      if (!about) return "edge";
      setSheet(about);
      return "silent";
    },
  }, priority, open && signedIn);
  useStickScroll(log, priority, open && place === "messages" && !!history);
  const hints: Hint[] = [];
  if (focus.hint) hints.push(["a", focus.hint]);
  if (focus.options) hints.push(["x", "Options"]);
  if (signedIn) hints.push([["lb", "rb"], "Tabs"]);
  if (focus.index > 0 || embedded) hints.push(["b", "Back"]);
  useHints(hints, priority, open);

  if (!signedIn) return <div ref={root} className={"core-fr" + (embedded ? " is-embedded" : " aster-tab-page")} data-service="steam" onFocus={columns.onFocus}>
    <FriendColumn id="list" area="whole"><FriendState actions={[{ id: "signin", label: t("Sign in to Steam"), run: () => go(() => openSignIn("steam")) }]} /></FriendColumn>
  </div>;

  const online = (views ?? []).filter((entry) => entry.status !== "offline");
  const offline = (views ?? []).filter((entry) => entry.status === "offline");
  const all = [...online, ...offline];
  const conversations = place === "messages" ? conversationOrder(views ?? [], unread, recent, steamChat || undefined) : [];
  const unreadOf = new Map(unread.map((entry): [string, UnreadChat] => [entry.key, entry]));
  const items = TABS.map(({ id, label }) => ({ id, label: t(label), count: id === "friends" ? views && online.length : id === "messages" ? unread.length || undefined : undefined }));
  const noFriends = feed.failed && !views ? <FriendState title={t("Steam's friends list didn't answer.")} actions={[{ id: "retry", label: t("Try again"), run: feed.retry }]} />
    : !views ? <FriendBones /> : !views.length ? <FriendState title={t("No Steam friends yet")} /> : null;

  const sheetRows = (about: FriendView): SheetRow[] => {
    const game = about.libraryId ? useStore.getState().games.find((entry) => entry.id === about.libraryId) : undefined;
    return [...(place !== "messages" || steamChat !== about.key ? [{ id: "chat", label: t("Open chat"), icon: <DiscordIcon name="message" />, run: () => openChat(about.key) }] : []),
      ...(place === "messages" && steamChat === about.key && !overGame && history?.canVoice && !call.active
        ? [{ id: "call", label: t("Call"), icon: <DiscordIcon name="phone" />, run: () => void callSteamFriend(about.key) }] : []),
      ...(game ? [{ id: "game", label: t("Game details"), sub: game.name, icon: SHEET_ICONS.library, run: () => go(() => openGameDetails(game)) }] : []),
      { id: "notices", label: t("Steam notifications"), icon: <DiscordIcon name="bell" />, run: () => show("settings") }];
  };

  const drawRow = (event: React.FocusEvent) => {
    columns.onFocus(event);
    const key = (event.target as HTMLElement).dataset?.frKey;
    const list = place === "friends" ? all : place === "messages" ? conversations : [];
    const at = list.findIndex((entry) => "steam:" + entry.key === key);
    if (at >= 0) setDrawn((old) => rowsDrawn(old, at, list.length));
  };
  const rows = (list: FriendView[], from: number) => list.slice(0, Math.max(0, drawn - from)).map((entry) =>
    <FriendRow key={entry.key} person={steamPerson(entry)} id={"steam:" + entry.key} hint="Message" unread={unreadOf.get(entry.key)?.count} onPress={() => openChat(entry.key)} />);

  function friendsPage() {
    const playing = online.filter((entry) => entry.playing).slice(0, 6);
    return <>
      <FriendColumn id="list" area="list">
        <SetupScroll label={t("Friends")} frameClassName="is-panel-list core-fr-frame" className="core-fr-scroll">
          {noFriends ?? <>
            <h3 className="core-fr-label">{t("Online, {count}", { count: online.length })}</h3>
            {online.length ? rows(online, 0) : <p className="core-fr-none">{t("Nobody's on right now")}</p>}
            {offline.length > 0 && <h3 className="core-fr-label">{t("Offline, {count}", { count: offline.length })}</h3>}
            {rows(offline, online.length)}
          </>}
        </SetupScroll>
      </FriendColumn>
      <div className="core-fr-under" data-fr-col="list"><CallDock active={active} /></div>
      <FriendColumn id="now" area="side" title={t("Active now")}>
        <SetupScroll label={t("Active now")} frameClassName="is-panel-list core-fr-frame" className="core-fr-scroll">
          {playing.length ? playing.map((entry) => <button key={entry.key} type="button" className="core-fr-card" data-fr-item="" data-fr-key={"now:" + entry.key}
            data-fr-hint="Message" data-fr-options="" onClick={() => openChat(entry.key)}>
            <span className="core-fr-who"><FriendFace name={entry.name} src={entry.avatar} status={entry.status} playing /><strong dir="auto">{entry.name}</strong></span>
            <span className="core-fr-what"><span className="core-fr-art is-wide" aria-hidden="true"><FriendScene key={entry.key + ":" + (entry.appid ?? "")} person={entry} /></span>
              <span className="core-fr-copy"><strong dir="auto">{entry.title || t("In game")}</strong>{entry.libraryId && <small>{t("You have it too")}</small>}</span></span>
          </button>) : views && <p className="core-fr-none">{t("Friends in a game show here")}</p>}
        </SetupScroll>
      </FriendColumn>
    </>;
  }

  /** What Steam's messages wait for, with the way to get it. */
  function blocked() {
    const start: StateAction = { id: "start", label: t("Start Steam"), run: () => {
      void core("steam_controller_start_steam").catch(() => toast(t("Steam didn't start"), "warn")).then(() => void refreshSteamTools()); } };
    return block === "missing" ? <FriendState title={t("Steam isn't on this PC")} body={t("Messages and calls go through the Steam app.")} />
      : block === "switch" ? <FriendState title={t("Turn on “Let Core run Steam updates”")}
        body={t("Messages and calls go through the Steam app on this PC, with the switch your Steam updates use. While it's on, other programs on this PC can operate your signed-in Steam.")}
        actions={[{ id: "turnon", label: t("Turn it on"), run: () => go(() => void setSteamRemoteControl(true)) }]} />
      : <FriendState title={t("Steam is closed")} body={t("Messages and calls go through the Steam app.")} actions={restarting ? [] : [start]} wait={restarting ? t("Steam is starting") : undefined} />;
  }

  function chatPage() {
    if (!friend) return <FriendState title={t("Choose a friend")} body={t("Their messages open here.")} />;
    const text = draft[friend.key] ?? "";
    const canCall = !!history?.canVoice && !call.active && !overGame;
    return <>
      <header className="core-fr-chat-head">
        <FriendFace name={friend.name} src={friend.avatar} status={friend.status} playing={friend.playing} />
        <span className="core-fr-copy"><strong dir="auto">{friend.name}</strong>
          <small dir="auto" className={friend.playing ? "is-playing" : undefined}>{friend.playing ? t("Playing {game}", { game: friend.title || t("a game") }) : presenceText(friend.status)}</small></span>
        {history?.elsewhere && <small className="core-fr-aside">{t("In a Steam call somewhere else")}</small>}
        {call.failed === friend.key && !call.active && <small className="core-fr-aside" role="alert">{t("The call didn't start")}</small>}
        {canCall && <button type="button" className="core-fr-button" data-fr-item="" data-fr-key="call" data-fr-hint="Call" aria-disabled={!!call.pending}
          onClick={() => { if (!call.pending) void callSteamFriend(friend.key); }}><DiscordIcon name="phone" />{t(call.pending ? "Calling…" : "Call")}</button>}
      </header>
      {waiting ? <FriendState title={t("Steam didn't answer")} body={t("Steam may still be starting. If this stays, restart Steam.")} actions={[
          { id: "retry", label: t("Try again"), run: refresh },
          { id: "restart", label: t("Restart Steam"), run: () => go(() => useSteamTools.setState({ restartAsk: "remote" })) }]} />
        : !history ? <div className="core-fr-log is-waiting"><FriendBones count={4} /></div>
        : <ChatLog key={friend.key} box={log} history={history} />}
      {history && (overGame ? <div className="core-fr-write is-note">
          <span>{t("Steam sends only while Core is in front.")}</span>
          <button type="button" className="core-fr-button" data-fr-item="" data-fr-key="write" data-fr-hint="Open" onClick={() => go(() => openFriends("steam", { steamChat: friend.key }))}>{t("Write in Core")}</button>
        </div>
        : !history.canSend ? <div className="core-fr-write is-note"><span>{t("Steam doesn't let you write to {name} right now.", { name: friend.name })}</span></div>
        : <div className="core-fr-write">
          {failed === friend.key && <small role="alert">{t("Steam didn't confirm it. Look above before you send it again.")}</small>}
          <div className="core-fr-quick">{STEAM_QUICK_REPLIES.map((reply) => <button key={reply} type="button" className="core-fr-chip" data-fr-item="" data-fr-key={"quick:" + reply}
            data-fr-hint="Send" aria-disabled={busy} onClick={() => { if (!busy) void send(t(reply)); }}>{t(reply)}</button>)}</div>
          <button type="button" className="core-fr-field" data-fr-item="" data-fr-key="write" data-fr-hint="Write" data-fr-entry="" aria-disabled={busy} onClick={() => { if (!busy && friend) setWriting(friend.key); }}>
            <DiscordIcon name="keyboard" /><span dir="auto">{busy ? t("Sending…") : text || t("Write a message")}</span></button>
        </div>)}
    </>;
  }

  function messagesPage() {
    if (block) return <FriendColumn id="list" area="whole">{blocked()}</FriendColumn>;
    return <>
      <FriendColumn id="list" area="list" title={t("Messages")}>
        <SetupScroll label={t("Messages")} frameClassName="is-panel-list core-fr-frame" className="core-fr-scroll">
          {noFriends ?? (conversations.length ? conversations.slice(0, drawn).map((entry) => {
            const wrote = unreadOf.get(entry.key);
            return <FriendRow key={entry.key} person={steamPerson(entry, wrote ? wrote.text ?? t("New message") : undefined)} id={"steam:" + entry.key} hint="Open chat"
              unread={wrote?.count} current={entry.key === steamChat} onPress={() => openChat(entry.key)} />;
          }) : <FriendState title={t("Nobody's on right now")} body={t("Everyone is on the Friends tab.")} />)}
        </SetupScroll>
      </FriendColumn>
      <div className="core-fr-under" data-fr-col="list"><CallDock active={active} /></div>
      <FriendColumn id="chat" area="chat">{chatPage()}</FriendColumn>
    </>;
  }

  return <div ref={root} className={"core-fr" + (embedded ? " is-embedded" : " aster-tab-page")} data-service="steam" onFocus={drawRow}>
    {embedded ? <FilterRibbon items={items} value={place} label="Steam" onSelect={show} buttons={["lb", "rb"]} showAll />
      : <SectionRibbon active={open} preserveSpace={false} items={items} value={place} label="Steam" onSelect={show} showAll />}
    <div key={place} className={"core-fr-stage is-" + place}>
      {place === "messages" ? messagesPage() : place === "settings" ? <SteamNotices active={active} /> : friendsPage()}
    </div>
    <OptionsSheet open={!!sheet} title={sheet?.name} context="Steam" sections={[{ rows: sheet ? sheetRows(sheet) : [] }]} onClose={() => setSheet(null)}
      priority={embedded ? priority + 5 : undefined} host={embedded ? root.current?.ownerDocument : undefined} />
    {writer && <TextPrompt key={writer.key} title={writer.name} hint={t("Up to {count} characters, plain text. Steam sends it as you.", { count: STEAM_TEXT_LIMIT })}
      initial={draft[writer.key] ?? ""} maxLength={STEAM_TEXT_LIMIT} inputPriority={embedded ? priority + 6 : undefined} passHome
      onDone={(value) => {
        setWriting(null);
        focusLater("chat", "write");
        if (value === null) return;
        const text = value.trim();
        setDraft((old) => ({ ...old, [writer.key]: text }));
        if (text) void send(text, writer);
      }} />}
  </div>;
}

/** The chat itself: his bubbles on the right, theirs on the left, the time under the last of a run. */
function ChatLog({ history, box }: { history: History; box: React.RefObject<HTMLDivElement | null> }) {
  const games = useStore((state) => state.games);
  const format = useStore((state) => state.settings?.aster?.timeFormat);
  const end = useRef(true);
  const now = Date.now();
  const bubbles = useMemo(() => chatBubbles(history.messages, (seconds) => dayKey(seconds * 1000, Date.now())), [history]);
  useLayoutEffect(() => {
    const node = box.current;
    if (node && end.current) node.scrollTop = node.scrollHeight;
  }, [bubbles, box]);
  return <div ref={box} className="core-fr-log" role="log" aria-label={t("Messages")} tabIndex={-1} data-fr-item="" data-fr-log="" data-fr-key="log"
    onScroll={(event) => { const node = event.currentTarget; end.current = node.scrollHeight - node.clientHeight - node.scrollTop < 8; }}>
    <div className="core-fr-lines">
      {!bubbles.length && <p className="core-fr-none">{t("No messages yet")}</p>}
      {bubbles.map((line, at) => {
        const day = dayKey(line.timestamp * 1000, now);
        const game = line.invite ? libraryGame(games, line.invite)?.name : undefined;
        return <div key={line.timestamp + ":" + at} className={"core-fr-line" + (line.mine ? " is-mine" : "")}>
          {line.day && <span className="core-fr-day">{day === "today" || day === "yesterday" ? t(dayLabel(day, now)) : dayLabel(day, now, language())}</span>}
          <p dir="auto">{line.invite ? <>{game ? t("Game invite: {game}", { game }) : t("Game invite")}{!line.mine && <small>{t("Accept it in Steam")}</small>}</> : line.text}</p>
          {line.time && <time>{clockTime(line.timestamp * 1000, format, language())}</time>}
        </div>;
      })}
    </div>
  </div>;
}

const SWITCHES: readonly { id: keyof SteamFriendNotifySettings | "starts"; label: string; sub?: string }[] = [
  { id: "messages", label: "Messages" },
  { id: "chats", label: "Calls and group chats", sub: "A friend calls you, or invites you to a group" },
  { id: "games", label: "Game invites" },
  { id: "online", label: "A friend comes online" },
  { id: "starts", label: "A friend starts a game" },
];
/** Steam's own switches: Aster's four (one setting with Settings › Notifications) and Core's one. */
function SteamNotices({ active }: { active: boolean }) {
  const saved = useStore((state) => state.settings?.aster?.steamFriendNotify);
  const starts = useEternal("steamFriendStarts") === true;
  const now = steamFriendNotifySettings(coreSteamNotify(saved, true));
  return <>
    <FriendColumn id="list" area="whole">
      <SetupScroll label={t("Notifications")} frameClassName="is-panel-list core-fr-frame" className="core-fr-scroll">
        {SWITCHES.map(({ id, label, sub }) => {
          const on = id === "starts" ? starts : now[id];
          return <button key={id} type="button" role="switch" aria-checked={on} className="core-fr-row is-switch" data-fr-item="" data-fr-key={"notify:" + id} data-fr-hint={on ? "Turn off" : "Turn on"}
            onClick={() => void (id === "starts" ? setEternal({ steamFriendStarts: !on }) : setSteamFriendNotify({ [id]: !on }))}>
            <span className="core-fr-copy"><strong>{t(label)}</strong>{sub && <small>{t(sub)}</small>}</span><ToggleMark on={on} />
          </button>;
        })}
        <p className="core-fr-none">{t("Quiet while a game runs. They show right under the time and date.")}</p>
      </SetupScroll>
    </FriendColumn>
    <div className="core-fr-under" data-fr-col="list"><CallDock active={active} /></div>
  </>;
}
