// Core 3.2.0 (board M32Party, "Every friend, their own volume"): in the Discord card you already have in Control Center, each friend in
// the call has a row: their face, their name ("Talking" in green while they talk), their own volume and a slider. Left and right
// change it 5 at a time; Core keeps it for that friend (party.ts) and Discord applies it to what he hears only, nothing changes for
// them. Under the friends, "Turn friends down for Jarvis" (while he talks to him, and he answers).
// When Discord's page offers no per-friend volume (its own "User Volume" call isn't there), the rows stay, calm: "Can't set here".
// One hook in src/components/DiscordWidget.tsx (Aster's expanded Discord board) puts these rows where its list of names was, while
// Core's look is on (Aster mode keeps Aster's list).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Call } from "../../components/DiscordCall";
import { t } from "../../i18n";
import { sliderSound } from "../../sound";
import { setEternal, useEternal } from "../settings";
import { PartyFace, PartyIcon } from "./PartyParts";
import { setFriendVolume } from "./party";
import { stepVolume } from "./partyRules";

type NavProps = { "data-dx-nav": string; "data-dx-col": number; tabIndex: number; className?: string; onFocus: () => void; onPointerDown: () => void };
type Register = (key: string, hint: string | undefined, run: () => void, side?: (direction: -1 | 1) => void) => string;

export function CorePartyRows({ call, nav, stop, focus }: { call: Call; nav: (key: string, col: number) => NavProps; stop: Register; focus: string }) {
  const voice = call.voice;
  const channel = voice?.channelId ?? null;
  const self = voice?.self?.id;
  const friends = call.people.filter((person) => person.id !== self && /^\d{16,20}$/.test(person.id)).slice(0, 10);
  const settable = !!voice?.userVolumes && !!channel;
  const turnDown = useEternal("partyTurnDown") !== false;
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [failed, setFailed] = useState(false);
  const pending = useRef(new Map<string, number>());
  const sending = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // A new call starts clean.
  useEffect(() => { setDrafts({}); setFailed(false); pending.current.clear(); }, [channel]);

  async function send(user: string) {
    if (!channel || sending.current.has(user)) return;
    sending.current.add(user);
    try {
      // At most one write in flight per friend; the newest level wins.
      while (alive.current && pending.current.has(user)) {
        const level = pending.current.get(user)!;
        pending.current.delete(user);
        const ok = await setFriendVolume(channel, user, level);
        if (!alive.current) return;
        if (!ok) { pending.current.delete(user); setFailed(true); setDrafts((old) => { const next = { ...old }; delete next[user]; return next; }); return; }
        setFailed(false);
      }
    } finally { sending.current.delete(user); }
  }

  function change(user: string, now: number, direction: -1 | 1) {
    const next = stepVolume(now, direction);
    if (next === now) return;
    sliderSound(now, next, 100);
    setDrafts((old) => ({ ...old, [user]: next }));
    pending.current.set(user, next);
    void send(user);
  }

  const switchKey = stop("party:turn-down", turnDown ? "Turn off" : "Turn on", () => void setEternal({ partyTurnDown: !turnDown }));
  return <>
    <ul className="core-party-friends" aria-label={t("In the call")}>
      {friends.map((friend, index) => {
        const level = drafts[friend.id] ?? friend.volume;
        const known = settable && typeof level === "number";
        const key = stop("party:" + friend.id, undefined, () => {}, known ? (direction) => change(friend.id, level!, direction) : undefined);
        const shown = known ? Math.min(100, level!) : 0;
        return <li key={friend.id} {...nav(key, 0)} className={"core-party-friend" + (focus === key ? " is-focused" : "")}
          aria-label={friend.name}>
          <PartyFace name={friend.name} avatar={friend.avatar} talking={friend.speaking} index={index} />
          <span className="core-party-friend-name"><span>{friend.name}</span>{friend.speaking && <em>{t("Talking")}</em>}</span>
          {known ? <span className="core-party-friend-level">{level}%</span> : <span className="core-party-friend-level is-off">{t("Can’t set here")}</span>}
          <span className={"core-party-slider" + (known ? "" : " is-off")} role="presentation">
            <i style={{ transform: `scaleX(${shown / 100})` }} />
            <u style={{ transform: `translateX(${shown}%)` } as CSSProperties}><b /></u>
          </span>
        </li>;
      })}
    </ul>
    {friends.length > 0 && !settable && <p className="core-party-call-note">{t("Discord won’t let Core set each friend’s volume here. They stay as Discord has them.")}</p>}
    {failed && <p className="core-party-call-note">{t("Discord didn’t take that change. Their volume is as it was.")}</p>}
    <button type="button" {...nav(switchKey, 0)} className={"core-party-switch-row" + (focus === switchKey ? " is-focused" : "")}
      aria-pressed={turnDown} onClick={() => void setEternal({ partyTurnDown: !turnDown })}>
      <PartyIcon name="volume" />
      <span className="core-party-switch-copy"><strong>{t("Turn friends down for Jarvis")}</strong><small>{t("While you talk to him, and he answers")}</small></span>
      <span className={"core-party-switch" + (turnDown ? " is-on" : "")} aria-hidden="true" />
    </button>
  </>;
}
