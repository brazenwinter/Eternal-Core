// Core 4.0.0 (board T35Monitor, his 3.5.0 tour note 2): Friends as a page he can use on the monitor. Four at a time with large
// letters; pick a friend on the left, press Right for what you can do: Message, Join on the TV (only when their game allows it),
// Open on the TV. Message: quick replies, "Say it" (the dictation Core has) or "Type on the TV". The game on the TV keeps
// running; joining and opening go to the TV, reading and answering stay here. Beside a game it changes without moving.
// The main window does the work (DockHands.tsx: "friend:*" actions); this page only draws and asks.
import { useEffect, useRef, useState } from "react";
import { ACT_LABELS, DOCK_QUICK_REPLIES, friendActs, netLine, NO_FRIENDS, windowStart, type DockFriendsData } from "../rules.ts";
import type { DockPageDef, DockPageProps, DockPress } from "./contract.ts";
import { useDockHost } from "./host.ts";
import "./Friends.css";

const ROWS = 4;
type Column = "list" | "acts" | "message";

function FriendsPage({ data, hands, besideGame, onPress, ask }: DockPageProps<DockFriendsData>) {
  const { arrive, feed } = useDockHost();
  const { friends, sent, heard, listening } = data ?? NO_FRIENDS;
  const [at, setAt] = useState(0);
  const [start, setStart] = useState(0);
  const [column, setColumn] = useState<Column>("list");
  const [act, setAct] = useState(0);
  const friend = friends[Math.min(at, friends.length - 1)];
  const acts = friend ? friendActs(friend) : [];
  const heardHere = friend && heard?.key === friend.key ? heard.text : null;
  const messageRows: { id: string; label: string }[] = heardHere
    ? [{ id: "send", label: "Send it" }, { id: "say", label: "Say it again" }, { id: "type", label: "Type on the TV" }]
    : [...DOCK_QUICK_REPLIES.map((text) => ({ id: `reply:${text}`, label: text })), { id: "say", label: "Say it" }, { id: "type", label: "Type on the TV" }];

  // A notice's "Answer" (or the full card) lands here on that friend, with Message open.
  const taken = useRef(0);
  useEffect(() => {
    if (!arrive || arrive.page !== "friends" || arrive.at === taken.current) return;
    taken.current = arrive.at;
    const [key, panel] = arrive.focus.split("|");
    const index = friends.findIndex((entry) => entry.key === key);
    if (index < 0) return;
    setAt(index);
    setStart((now) => windowStart(index, now, ROWS, friends.length));
    if (panel === "message" && friends[index].message) { setColumn("message"); setAct(0); } else { setColumn("acts"); setAct(0); }
  }, [arrive, friends]);
  // 3.5.0 (tour 3): a controller lands on the first friend.
  useEffect(() => { if (hands && !arrive) { setColumn("list"); setAct(0); } }, [hands]); // eslint-disable-line react-hooks/exhaustive-deps
  // Heard words wait on "Send it".
  useEffect(() => { if (heardHere) { setColumn("message"); setAct(0); } }, [heardHere]);

  const press = useRef<(press: DockPress) => boolean>(() => false);
  press.current = (key) => {
    if (!friend) return false;
    if (column === "list") {
      if (key === "up" || key === "down") {
        const next = Math.max(0, Math.min(friends.length - 1, at + (key === "down" ? 1 : -1)));
        setAt(next); setStart((now) => windowStart(next, now, ROWS, friends.length));
        return true;
      }
      if (key === "right" || key === "a") { setColumn("acts"); setAct(0); return true; }
      return false;
    }
    if (column === "acts") {
      if (key === "up" || key === "down") { setAct((now) => Math.max(0, Math.min(acts.length - 1, now + (key === "down" ? 1 : -1)))); return true; }
      if (key === "left" || key === "b") { setColumn("list"); return true; }
      if (key === "a") {
        const chosen = acts[act];
        if (chosen === "message") { setColumn("message"); setAct(0); }
        else ask(chosen === "join" ? "friend:join" : "friend:open", { key: friend.key });
        return true;
      }
      return true;
    }
    // Message
    if (key === "up" || key === "down") { setAct((now) => Math.max(0, Math.min(messageRows.length - 1, now + (key === "down" ? 1 : -1)))); return true; }
    if (key === "b" || key === "left") { setColumn("acts"); setAct(0); return true; }
    if (key === "a") {
      const chosen = messageRows[act]?.id ?? "";
      if (chosen.startsWith("reply:")) ask("friend:reply", { key: friend.key, text: chosen.slice("reply:".length) });
      else if (chosen === "send" && heardHere) ask("friend:reply", { key: friend.key, text: heardHere });
      else if (chosen === "say") ask("friend:say", { key: friend.key });
      else if (chosen === "type") ask("friend:type", { key: friend.key });
      return true;
    }
    return true;
  };
  useEffect(() => onPress((key) => press.current(key)), [onPress]);

  const still = besideGame || !!feed?.reduced;
  const shown = friends.slice(start, start + ROWS);
  const sentHere = friend && sent?.key === friend.key && Date.now() - sent.at < 8000 ? sent : null;
  return <div className={`dock-friends${still ? " is-still" : ""}`}>
    {!friends.length ? <p className="dock-quiet dock-friends-none">No one online</p> : <>
      <div className="dock-friends-list">
        {shown.map((entry, index) => {
          const here = start + index === at;
          return <div key={entry.key} className={`dock-friends-row${here ? " is-here" : ""}${here && hands && column === "list" ? " is-focus" : ""}`}>
            <span className="dock-face">{entry.avatar ? <img src={entry.avatar} alt="" /> : entry.name.slice(0, 1)}<i aria-hidden="true" /></span>
            <strong>{entry.name}</strong><span>{entry.line}</span>
            {here && hands && column === "list" && <i className="dock-line" aria-hidden="true" />}
          </div>;
        })}
      </div>
      {friend && <div className="dock-friends-side">
        <h2>{friend.name}</h2>
        {column !== "message" && <>
          <p className="is-line">{friend.line}</p>
          <p className="is-net">{netLine(friend.net)}</p>
          {sentHere && <p className={`dock-friends-sent${sentHere.ok ? "" : " is-bad"}`}>{sentHere.ok ? `Sent: ${sentHere.text}` : "It didn't send. Try again"}</p>}
          <div className="dock-friends-acts">
            {acts.map((id, index) => <div key={id} className={`dock-friends-act${index === 0 && id === "message" ? " is-first" : ""}${hands && column === "acts" && index === act ? " is-focus" : ""}`}>
              {ACT_LABELS[id]}
            </div>)}
          </div>
        </>}
        {column === "message" && <>
          {listening === friend.key ? <p className="dock-friends-heard">Listening…</p>
            : heardHere ? <p className="dock-friends-heard">{`“${heardHere}”`}</p>
            : sentHere ? <p className={`dock-friends-sent${sentHere.ok ? "" : " is-bad"}`}>{sentHere.ok ? `Sent: ${sentHere.text}` : "It didn't send. Try again"}</p> : null}
          <div className="dock-friends-acts is-message">
            {messageRows.map((row, index) => <div key={row.id} className={`dock-friends-act${hands && index === act ? " is-focus" : ""}`}>{row.label}</div>)}
          </div>
        </>}
      </div>}
    </>}
  </div>;
}

export const friendsPage: DockPageDef<DockFriendsData> = {
  id: "friends", mark: "Friends", channel: "core-dock-friends", order: 10, shows: () => true, Page: FriendsPage,
};
