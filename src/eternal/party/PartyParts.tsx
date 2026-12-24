// Core 3.2.0 (boards M32Party, M32Reply, M32Motion's "In a call"): the pieces both Core's own page and the small window over a game
// draw. They only draw what they're given: no store, no Discord, no timers (the window over a game runs nothing of its own).
// Motion (M32Motion, "In a call"): while friends can't hear him they shrink to 86% and dim to a third, one after another; when they
// can again they spring back. "Friends can't hear you" slides in from the left and lands with a small overshoot; "Friends can hear
// you" rises in green. Reduce Motion keeps the fades and drops the travel (motion.css --core-travel).
import type { CSSProperties, ReactNode } from "react";
import { t } from "../../i18n";
import "./party.css";

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export function PartyIcon({ name }: { name: "mic" | "micOff" | "volume" | "send" | "edit" | "message" }) {
  const paths: Record<typeof name, ReactNode> = {
    mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M6 11a6 6 0 0 0 12 0M12 17v4M8 21h8" /></>,
    micOff: <><path d="M3 3l18 18" /><path d="M9 5a3 3 0 0 1 6 0v5a3 3 0 0 1-.13.87m-2 2A3 3 0 0 1 9 10V9" /><path d="M5 10a7 7 0 0 0 10.85 5.85m2-2A7 7 0 0 0 19 10" /><path d="M8 21h8M12 17v4" /></>,
    volume: <><path d="M4 9v6h4l5 4V5L8 9H4Z" /><path d="M16.5 8.5a5 5 0 0 1 0 7" /></>,
    send: <><path d="M4 12l16-8-6 16-2.5-6.5L4 12Z" /><path d="M11.5 13.5L20 4" /></>,
    edit: <><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="M13.5 6.5l4 4" /></>,
    message: <><path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" /></>,
  };
  return <svg className="core-party-icon" viewBox="0 0 24 24" {...stroke} aria-hidden="true">{paths[name]}</svg>;
}

/** A face: the picture Discord gives, or the first letter on gunmetal. A green ring while they talk. */
export function PartyFace({ name, avatar, talking, index = 0 }: { name: string; avatar?: string; talking?: boolean; index?: number }) {
  return <span className={`core-party-face${talking ? " is-talking" : ""}`} style={{ "--i": index } as CSSProperties} title={name}>
    {avatar ? <img src={avatar} alt="" draggable={false} /> : <b>{(name.trim()[0] ?? "?").toUpperCase()}</b>}
  </span>;
}

export type QuietProps = { line: string; sub: string | null; friends: { id: string; name: string; avatar?: string }[]; twoMics?: boolean };

/** Under Jarvis while he listens in a call: "Friends can't hear you", the friends small and dim, the call turned down. */
export function QuietLine({ line, sub, friends, twoMics }: QuietProps) {
  return <div className={`core-party-quiet${twoMics ? " is-calm" : ""}`} role="status">
    <span className="core-party-quiet-icon"><PartyIcon name={twoMics ? "mic" : "micOff"} /></span>
    <span className="core-party-quiet-copy">
      <strong>{t(line)}</strong>
      {sub && <small>{t(sub)}</small>}
    </span>
    {friends.length > 0 && <span className="core-party-faces is-quiet">
      {friends.map((friend, index) => <PartyFace key={friend.id} name={friend.name} avatar={friend.avatar} index={index} />)}
    </span>}
    <span className="core-party-quiet-volume"><PartyIcon name="volume" /></span>
  </div>;
}

/** As Jarvis is done: "Friends can hear you", back to how he had it. */
export function BackCard({ line, sub, friends, warn }: { line: string; sub: string | null; friends?: { id: string; name: string; avatar?: string }[]; warn?: boolean }) {
  return <div className={`core-party-back${warn ? " is-warn" : ""}`} role="status">
    <span className="core-party-back-icon"><PartyIcon name={warn ? "micOff" : "mic"} /></span>
    <span className="core-party-back-copy">
      <strong>{t(line)}</strong>
      {sub && <small>{t(sub)}</small>}
    </span>
    {!!friends?.length && <span className="core-party-faces is-back">
      {friends.map((friend, index) => <PartyFace key={friend.id} name={friend.name} avatar={friend.avatar} index={index} />)}
    </span>}
  </div>;
}

/** A key as drawn on the boards (Home, A): an outline with its name. */
export function Keycap({ label }: { label: string }) {
  return <span className={`core-party-key${label.length > 1 ? " is-wide" : ""}`}>{label}</span>;
}

/** The draft over a game (M32Reply's first frame): who it's for, the words, and how it's sent. */
export function ReplyHud({ to, text, line, keys, leave, note }: { to: string; text: string; line: string; keys: string[]; leave: string; note?: string | null }) {
  return <div className="core-party-reply-hud" role="status" aria-live="polite">
    <span className="core-party-reply-to">{t("To {name}, on Discord", { name: to })}</span>
    <span className="core-party-reply-text">{text || t("What should I say?")}</span>
    {note && <span className="core-party-reply-note">{t(note)}</span>}
    <span className="core-party-reply-rule" aria-hidden="true" />
    <span className="core-party-reply-keys">
      {keys.map((key, index) => <span key={key} className="core-party-reply-key">{index > 0 && <em>{t("then")}</em>}<Keycap label={key} /></span>)}
      <b>{t(line)}</b>
      <small>{t(leave)}</small>
    </span>
  </div>;
}
