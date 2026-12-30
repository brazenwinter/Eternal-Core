// Core 3.3.0 (board T25FriendsServices): the Xbox page of Friends, Core's own. Friends, who's on and their game, with the
// Xbox sign-in Core has for the library; read only. There is no Messages tab: Microsoft documents no way to read them, so it
// stays hidden, and nothing here can write to anyone. The last row opens Game Bar, where Xbox parties live.
// Core 3.5.0 (tour 14, board T34Xbox): with "Xbox messages in Core" on (Settings › Accounts, off at first) the page is friends
// and a chat (XboxChat.tsx); off, it is exactly as before. An offline friend's row says the last game they played.
import { useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { FilterRibbon } from "../../components/FilterRibbon";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { SectionRibbon } from "../../components/SectionRibbon";
import { SetupScroll } from "../../components/SetupScroll";
import { t } from "../../i18n";
import { useMeanings } from "../controls/useMeanings";
import { openGameDetails, openSignIn, useStore } from "../../store";
import type { Game } from "../../types";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { useColumns } from "./columns";
import { libraryByTitle, offerXboxMessages, ROWS_STEP, rowsDrawn, xboxLine, type XboxFriend } from "./friendsRules";
import { useXboxFriendsOn } from "./open";
import { CallDock, FriendBones, FriendColumn, FriendFace, FriendRow, FriendState, presenceText, type Leave, type RowPerson } from "./parts";
import { openGameBar, readXboxFriends, useXboxFriends } from "./xbox";
import { XboxMessagesStage, xboxRowPerson } from "./XboxChat"; // Core 3.5.0 (tour 14)
import { eternalSettings, setEternal, useEternal } from "../settings";
import { api, isTauri } from "../../api"; import { errorText } from "../../i18n"; import { toast } from "../../store"; import { core } from "../coreApi";
import { PARTY_LEVELS, partyProgram, type MicApp, type MixerRow } from "../party/xboxParty"; // 3.4.0 (tour 36)

const playing = (friend: XboxFriend) => friend.status !== "offline" && !!friend.game;
export const xboxPerson = (friend: XboxFriend): RowPerson => friend.status === "offline" && friend.lastGame
  ? xboxRowPerson(friend, eternalSettings().xboxLastPlayed !== false) // 3.5.0: "Last played …", or "Offline" with the switch off
  : ({ key: friend.key, name: friend.name, avatar: friend.avatar, status: friend.status,
    playing: playing(friend), line: playing(friend) ? friend.game! : friend.status === "offline" ? friend.detail ?? presenceText("offline") : presenceText(friend.status) });

export function XboxPane({ active, priority, embedded }: {
  active: boolean; priority: number;
  /** Drawn in the Control Center (Start on the card). */
  embedded?: { leave: Leave; onExit: () => void };
}) {
  const root = useRef<HTMLDivElement>(null);
  const reduced = !!useReducedMotion();
  const signedIn = useXboxFriendsOn();
  const feed = useXboxFriends(active && signedIn, root);
  const messagesOn = useEternal("xboxMessages") === true && !embedded; // the Control Center's card keeps the plain list
  const lastPlayed = useEternal("xboxLastPlayed") !== false;
  // Core 4.0.0 (his 3.5.0 tour 8, "Messages not integrated"): until he chooses, the page's first row offers to turn messages on.
  const offer = offerXboxMessages({ signedIn, messages: useEternal("xboxMessages"), asked: useEternal("xboxMessagesAsked"), embedded: !!embedded });
  const games = useStore((state) => state.games);
  const [drawn, setDrawn] = useState(ROWS_STEP);
  const [sheet, setSheet] = useState<XboxFriend | null>(null);
  const friends = feed.friends;
  const { online, offline, now } = useMemo(() => {
    const on = (friends ?? []).filter((friend) => friend.status !== "offline");
    return { online: [...on.filter(playing), ...on.filter((friend) => !playing(friend))], offline: (friends ?? []).filter((friend) => friend.status === "offline"),
      now: on.filter(playing).slice(0, 6).map((friend) => ({ friend, game: libraryByTitle(games, friend.game) })) };
  }, [friends, games]);

  const go = (action: () => void) => embedded ? embedded.leave(action, false, true) : action();
  // Over a game the Control Center closes first and the game is in front again, so Game Bar opens over the game.
  const gameBar = () => embedded ? embedded.leave(() => void openGameBar(), true) : void openGameBar();
  const columns = useColumns(root, { place: messagesOn ? "xbox:messages" : "xbox", priority, active: active && !sheet, reduced, onExit: embedded?.onExit });
  const { focus, focusLater } = columns;
  const keyed = (key?: string) => friends?.find((friend) => "xbox:" + friend.key === key || "now:" + friend.key === key);
  useMeanings("screen", {
    tabs: () => "edge",
    options: () => { const friend = focus.options ? keyed(focus.key) : undefined; if (!friend) return "edge"; setSheet(friend); return "silent"; },
  }, priority, active && !sheet);
  const hints: Hint[] = [];
  if (focus.hint) hints.push(["a", focus.hint]);
  if (focus.options || (messagesOn && focus.col === "chat")) hints.push(["x", "Options"]);
  if (messagesOn && focus.col === "chat") hints.push(["y", "Speak it"]);
  if (focus.index > 0 || embedded) hints.push(["b", "Back"]);
  useHints(hints, priority, active && !sheet);

  if (!signedIn) return <div ref={root} className={"core-fr" + (embedded ? " is-embedded" : " aster-tab-page")} data-service="xbox" onFocus={columns.onFocus}>
    <FriendColumn id="list" area="whole"><FriendState actions={[{ id: "signin", label: t("Sign in to Xbox"), run: () => go(() => openSignIn("xbox")) }]} /></FriendColumn>
  </div>;

  const all = [...online, ...offline];
  const rows = (list: XboxFriend[], from: number) => list.slice(0, Math.max(0, drawn - from)).map((friend, at) =>
    <FriendRow key={friend.key} person={xboxPerson(friend)} id={"xbox:" + friend.key} hint="Select" onPress={() => { setDrawn((old) => rowsDrawn(old, from + at, all.length)); setSheet(friend); }} />);
  const line = xboxLine(feed.state);
  const items = [{ id: "friends" as const, label: t("Friends"), count: friends ? online.length : undefined }];
  const sheetRows = (friend: XboxFriend): SheetRow[] => {
    const game = libraryByTitle(games, friend.game) as Game | undefined;
    return [...(game ? [{ id: "game", label: t("Game details"), sub: game.name, icon: SHEET_ICONS.library, run: () => go(() => openGameDetails(game)) }] : []),
      { id: "bar", label: t("Open Game Bar"), sub: t("Join or start a party there"), icon: SHEET_ICONS.external, run: gameBar }];
  };
  if (messagesOn && friends) return <div ref={root} className="core-fr aster-tab-page" data-service="xbox" onFocus={columns.onFocus}>
    <SectionRibbon active={active && !sheet} preserveSpace={false} items={items} value="friends" label={t("Friends")} showAll />
    <div className="core-fr-stage is-messages">
      <XboxMessagesStage active={active && !sheet} priority={priority} friends={all} lastPlayed={lastPlayed} focus={focus} focusLater={focusLater}
        onOptions={setSheet} under={<><CallDock active={active} /><XboxPartyRows active={active} /></>} />
    </div>
    <OptionsSheet open={!!sheet} title={sheet?.name} context="Xbox" sections={[{ rows: sheet ? sheetRows(sheet) : [] }]} onClose={() => setSheet(null)} />
  </div>;

  return <div ref={root} className={"core-fr" + (embedded ? " is-embedded" : " aster-tab-page")} data-service="xbox"
    onFocus={(event) => {
      columns.onFocus(event);
      const at = all.findIndex((friend) => "xbox:" + friend.key === (event.target as HTMLElement).dataset?.frKey);
      if (at >= 0) setDrawn((old) => rowsDrawn(old, at, all.length));
    }}>
    {embedded ? <FilterRibbon items={items} value="friends" label={t("Friends")} buttons={["lb", "rb"]} showAll />
      : <SectionRibbon active={active && !sheet} preserveSpace={false} items={items} value="friends" label={t("Friends")} showAll />}
    <div className="core-fr-stage is-friends">
      <FriendColumn id="list" area="list">
        <SetupScroll label={t("Friends")} frameClassName="is-panel-list core-fr-frame" className="core-fr-scroll">
          {offer && <MessagesOffer />}
          {friends ? all.length ? <>
            <h3 className="core-fr-label">{t("Online, {count}", { count: online.length })}</h3>
            {online.length ? rows(online, 0) : <p className="core-fr-none">{t("Nobody's on right now")}</p>}
            {offline.length > 0 && <h3 className="core-fr-label">{t("Offline, {count}", { count: offline.length })}</h3>}
            {rows(offline, online.length)}
          </> : <FriendState title={t("No Xbox friends yet")} />
            : line ? <FriendState title={t(line)} actions={feed.state === "expired" ? [{ id: "signin", label: t("Sign in to Xbox"), run: () => go(() => openSignIn("xbox")) }]
              : feed.state === "busy" || feed.state === "refused" ? [] : [{ id: "retry", label: t("Try again"), run: () => void readXboxFriends(true) }]} />
            : <FriendBones />}
        </SetupScroll>
      </FriendColumn>
      <div className="core-fr-under" data-fr-col="list"><CallDock active={active} /></div>
      <FriendColumn id="now" area="side" title={t("Active now")}>
        <SetupScroll label={t("Active now")} frameClassName="is-panel-list core-fr-frame" className="core-fr-scroll">
          {now.length ? now.map(({ friend, game }) => <button key={friend.key} type="button" className="core-fr-card" data-fr-item="" data-fr-key={"now:" + friend.key}
            data-fr-hint="Select" data-fr-options="" onClick={() => setSheet(friend)}>
            <span className="core-fr-who"><FriendFace name={friend.name} src={friend.avatar} status={friend.status} playing /><strong dir="auto">{friend.name}</strong></span>
            <span className="core-fr-what">{game && <Img className="core-fr-art" srcs={game.art.cover} edge={160} cacheLocalCover />}
              <span className="core-fr-copy"><strong dir="auto">{friend.game}</strong>
                {(friend.detail || game) && <small dir="auto">{friend.detail || t("You have it too")}</small>}</span></span>
          </button>) : <p className="core-fr-none">{t("Friends in a game show here")}</p>}
        </SetupScroll>
        <XboxPartyRows active={active} />
        <button type="button" className="core-fr-bar" data-fr-item="" data-fr-key="gamebar" data-fr-hint="Open" onClick={gameBar}>
          <span className="core-fr-bar-icon" aria-hidden="true">{SHEET_ICONS.external}</span>
          <span className="core-fr-copy"><strong>{t("Open Game Bar")}</strong><small>{t("Join or start a party there")}</small></span>
        </button>
      </FriendColumn>
    </div>
    <OptionsSheet open={!!sheet} title={sheet?.name} context="Xbox" sections={[{ rows: sheet ? sheetRows(sheet) : [] }]} onClose={() => setSheet(null)}
      priority={embedded ? priority + 5 : undefined} host={embedded ? root.current?.ownerDocument : undefined} />
  </div>;
}

/** Core 4.0.0 (tour 8): "Turn on messages" (the same switch as Settings › Accounts › Xbox messages in Core), then a quiet
 *  "Not now" that hides the offer for good; either is his choice, and the row doesn't come back. */
function MessagesOffer() {
  const choose = (on: boolean) => {
    void api.log("info", `[core:friends] Xbox page: messages ${on ? "turned on" : "not now"} from the page's first row`);
    void setEternal(on ? { xboxMessages: true, xboxMessagesAsked: true } : { xboxMessagesAsked: true }).catch((error) => toast(errorText(error), "warn"));
  };
  return <>
    <button type="button" className="core-fr-bar core-fr-offer" data-fr-item="" data-fr-key="messages-on" data-fr-hint="Turn on" onClick={() => choose(true)}>
      <span className="core-fr-bar-icon" aria-hidden="true">{SHEET_ICONS.note}</span>
      <span className="core-fr-copy"><strong>{t("Turn on messages")}</strong><small>{t("Read and answer Xbox messages here. Uses your Xbox sign-in")}</small></span>
    </button>
    <button type="button" className="core-fr-bar core-fr-offer is-quiet" data-fr-item="" data-fr-key="messages-later" data-fr-hint="Select" onClick={() => choose(false)}>
      <span className="core-fr-copy"><strong>{t("Not now")}</strong><small>{t("Settings › Accounts has it later")}</small></span>
    </button>
  </>;
}

/** Core 3.4.0 (tour 36, a safe attempt): while an Xbox party program uses the mic, its volume and his mic's mute, right here.
 *  Volume is that program's own mixer level; the mute is the microphone's own (so Jarvis can't hear him either while it's on).
 *  Untested with a real party: the log names the program Core found. */
function XboxPartyRows({ active }: { active: boolean }) {
  const [party, setParty] = useState<{ name: string; row: MixerRow | null; micMuted: boolean | null } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active || !isTauri) { setParty(null); return; }
    let live = true;
    const look = () => void Promise.all([core<{ muted: boolean | null; apps: MicApp[] }>("mic_state"), core<MixerRow[]>("mixer_apps")]).then(([mic, mixer]) => {
      if (!live) return;
      const found = partyProgram(mic.apps, mixer);
      setParty((old) => {
        if (found && old?.name !== found.name) void api.log("info", `[core:party] an Xbox party program is using the mic (${found.name}); its volume and the mic's mute are offered on Friends (untested with a real party)`);
        return found ? { ...found, micMuted: mic.muted } : null;
      });
    }, () => { if (live) setParty(null); });
    look();
    const timer = window.setInterval(look, 3000);
    return () => { live = false; window.clearInterval(timer); };
  }, [active, tick]);
  if (!party) return null;
  const level = party.row?.level ?? null;
  const nextLevel = level === null ? null : PARTY_LEVELS.find((step) => step < level) ?? PARTY_LEVELS[0];
  const setLevel = () => { if (party.row && nextLevel !== null) void core("mixer_set", { pids: party.row.pids, level: nextLevel }).then(() => setTick((n) => n + 1), (error) => toast(errorText(error), "warn")); };
  const setMute = () => { if (party.micMuted === null) return; void core("mic_mute", { muted: !party.micMuted }).then(() => setTick((n) => n + 1), (error) => toast(errorText(error), "warn")); };
  return <>
    {level !== null && <button type="button" className="core-fr-bar" data-fr-item="" data-fr-key="party-volume" data-fr-hint="Lower" onClick={setLevel}>
      <span className="core-fr-bar-icon" aria-hidden="true">{SHEET_ICONS.sliders}</span>
      <span className="core-fr-copy"><strong>{t("Party volume, {n}%", { n: level })}</strong><small>{t("A sets it to {n}%", { n: nextLevel ?? 100 })}</small></span>
    </button>}
    {party.micMuted !== null && <button type="button" className="core-fr-bar" data-fr-item="" data-fr-key="party-mic" data-fr-hint={party.micMuted ? "Unmute" : "Mute"} onClick={setMute}>
      <span className="core-fr-bar-icon" aria-hidden="true">{SHEET_ICONS.mic}</span>
      <span className="core-fr-copy"><strong>{party.micMuted ? t("Your mic is muted") : t("Mute my mic")}</strong>
        <small>{party.micMuted ? t("Nobody can hear you, Jarvis too") : t("Your party and Jarvis stop hearing you")}</small></span>
    </button>}
  </>;
}
