// Core 3.3.0: where the Friends page is, and opening it from anywhere (the widget, a notice, Activities). The page is
// Aster's Discord tab (view "discord") with Steam and Xbox a press away, so everything that opened Discord still does:
// openDiscordTab() lands here on Discord. Kept on this PC: the service used last and the widget's page. Never a name.
import { create } from "zustand";
import { discordTabOpenListeners } from "../../discord";
import { useStore } from "../../store";
import { useCoreMarks } from "../shell/marks";
import { firstSignedIn, serviceOr, type FriendsPlace, type FriendsService } from "./friendsRules";
import { steamFriendsOn, xboxFriendsOn } from "./tabRule";

const LAST = "core.friends.last";
const CARD = "core.friends.card";
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* for this run only */ } };

type FriendsPage = {
  service: FriendsService;
  /** He (or something he pressed) has been on a service before; without that, `useFirstService` says where the page opens. */
  chosen: boolean;
  place: FriendsPlace;
  /** The Steam chat that is open: the friend's opaque key. */
  steamChat: string;
  /** Core 3.5.0: the Xbox chat that is open, by the friend's opaque key ("" picks the newest). */
  xboxChat: string;
  /** Something asked for this service: the page opens on it, whatever else is unread. */
  asked: boolean;
  /** The widget's page. */
  card: FriendsService;
};
export const useFriendsPage = create<FriendsPage>(() => ({
  service: serviceOr(read(LAST)), chosen: !!read(LAST), place: "friends", steamChat: "", xboxChat: "", asked: false, card: serviceOr(read(CARD)),
}));

export function showService(service: FriendsService, patch: Partial<Pick<FriendsPage, "place" | "steamChat" | "xboxChat" | "asked">> = {}) {
  keep(LAST, service);
  useFriendsPage.setState({ service, chosen: true, ...patch });
}
export function showCardPage(card: FriendsService) {
  keep(CARD, card);
  useFriendsPage.setState({ card });
}

/** The Friends page on Steam or Xbox, on a place or in one Steam chat. (Discord: discord.ts openDiscordTab.) */
export function openFriends(service: Exclude<FriendsService, "discord">, to: { place?: FriendsPlace; steamChat?: string; xboxChat?: string } = {}) {
  showService(service, { asked: true, place: to.place ?? (to.steamChat ? "messages" : "friends"), ...(to.steamChat ? { steamChat: to.steamChat } : {}),
    ...(to.xboxChat ? { xboxChat: to.xboxChat } : {}) });
  const hidden = useStore.getState().settings?.aster?.hiddenTabs?.includes("discord") ?? false;
  useStore.setState({ view: "discord", overlay: null, detailsId: null, detailsBackToSearch: false, resumeSearch: false, mediaFromHome: hidden, mediaFolderId: null });
}

/** Every way into Discord's tab lands on Discord. */
export function followDiscordOpenings() {
  discordTabOpenListeners.add(() => showService("discord", { asked: true }));
}

/** Which of Steam and Xbox have someone signed in. */
export const useSteamFriendsOn = () => useStore((state) => steamFriendsOn(state.settings, state.accounts));
export const useXboxFriendsOn = () => useStore((state) => xboxFriendsOn(state.settings, state.accounts));

/** Where the page opens with nothing kept: the first service signed in. */
export function useFirstService(): FriendsService {
  const discord = useStore((state) => state.accounts?.discordLinked === true);
  const steam = useSteamFriendsOn();
  const xbox = useXboxFriendsOn();
  return firstSignedIn({ discord, steam, xbox });
}

/** Core's look: the Friends card shows for Steam or Xbox alone too (src/widgetAvailability.ts). */
export function useCoreFriendsWidget(): boolean {
  const core = useCoreMarks();
  const steam = useSteamFriendsOn();
  const xbox = useXboxFriendsOn();
  return core && (steam || xbox);
}
