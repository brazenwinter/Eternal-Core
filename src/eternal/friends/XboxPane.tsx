// Core 3.3.0 (board T25FriendsServices): the Xbox page of Friends, Core's own. Friends, who's on and their game, with the
// Xbox sign-in Core has for the library; read only. There is no Messages tab: Microsoft documents no way to read them, so it
// stays hidden, and nothing here can write to anyone. The last row opens Game Bar, where Xbox parties live.
import { useMemo, useRef, useState } from "react";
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
import { libraryByTitle, ROWS_STEP, rowsDrawn, xboxLine, type XboxFriend } from "./friendsRules";
import { useXboxFriendsOn } from "./open";
import { CallDock, FriendBones, FriendColumn, FriendFace, FriendRow, FriendState, presenceText, type Leave, type RowPerson } from "./parts";
import { openGameBar, readXboxFriends, useXboxFriends } from "./xbox";

const playing = (friend: XboxFriend) => friend.status !== "offline" && !!friend.game;
export const xboxPerson = (friend: XboxFriend): RowPerson => ({ key: friend.key, name: friend.name, avatar: friend.avatar, status: friend.status,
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
  const columns = useColumns(root, { place: "xbox", priority, active: active && !sheet, reduced, onExit: embedded?.onExit });
  const { focus } = columns;
  const keyed = (key?: string) => friends?.find((friend) => "xbox:" + friend.key === key || "now:" + friend.key === key);
  useMeanings("screen", {
    tabs: () => "edge",
    options: () => { const friend = focus.options ? keyed(focus.key) : undefined; if (!friend) return "edge"; setSheet(friend); return "silent"; },
  }, priority, active && !sheet);
  const hints: Hint[] = [];
  if (focus.hint) hints.push(["a", focus.hint]);
  if (focus.options) hints.push(["x", "Options"]);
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
