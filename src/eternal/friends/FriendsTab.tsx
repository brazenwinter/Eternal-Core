// Core 3.3.0 (boards T25Friends, T25FriendsChat): the one Friends page. Discord is Aster's Discord tab exactly as it was (drawn
// here, kept while he looks at another service); Steam and Xbox are a press of L2 or R2 away, each in the same shape. It
// opens on the service used last, or the one with something unread, and keeps his place: from Discord's Friends he lands
// on Steam's Friends. Aster mode gets Aster's own tab and nothing else.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SectionRibbonProvider } from "../../components/SectionRibbon";
import { observeDiscordState, openDiscordSection, type DiscordWidgetState } from "../../discord";
import { Layer } from "../../input";
import { useStore } from "../../store";
import { DiscordTab } from "../../views/DiscordTab";
import { useMeanings } from "../controls/useMeanings";
import { useCoreMarks } from "../shell/marks";
import { FriendsHead } from "./FriendsHead";
import { discordSectionFor, FRIEND_SERVICES, openingService, placeOfDiscord, turnFriends, type FriendsService } from "./friendsRules";
import { showService, useFirstService, useFriendsPage } from "./open";
import { SteamPane } from "./SteamPane";
import { steamUnreadNow } from "./steamEvents";
import { XboxPane } from "./XboxPane";
import "./friends.css";

/** What sits over Discord's page and keeps L2 and R2 to itself. */
const OVER = "[data-dc-modal], .dc-picture-viewer, .dc-author-overlay, .core-sheet";

const discordUnread = () => {
  let state: DiscordWidgetState | null = null;
  observeDiscordState((now) => { state ??= now; })(); // what Aster read last, without another read
  return liveUnread(state);
};
const liveUnread = (state: DiscordWidgetState | null) => {
  return state && !state.requiresLogin ? state.friends.reduce((sum, friend) => sum + (friend.unread ?? 0), 0) : 0;
};

export function FriendsTab({ active, selected }: { active: boolean; selected: boolean }) {
  return useCoreMarks() ? <CoreFriends active={active} selected={selected} /> : <DiscordTab active={active} />;
}

function CoreFriends({ active, selected }: { active: boolean; selected: boolean }) {
  const sources = useStore((state) => state.settings?.sources);
  // A store he switched off in Settings has no page here.
  const services = useMemo(() => FRIEND_SERVICES.filter((entry) => entry === "discord" || sources?.[entry] !== false), [sources]);
  const page = useFriendsPage();
  const first = useFirstService();
  const wanted = page.chosen ? page.service : first;
  const service: FriendsService = services.includes(wanted) ? wanted : "discord";
  const discord = useRef<HTMLDivElement>(null);
  const discordSeen = useRef(false);
  if (selected && service === "discord") discordSeen.current = true;

  // Leaving the tab fades it out: the page stays drawn until that is over, then goes, and with it its reads.
  const [kept, setKept] = useState(selected);
  if (selected && !kept) setKept(true);
  useEffect(() => {
    if (selected) return;
    const timer = window.setTimeout(() => setKept(false), 600);
    return () => window.clearTimeout(timer);
  }, [selected]);

  // Opened: where something asked for, else the last service, else the one with something unread. Before the first frame.
  useLayoutEffect(() => {
    if (!selected) return;
    const { asked, chosen, service: kept } = useFriendsPage.getState();
    if (asked) return;
    const last = chosen ? kept : first;
    const next = openingService(last, { discord: discordUnread(), steam: services.includes("steam") ? steamUnreadNow() : 0 });
    if (next !== last) showService(next, { place: "messages" });
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (selected && page.asked) useFriendsPage.setState({ asked: false }); }, [selected, page.asked]);

  const turned = useRef(false); // only his own turn fades the mark, never the page opening
  useEffect(() => { if (!selected) turned.current = false; }, [selected]);
  const section = () => discord.current?.querySelector<HTMLElement>("main[data-section]")?.dataset.section;
  const turn = (side: number) => {
    const next = turnFriends(service, side, services);
    if (next === service) return "edge" as const;
    turned.current = true;
    const place = service === "discord" ? placeOfDiscord(section(), page.place) : page.place;
    if (next === "discord") {
      const wanted = discordSectionFor(place, section());
      if (wanted) openDiscordSection(wanted);
    }
    showService(next, { place, asked: false });
    return undefined;
  };
  useMeanings("screen", {
    subTabs: (side) => document.querySelector(OVER) ? "silent" : turn(side),
  }, Layer.view - .5, active && services.length > 1);

  return <SectionRibbonProvider>
    <div className="core-friends" data-service={service}>
      <FriendsHead service={service} services={services} active={active} fade={turned.current} onTurn={(side) => { if (!document.querySelector(OVER)) turn(side); }} />
      {discordSeen.current && <div ref={discord} className={"core-friends-page" + (service === "discord" ? " is-here" : "")} inert={service !== "discord"}>
        <DiscordTab active={active && service === "discord"} />
      </div>}
      {kept && service === "steam" && <div key="steam" className="core-friends-page is-here"><SteamPane active={active} priority={Layer.view} /></div>}
      {kept && service === "xbox" && <div key="xbox" className="core-friends-page is-here"><XboxPane active={active} priority={Layer.view} /></div>}
    </div>
  </SectionRibbonProvider>;
}
