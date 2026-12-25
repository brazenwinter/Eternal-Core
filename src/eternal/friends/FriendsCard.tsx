// Core 3.3.0 (board T25FriendsServices): the one Friends widget, id "discord" as before. The right stick turns it: Discord's
// own card (pins, calls, unchanged), Steam friends with the last message, Xbox friends with Game Bar on the last row. Only
// the services he is signed in to have a page; with Discord alone it is the card it always was. Start opens the page the
// card is on, larger; holding Start opens the Friends page there (extended.tsx).
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DiscordIcon } from "../../components/DiscordParts";
import { t } from "../../i18n";
import { openDiscordTab } from "../../discord";
import { useSteamFriends } from "../../steamFriends";
import { onlineFaces } from "../../steamFriendsModel";
import { openGameDetails, openSignIn, useStore } from "../../store";
import type { Game } from "../../types";
import { WidgetDots } from "../controlCenter/dots";
import { useWidgetPager } from "../controlCenter/pager";
import { useWidgetOptions, WidgetOptionsSheet, type SheetRow } from "../controlCenter/options";
import { useCoreMarks } from "../shell/marks";
import { agoText } from "../shell/notices";
import { SHEET_ICONS } from "../ui/OptionsSheet";
import { libraryByTitle, stepFriends, xboxLine, type FriendsService } from "./friendsRules";
import { ServiceMark } from "./icon";
import { openFriends, showCardPage, useFriendsPage, useSteamFriendsOn, useXboxFriendsOn } from "./open";
import { FriendFace, useSteamCallNow, type Leave, type RowPerson } from "./parts";
import { steamPerson, SteamPane } from "./SteamPane";
import { useSteamUnread } from "./steamEvents";
import { openGameBar, useXboxFriends } from "./xbox";
import { xboxPerson, XboxPane } from "./XboxPane";

/** The card's pages: the services signed in, in the page's order. */
function useCardPages(): { page: FriendsService; pages: FriendsService[] } {
  const discord = useStore((state) => state.accounts?.discordLinked === true);
  const steam = useSteamFriendsOn();
  const xbox = useXboxFriendsOn();
  const wanted = useFriendsPage((state) => state.card);
  const pages: FriendsService[] = [];
  if (discord) pages.push("discord");
  if (steam) pages.push("steam");
  if (xbox) pages.push("xbox");
  // Nobody signed in anywhere: Discord's card, which offers its sign-in.
  return { pages, page: pages.includes(wanted) ? wanted : pages[0] ?? "discord" };
}
/** Hold Start on the card: the Friends page, on the service the card shows. */
export function openCardPage(leave: Leave) {
  const { card } = useFriendsPage.getState();
  const { accounts, settings } = useStore.getState();
  const steam = accounts?.steam?.connected && settings?.sources.steam !== false;
  const xbox = !!accounts?.xboxGamertag?.trim() && settings?.sources.xbox !== false;
  const to = card === "steam" && steam ? "steam" : card === "xbox" && xbox ? "xbox"
    : accounts?.discordLinked ? "discord" : steam ? "steam" : xbox ? "xbox" : "discord";
  leave(() => to === "discord" ? openDiscordTab() : openFriends(to), false, true);
}

export function FriendsPreview({ active, leave, expand, priority, children }: {
  active: boolean; leave: Leave; expand: () => void; priority: number; children: ReactNode;
}) {
  const core = useCoreMarks();
  const { page, pages } = useCardPages();
  const turns = core && pages.length > 1;
  const [turned, setTurned] = useState(false); // only a turn fades in, never the Control Center opening
  useWidgetPager("discord", active && turns, (side) => {
    const next = stepFriends(page, side, pages);
    if (!next) return false;
    setTurned(true);
    showCardPage(next);
    return true;
  });
  if (!core) return <>{children}</>;
  // The frame is Discord's card's own (cc-discord-preview is-idle): the same edges, size and hidden heading on every page.
  return <div className={"core-fcard" + (turns ? " has-dots" : "") + (turned ? " is-turned" : "")} data-service={page}>
    {page === "discord" ? children : <div key={page} className="cc-discord-preview is-idle">
      {page === "steam" ? <SteamCard active={active} leave={leave} expand={expand} priority={priority} />
        : <XboxCard active={active} leave={leave} priority={priority} />}
    </div>}
    {turns && <WidgetDots count={pages.length} index={pages.indexOf(page)} />}
  </div>;
}

