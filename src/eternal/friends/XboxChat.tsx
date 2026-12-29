// Core 3.5.0 (tour note 14, board T34Xbox): the Xbox page of Friends with "Xbox messages in Core" on. The same page as
// Discord and Steam (L2 and R2 still turn between them): friends on the left, each with what they play or played last and
// the time of the last message; the chat on the right, with three quick replies and the field. A sends, Y speaks it into
// the field, X opens Options. Core sends only what he presses, and says Sent only once the message shows on Xbox; when it
// doesn't, "It didn't arrive. A sends it again". The way in isn't official: if Xbox closes it, the chat says so calmly and
// the friends stay. Learned from Scarlett, which is credited in docs/eternal/CREDITS.md.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SetupScroll } from "../../components/SetupScroll";
import { DiscordIcon } from "../../components/DiscordParts";
import { TextPrompt } from "../../components/TextPrompt";
import { language, t } from "../../i18n";
import { toast, useStore } from "../../store";
import { clockTime, dayKey, dayLabel } from "../activities/timeRules";
import { useMeanings } from "../controls/useMeanings";
import { useStickScroll } from "../controls/useStickScroll";
import { listenOnce } from "../voice/listen";
import { FriendColumn, FriendFace, FriendRow, FriendState, FriendBones, type RowPerson } from "./parts";
import {
  XBOX_QUICK_REPLIES, XBOX_TEXT_LIMIT, xboxChatFor, xboxMessagesLine, xboxRowLine, xboxTextProblem, xboxUnread, xboxWhen,
  type XboxFriend, type XboxMessage,
} from "./friendsRules";
import { followXboxThread, readXboxInbox, sendXboxMessage, useXboxMessages } from "./xboxMessages";
import { showService, useFriendsPage } from "./open";
import type { ColumnFocus } from "./columns";

/** A row's end time in words: "2 min", "Yesterday", "Tuesday", "Jan 2". */
export function whenText(at: number | null | undefined, now = Date.now()): string | null {
  const when = xboxWhen(at, now);
  if (!when) return null;
  const locale = language();
  if (when.key === "weekday") return new Date(at!).toLocaleDateString(locale, { weekday: "long" });
  if (when.key === "date") return new Date(at!).toLocaleDateString(locale, { month: "short", day: "numeric" });
  return t(when.key, when.vars);
}

/** A friend as a row: playing, or the last game they played (the switch in Settings), or how they are. */
export function xboxRowPerson(friend: XboxFriend, lastPlayed: boolean): RowPerson {
  const line = xboxRowLine(friend, lastPlayed);
  return { key: friend.key, name: friend.name, avatar: friend.avatar, status: friend.status, playing: line.playing,
    line: line.text === "Last played {game}" ? t(line.text, { game: friend.lastGame ?? "" }) : line.playing ? line.text : t(line.text) };
}

