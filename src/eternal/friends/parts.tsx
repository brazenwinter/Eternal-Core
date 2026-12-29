// Core 3.3.0: what the Steam and Xbox pages and their cards share: a friend's face, a row, one plain state, the call bar in
// the corner (board T25FriendsChat: it stays there when he turns to another service).
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AwaitedPicture } from "../../components/SpotifyArtwork";
import { DiscordIcon, initials } from "../../components/DiscordParts";
import { changeCall, steamCall, useCall } from "../../components/SteamFriendsWidget";
import { discordCallSince, discordVoice, observeDiscordState, refreshDiscordState, type DiscordWidgetState } from "../../discord";
import { t } from "../../i18n";
import { steamFriendsFeed } from "../../steamFriends";
import type { SteamPresence } from "../../steamFriendsModel";
import { useStore } from "../../store";
import { callTime } from "./friendsRules";
import { ServiceMark } from "./icon";
import "./friends.css";

/** The Control Center's way out: runs the action, back to the game (`restore`) or with Core in front (`showMain`). */
export type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;

export const presenceText = (status: SteamPresence) => t(({ online: "Online", idle: "Away", dnd: "Busy", offline: "Offline" } as const)[status]);

export function FriendFace({ name, src, status, playing, badge }: { name: string; src?: string | null; status?: SteamPresence; playing?: boolean; badge?: number }) {
  const letters = <span className="core-fr-letters">{initials(name)}</span>;
  return <span className="core-fr-face" aria-hidden="true">
    <span className="core-fr-photo">{src ? <AwaitedPicture candidates={[src]} fallback={letters} /> : letters}</span>
    {status && status !== "offline" && <i className={"core-fr-dot is-" + (playing ? "playing" : status)} />}
    {!!badge && <b className="core-fr-badge">{badge > 99 ? "99+" : badge}</b>}
  </span>;
}

export type RowPerson = { key: string; name: string; avatar?: string | null; status: SteamPresence; playing: boolean; line: string };
/** A friend in a list. `unread` puts a count at its end. */
export function FriendRow({ person, id, hint, unread, current, options = true, onPress, when }: {
  person: RowPerson; id: string; hint?: string; unread?: number; current?: boolean; options?: boolean; onPress: () => void;
  /** Core 3.5.0 (board T34Xbox): the time at the row's end (the last message, or when they were last on). */
  when?: string | null;
}) {
  return <button type="button" className={"core-fr-row" + (person.status === "offline" ? " is-off" : "")} data-fr-item="" data-fr-key={id} data-fr-hint={hint}
    data-fr-options={options ? "" : undefined} aria-current={current || undefined} onClick={onPress}>
    <FriendFace name={person.name} src={person.avatar} status={person.status} playing={person.playing} />
    <span className="core-fr-copy"><strong dir="auto">{person.name}</strong>
      {person.line && <small dir="auto" className={person.playing ? "is-playing" : undefined}>{person.line}</small>}</span>
    {(when || !!unread) && <span className="core-fr-end">{when && <time className="core-fr-when">{when}</time>}
      {!!unread && <b className="core-fr-count" aria-label={t("{count} unread", { count: unread })}>{unread > 99 ? "99+" : unread}</b>}</span>}
  </button>;
}

export function FriendBones({ count = 6 }: { count?: number }) {
  return <div className="core-fr-bones" aria-hidden="true">{Array.from({ length: count }, (_, at) => <span key={at} className="core-fr-row is-bone">
    <i className="core-fr-face" /><span className="core-fr-copy"><i style={{ width: `${38 + (at * 17) % 34}%` }} /><i style={{ width: `${24 + (at * 13) % 26}%` }} /></span></span>)}</div>;
}

export type StateAction = { id: string; label: string; run: () => void };
/** Why there is nothing here, in a plain line or two, and the button that helps. */
export function FriendState({ title, body, actions = [], wait }: { title?: string; body?: string; actions?: StateAction[]; wait?: string }) {
  return <div className="core-fr-state" role="status">
    {title && <strong>{title}</strong>}
    {body && <p>{body}</p>}
    {wait && <small>{wait}</small>}
    {actions.length > 0 && <div className="core-fr-actions">{actions.map((action) =>
      <button key={action.id} type="button" className="core-fr-button" data-fr-item="" data-fr-key={action.id} data-fr-hint="Select" onClick={action.run}>{action.label}</button>)}</div>}
  </div>;
}