/** Start on the card: the page it shows, in the Control Center's larger view. */
export function FriendsExtended({ back, leave, priority, children }: { back: () => void; leave: Leave; priority: number; children: ReactNode }) {
  const core = useCoreMarks();
  const { page } = useCardPages();
  if (!core || page === "discord") return <>{children}</>;
  return <section className="cc-widget-page sf-page core-fr-embed" aria-label={t("Friends")}>
    <h2 className="core-fr-embed-head"><ServiceMark service={page} />{t("Friends")}</h2>
    {page === "steam" ? <SteamPane active priority={priority} embedded={{ leave, onExit: back }} />
      : <XboxPane active priority={priority} embedded={{ leave, onExit: back }} />}
  </section>;
}

function CardHead({ service, online }: { service: FriendsService; online?: number }) {
  return <header className="core-fcard-head"><strong><ServiceMark service={service} />{t("Friends")}</strong>
    {online !== undefined && <span>{t("{count} online", { count: online })}</span>}</header>;
}
function CardFaces({ people, id, onPress }: { people: RowPerson[]; id: string; onPress: (key: string) => void }) {
  return <div className="core-fcard-faces" role="group" aria-label={t("Online now")}>
    {people.map((person) => <button key={person.key} type="button" className="core-fcard-face" data-cc-widget-control={id + person.key}
      aria-label={person.name + ", " + person.line} onClick={() => onPress(person.key)}>
      <FriendFace name={person.name} src={person.avatar} status={person.status} playing={person.playing} />
      <b dir="auto">{person.name}</b><small dir="auto" className={person.playing ? "is-playing" : undefined}>{person.line}</small>
    </button>)}
  </div>;
}
/** Focus on a control that goes away with its page comes back to the card. */
function useCardFocus() {
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const widget = card.current?.closest<HTMLElement>("[data-widget=discord]");
    return () => { if (widget?.contains(widget.ownerDocument.activeElement)) widget.focus({ preventScroll: true }); };
  }, []);
  return card;
}