export function XboxMessagesStage({ active, priority, friends, lastPlayed, focus, focusLater, onOptions, under }: {
  active: boolean; priority: number; friends: XboxFriend[]; lastPlayed: boolean;
  focus: ColumnFocus; focusLater: (col: string, key?: string) => void;
  onOptions: (friend: XboxFriend) => void;
  /** What stays under the list (the call bar, the party rows, Game Bar). */
  under: ReactNode;
}) {
  const log = useRef<HTMLDivElement>(null);
  const { xboxChat } = useFriendsPage();
  const inbox = useXboxMessages((state) => state.inbox);
  const seen = useXboxMessages((state) => state.seen);
  const threads = useXboxMessages((state) => state.threads);
  const send = useXboxMessages((state) => state.send);
  const conversations = inbox?.conversations ?? [];
  const chosen = xboxChatFor(xboxChat, friends, conversations, seen);
  const friend = friends.find((entry) => entry.key === chosen);
  const thread = chosen ? threads[chosen] : undefined;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [writing, setWriting] = useState<string | null>(null);
  const [listening, setListening] = useState(false);

  useEffect(() => { if (active) void readXboxInbox(true); }, [active]);
  useEffect(() => (active && chosen ? followXboxThread(chosen) : undefined), [active, chosen]);

  const byKey = useMemo(() => new Map(conversations.map((row) => [row.key, row])), [conversations]);
  // Those who wrote, newest first; then everyone else as the friends list orders them.
  const order = useMemo(() => {
    const wrote = friends.filter((entry) => byKey.has(entry.key)).sort((a, b) => (byKey.get(b.key)?.at ?? 0) - (byKey.get(a.key)?.at ?? 0));
    const on = friends.filter((entry) => !byKey.has(entry.key) && entry.status !== "offline");
    const off = friends.filter((entry) => !byKey.has(entry.key) && entry.status === "offline");
    return [...wrote, ...on, ...off];
  }, [friends, byKey]);

  const busy = send?.state === "sending";
  async function go(text: string, to = chosen) {
    if (!to) return;
    const problem = xboxTextProblem(text);
    if (problem) { toast(t(problem), "warn"); return; }
    const state = await sendXboxMessage(to, text);
    if (state === "sent") setDraft((all) => all[to]?.trim() === text.trim() ? { ...all, [to]: "" } : all);
  }
  function speak() {
    if (!chosen || listening || busy) return;
    setListening(true);
    const key = chosen;
    void listenOnce({ source: "reply", auto: "dictate" }).then((heard) => {
      setListening(false);
      if (heard.text) setDraft((all) => ({ ...all, [key]: heard.text.slice(0, XBOX_TEXT_LIMIT) }));
      else if (heard.reason && heard.reason !== "cancelled" && heard.reason !== "silence") toast(t("Core couldn't hear that. Try again, or write it."), "info");
      focusLater("chat", "write");
    });
  }
  const open = active && !writing;
  useMeanings("screen", {
    // Y speaks into the field while the chat has the focus; anywhere else Y is Search as everywhere.
    search: () => { if (!friend || focus.col !== "chat") return false; speak(); return "silent"; },
    options: () => {
      const key = focus.key?.startsWith("xbox:") ? focus.key.slice(5) : focus.col === "chat" ? chosen : "";
      const about = friends.find((entry) => entry.key === key);
      if (!about) return false;
      onOptions(about);
      return "silent";
    },
  }, priority + 1, open);
  useStickScroll(log, priority, open && !!thread?.messages.length);

  const line = inbox && inbox.state !== "ok" ? xboxMessagesLine(inbox.state) : null;
  const failed = send && send.key === chosen && (send.state === "notArrived" || send.state === "notSent" || send.state === "offline" || send.state === "busy") ? send : null;
  const text = chosen ? draft[chosen] ?? "" : "";
  const now = Date.now();

  return <>
    <FriendColumn id="list" area="list" title={t("Friends")} aside={<small>{t("{count} online", { count: friends.filter((entry) => entry.status !== "offline").length })}</small>}>
      <SetupScroll label={t("Friends")} frameClassName="is-panel-list core-fr-frame" className="core-fr-scroll">
        {order.length ? order.map((entry) => {
          const row = byKey.get(entry.key);
          return <FriendRow key={entry.key} person={xboxRowPerson(entry, lastPlayed)} id={"xbox:" + entry.key} hint="Open chat" current={entry.key === chosen}
            unread={row ? xboxUnread(row, seen) : undefined} when={whenText(row?.at ?? (entry.status === "offline" ? entry.seenAt : null), now)}
            onPress={() => { showService("xbox", { xboxChat: entry.key }); focusLater("chat", "write"); }} />;
        }) : <FriendState title={t("No Xbox friends yet")} />}
      </SetupScroll>
    </FriendColumn>
    <div className="core-fr-under" data-fr-col="list">{under}</div>
    <FriendColumn id="chat" area="chat">
      {!friend ? <FriendState title={t("Choose a friend")} body={t("Their messages open here.")} /> : <>
        <header className="core-fr-chat-head">
          <FriendFace name={friend.name} src={friend.avatar} status={friend.status} playing={friend.status !== "offline" && !!friend.game} />
          <span className="core-fr-copy"><strong dir="auto">{friend.name}</strong>
            {(() => { const row = xboxRowLine(friend, lastPlayed); return <small dir="auto" className={row.playing ? "is-playing" : undefined}>
              {row.playing ? t("Playing {game}", { game: friend.game ?? "" }) : row.text === "Last played {game}" ? t(row.text, { game: friend.lastGame ?? "" }) : t(row.text)}</small>; })()}</span>
        </header>
        {line && inbox?.state === "closed" ? <FriendState title={t(line)} body={t("It wasn't an official way in. Game Bar still has your Xbox messages.")} />
          : thread?.state && thread.state !== "ok" && !thread.messages.length ? <FriendState title={t(xboxMessagesLine(thread.state) ?? "Xbox didn't answer.")}
            actions={[{ id: "retry", label: t("Try again"), run: () => { void readXboxInbox(true); } }]} />
          : !thread ? <div className="core-fr-log is-waiting"><FriendBones count={4} /></div>
          : <XboxLog key={friend.key} box={log} messages={thread.messages} pending={failed ? failed.text : null} />}
        {inbox?.state !== "closed" && <div className="core-fr-write">
          {failed && <button type="button" className="core-fr-again" data-fr-item="" data-fr-key="again" data-fr-hint="Send again" aria-disabled={busy}
            onClick={() => { if (!busy) void go(failed.text, failed.key); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.01" /></svg>
            {failed.state === "notArrived" ? t("It didn't arrive. A sends it again") : t("It didn't send. A tries again")}</button>}
          <div className="core-fr-quick">{XBOX_QUICK_REPLIES.map((reply) => <button key={reply} type="button" className="core-fr-chip" data-fr-item="" data-fr-key={"quick:" + reply}
            data-fr-hint="Send" aria-disabled={busy} onClick={() => { if (!busy) void go(t(reply)); }}>{t(reply)}</button>)}</div>
          <button type="button" className="core-fr-field" data-fr-item="" data-fr-key="write" data-fr-hint={text ? "Send" : "Write"} data-fr-entry="" aria-disabled={busy}
            onClick={() => { if (busy) return; if (text.trim()) void go(text); else setWriting(friend.key); }}>
            <DiscordIcon name="keyboard" /><span dir="auto">{busy ? t("Sending…") : listening ? t("Listening…") : text || t("Write a message")}</span>
            <svg className="core-fr-mic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M6 11a6 6 0 0 0 12 0M12 17v4" /></svg></button>
        </div>}
      </>}
    </FriendColumn>
    {writing && friend && <TextPrompt key={writing} title={friend.name} hint={t("Up to {count} characters. Xbox sends it as you.", { count: XBOX_TEXT_LIMIT })}
      initial={draft[writing] ?? ""} maxLength={XBOX_TEXT_LIMIT} passHome
      onDone={(value) => {
        const key = writing;
        setWriting(null);
        focusLater("chat", "write");
        if (value === null) return;
        setDraft((old) => ({ ...old, [key]: value.trim() }));
      }} />}
  </>;
}

/** The conversation: theirs on the left, his on the right, the time under the last of a run; a message that didn't arrive
 *  waits at the end, dimmed, with its line under it. */
function XboxLog({ messages, box, pending }: { messages: XboxMessage[]; box: React.RefObject<HTMLDivElement | null>; pending: string | null }) {
  const format = useStore((state) => state.settings?.aster?.timeFormat);
  const end = useRef(true);
  const now = Date.now();
  const lines = useMemo(() => messages.map((message, at) => {
    const next = messages[at + 1];
    const before = messages[at - 1];
    return { ...message, day: !before || dayKey(before.at, now) !== dayKey(message.at, now),
      time: !next || next.mine !== message.mine || next.at - message.at > 5 * 60_000 };
  }), [messages]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { const node = box.current; if (node && end.current) node.scrollTop = node.scrollHeight; }, [lines, pending, box]);
  return <div ref={box} className="core-fr-log" role="log" aria-label={t("Messages")} tabIndex={-1} data-fr-item="" data-fr-log="" data-fr-key="log"
    onScroll={(event) => { const node = event.currentTarget; end.current = node.scrollHeight - node.clientHeight - node.scrollTop < 8; }}>
    <div className="core-fr-lines">
      {!lines.length && !pending && <p className="core-fr-none">{t("No messages yet")}</p>}
      {lines.map((line) => {
        const day = dayKey(line.at, now);
        return <div key={line.id + ":" + line.at} className={"core-fr-line" + (line.mine ? " is-mine" : "")}>
          {line.day && <span className="core-fr-day">{day === "today" || day === "yesterday" ? t(dayLabel(day, now)) : dayLabel(day, now, language())}</span>}
          <p dir="auto">{line.text}</p>
          {line.time && <time>{clockTime(line.at, format, language())}</time>}
        </div>;
      })}
      {pending && <div className="core-fr-line is-mine is-pending"><p dir="auto">{pending}</p></div>}
    </div>
  </div>;
}