export function FriendColumn({ id, area, title, aside, children }: { id: string; area: string; title?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return <section className={"core-fr-col is-" + area} data-fr-col={id}>
    {title && <h2 className="core-fr-title"><span>{title}</span>{aside && <small>{aside}</small>}</h2>}
    {children}
  </section>;
}

// ---- The call bar -----------------------------------------------------------------------------------------------------

// Steam tells whether a call is on, never since when: Core counts from the press that started it, and only then.
let startedCall: { key: string; at: number } | undefined;
export async function callSteamFriend(key: string) {
  await changeCall(key, true);
  if (steamCall().active === key) startedCall = { key, at: Date.now() };
}

function Clock({ since }: { since?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  return since ? <small className="is-playing core-fr-clock">{callTime(since, now)}</small> : null;
}

const feedNames = () => steamFriendsFeed.get().friends;
/** The Steam call that is on: who with, and since when if Core started it. */
export function useSteamCallNow() {
  const call = useCall();
  const friends = useSyncExternalStore(steamFriendsFeed.subscribe, feedNames);
  if (!call.active) return null;
  const friend = friends?.find((entry) => entry.key === call.active);
  return { key: call.active, name: friend?.name ?? "", avatar: friend?.avatar, since: startedCall?.key === call.active ? startedCall.at : undefined, busy: !!call.pending };
}

function useDiscordCallNow(active: boolean) {
  const linked = useStore((state) => state.accounts?.discordLinked === true);
  // The live state only (discordSnapshot() is the last session's lists, never a call); it answers at once with what is known.
  const [state, setState] = useState<DiscordWidgetState | null>(null);
  useEffect(() => observeDiscordState(setState), []);
  const on = linked && !!state?.inCall && !state.requiresLogin;
  // Its own page isn't reading while Steam or Xbox shows: a call that is on is read here, so it leaves when it ends.
  useEffect(() => {
    if (!on || !active) return;
    const timer = window.setInterval(() => void refreshDiscordState(false), 5000);
    return () => window.clearInterval(timer);
  }, [on, active]);
  return on ? state : null;
}

function DockButton({ id, label, off, danger, disabled, icon, press }: {
  id: string; label: string; off?: boolean; danger?: boolean; disabled?: boolean; icon: Parameters<typeof DiscordIcon>[0]["name"]; press: () => void;
}) {
  return <button type="button" className={"core-fr-key" + (off ? " is-off" : "") + (danger ? " is-leave" : "")} data-fr-item="" data-fr-key={id} data-fr-hint={label}
    aria-label={t(label)} aria-disabled={disabled} onClick={() => { if (!disabled) press(); }}><DiscordIcon name={icon} /></button>;
}

/** The calls that are on, under the first column of the Steam and Xbox pages. Steam's has only Leave: Steam gives Core no
 *  mute for its calls. */
export function CallDock({ active }: { active: boolean }) {
  const steam = useSteamCallNow();
  const discord = useDiscordCallNow(active);
  if (!steam && !discord) return null;
  const names = discord ? discord.voiceChannel || discord.participants.filter((name) => name !== discord.accountName).join(", ") : "";
  return <div className="core-fr-dock">
    {steam && <div className="core-fr-call">
      <FriendFace name={steam.name || "?"} src={steam.avatar} />
      <span className="core-fr-copy"><strong dir="auto">{steam.name ? t("In a call with {name}", { name: steam.name }) : t("In a call on Steam")}</strong><Clock since={steam.since} /></span>
      <DockButton id="call:steam-leave" label="Leave" icon="hangup" danger disabled={steam.busy} press={() => void changeCall(steam.key, false)} />
    </div>}
    {discord && <div className="core-fr-call">
      <ServiceMark service="discord" />
      <span className="core-fr-copy"><strong dir="auto">{names || t("In a call on Discord")}</strong><Clock since={discordCallSince()} /></span>
      {discord.controls.includes("mic") && <DockButton id="call:mic" label={discord.muted ? "Unmute" : "Mute"} off={discord.muted} icon={discord.muted ? "mic-off" : "mic"} press={() => void discordVoice("mic")} />}
      {discord.controls.includes("sound") && <DockButton id="call:sound" label={discord.deafened ? "Undeafen" : "Deafen"} off={discord.deafened} icon={discord.deafened ? "headphones-off" : "headphones"} press={() => void discordVoice("sound")} />}
      {discord.controls.includes("leave") && <DockButton id="call:leave" label="Leave" icon="hangup" danger press={() => void discordVoice("leave")} />}
    </div>}
  </div>;
}