function SteamCard({ active, leave, expand, priority }: { active: boolean; leave: Leave; expand: () => void; priority: number }) {
  const card = useCardFocus();
  const { views, failed, retry } = useSteamFriends(card);
  const unread = useSteamUnread(true, card);
  const call = useSteamCallNow();
  const options = useWidgetOptions("discord", active, priority);
  const online = views ? onlineFaces(views, views.length) : undefined;
  const last = unread[0];
  const from = last && views?.find((friend) => friend.key === last.key);
  const count = unread.reduce((sum, chat) => sum + chat.count, 0);
  const rows: SheetRow[] = [
    { id: "page", title: t("Open Friends"), icon: <ServiceMark service="steam" />, press: () => leave(() => openFriends("steam"), false, true) },
    { id: "messages", title: t("Messages"), icon: <DiscordIcon name="message" />, press: () => leave(() => openFriends("steam", { place: "messages" }), false, true) },
    { id: "notices", title: t("Steam notifications"), icon: <DiscordIcon name="bell" />, press: () => leave(() => openFriends("steam", { place: "settings" }), false, true) },
  ];
  return <div ref={card} className="core-fcard-body">
    <CardHead service="steam" online={online?.length} />
    <p className="core-fcard-label">{t(online && !online.length ? "Nobody's on right now" : "Online now")}</p>
    {online ? <CardFaces people={online.slice(0, 5).map((friend) => steamPerson(friend))} id="steam-" onPress={(key) => leave(() => openFriends("steam", { steamChat: key }), false, true)} />
      : failed ? <div className="core-fcard-faces is-state"><span>{t("Steam's friends list didn't answer.")}</span>
        <button type="button" className="core-fr-button" data-cc-widget-control="steam-retry" onClick={retry}>{t("Try again")}</button></div>
        : <div className="core-fcard-faces" aria-hidden="true" />}
    {/* A: that chat, in the larger view here; writing needs Core in front, and the chat says so. */}
    <button type="button" className="core-fcard-row" data-cc-widget-control="steam-messages" onClick={() => {
      if (from) useFriendsPage.setState({ place: "messages", steamChat: from.key }); else useFriendsPage.setState({ place: "messages" });
      expand();
    }}>
      <DiscordIcon name={call ? "phone" : "message"} />
      <span className="core-fr-copy">{call && !from ? <><strong dir="auto">{call.name ? t("In a call with {name}", { name: call.name }) : t("In a call on Steam")}</strong><small className="is-playing">{t("Steam")}</small></>
        : from ? <><strong dir="auto">{from.name}: {last.text ?? t("New message")}</strong>{last.at > 0 && <small>{agoText(last.at * 1000)}</small>}</>
        : <><strong>{t("Messages")}</strong><small>{t("Nothing new")}</small></>}</span>
      {count > 0 && <b className="core-fr-count">{count > 99 ? "99+" : count}</b>}
    </button>
    {options.open && <WidgetOptionsSheet title={t("Friends")} meta="Steam" rows={rows} onClose={options.close} priority={priority + 5} anchor={card} />}
  </div>;
}

function XboxCard({ active, leave, priority }: { active: boolean; leave: Leave; priority: number }) {
  const card = useCardFocus();
  const feed = useXboxFriends(true, card);
  const options = useWidgetOptions("discord", active, priority);
  const on = feed.friends?.filter((friend) => friend.status !== "offline");
  const people = on && [...on.filter((friend) => friend.game), ...on.filter((friend) => !friend.game)].map(xboxPerson);
  const line = xboxLine(feed.state);
  const rows: SheetRow[] = [
    { id: "page", title: t("Open Friends"), icon: <ServiceMark service="xbox" />, press: () => leave(() => openFriends("xbox"), false, true) },
    { id: "bar", title: t("Open Game Bar"), icon: SHEET_ICONS.external, press: () => leave(() => void openGameBar(), true) },
  ];
  // A on a friend: their game here, or the page.
  const press = (key: string) => {
    const game = libraryByTitle(useStore.getState().games, feed.friends?.find((friend) => friend.key === key)?.game) as Game | undefined;
    leave(() => game ? openGameDetails(game) : openFriends("xbox"), false, true);
  };
  return <div ref={card} className="core-fcard-body">
    <CardHead service="xbox" online={people?.length} />
    <p className="core-fcard-label">{t(people && !people.length ? "Nobody's on right now" : "Online now")}</p>
    {people ? <CardFaces people={people.slice(0, 5)} id="xbox-" onPress={press} />
      : line ? <div className="core-fcard-faces is-state"><span>{t(line)}</span>
        {feed.state === "expired" && <button type="button" className="core-fr-button" data-cc-widget-control="xbox-signin" onClick={() => leave(() => openSignIn("xbox"), false, true)}>{t("Sign in to Xbox")}</button>}</div>
        : <div className="core-fcard-faces" aria-hidden="true" />}
    <button type="button" className="core-fcard-row" data-cc-widget-control="xbox-gamebar" onClick={() => leave(() => void openGameBar(), true)}>
      {SHEET_ICONS.external}
      <span className="core-fr-copy"><strong>{t("Open Game Bar")}</strong><small>{t("Join or start a party there")}</small></span>
    </button>
    {options.open && <WidgetOptionsSheet title={t("Friends")} meta="Xbox" rows={rows} onClose={options.close} priority={priority + 5} anchor={card} />}
  </div>;
}
