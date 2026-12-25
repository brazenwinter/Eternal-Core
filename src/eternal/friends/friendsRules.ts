// Core 3.3.0 (boards T25Friends, T25FriendsChat, T25FriendsServices): the one Friends page and widget, its rules. Pure (no
// React, no value imports), so node tests load them as they are: which service L2/R2 turn to and the place that is kept,
// which one opens, what counts as unread, who leads the conversations, what Steam can send, why a service has nothing to
// show, and when a friend starts a game.
import type { SteamFriendEvents } from "../../steamFriendNoticeModel";

// ---- The services and their places -------------------------------------------------------------------------------------

export type FriendsService = "discord" | "steam" | "xbox";
/** L2/R2 (and the right stick on the widget) turn Discord → Steam → Xbox. */
export const FRIEND_SERVICES: readonly FriendsService[] = ["discord", "steam", "xbox"];
export const FRIEND_SERVICE_NAMES: Record<FriendsService, string> = { discord: "Discord", steam: "Steam", xbox: "Xbox" };

/** Where he is on a service's page, in words all three share. `settings`: Discord's Settings, Steam's Notifications. */
export type FriendsPlace = "friends" | "messages" | "settings";
type DiscordSection = "servers" | "dms" | "friends" | "settings";

/** The next service on L2 (-1) or R2 (1), round the ones given. */
export function turnFriends(current: FriendsService, side: number, services: readonly FriendsService[] = FRIEND_SERVICES): FriendsService {
  if (!services.length) return current;
  const at = services.indexOf(current);
  if (at < 0) return services[0];
  return services[(at + (side < 0 ? -1 : 1) + services.length) % services.length];
}

/** The widget's pages stop at the ends, as every widget's do; null past them. */
export function stepFriends(current: FriendsService, side: number, services: readonly FriendsService[]): FriendsService | null {
  const at = Math.max(0, services.indexOf(current));
  return services[at + (side < 0 ? -1 : 1)] ?? null;
}

export function serviceOr(value: unknown, fallback: FriendsService = "discord"): FriendsService {
  return FRIEND_SERVICES.find((service) => service === value) ?? fallback;
}

/** Nothing kept from before: the page opens on the first service someone is signed in to, not on Discord's sign-in. */
export function firstSignedIn(on: Readonly<Record<FriendsService, boolean>>): FriendsService {
  return FRIEND_SERVICES.find((service) => on[service]) ?? "discord";
}

/** The place a Discord section stands for. Servers are Discord's alone: from there he lands on Friends. */
export function placeOfDiscord(section: string | undefined, before: FriendsPlace = "friends"): FriendsPlace {
  return section === "dms" ? "messages" : section === "settings" ? "settings" : section === "friends" || section === "servers" ? "friends" : before;
}

/** Discord's section for a place, or null when the one it is on already stands for it (Servers stays Servers). */
export function discordSectionFor(place: FriendsPlace, current: string | undefined): DiscordSection | null {
  if (current && placeOfDiscord(current) === place) return null;
  return place === "messages" ? "dms" : place;
}

/** "It opens on the service you used last, or the one with something unread." */
export function openingService(last: FriendsService, unread: Partial<Record<FriendsService, number>>): FriendsService {
  if (unread[last]) return last;
  return FRIEND_SERVICES.find((service) => !!unread[service]) ?? last;
}

// ---- Steam: unread and conversations ----------------------------------------------------------------------------------

/** What he has already seen in Core. Steam's own app keeps counting a chat until it is opened there. */
export type SeenChats = Record<string, { at: number; count: number }>;
export type UnreadChat = SteamFriendEvents["messages"][number];

export function unreadChats(events: SteamFriendEvents | null | undefined, seen: SeenChats): UnreadChat[] {
  return (events?.messages ?? []).filter((chat) => {
    const old = seen[chat.key];
    return !old || chat.at > old.at || chat.count > old.count;
  }).sort((a, b) => b.at - a.at);
}

/** Marks a chat as seen, up to the message Steam names now. The same object when nothing changes. */
export function seeChat(seen: SeenChats, events: SteamFriendEvents | null | undefined, key: string): SeenChats {
  const chat = events?.messages.find((entry) => entry.key === key);
  const old = seen[key];
  if (!chat || (old && old.at === chat.at && old.count === chat.count)) return seen;
  return { ...seen, [key]: { at: chat.at, count: chat.count } };
}

/** Kept text → what he has seen; anything odd counts as nothing. Steam's counts start over once a chat is read there, so
 *  only the chats Steam still lists as unread are worth keeping (`listed`). */
export function readSeen(text: string | null | undefined): SeenChats {
  try {
    const saved: unknown = JSON.parse(text ?? "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved as Record<string, { at?: unknown; count?: unknown }>)
      .filter(([key, value]) => /^[0-9a-f]{18}$/.test(key) && Number.isFinite(value?.at) && Number.isFinite(value?.count))
      .slice(0, 200)) as SeenChats;
  } catch { return {}; }
}
export function keepListed(seen: SeenChats, events: SteamFriendEvents): SeenChats {
  const listed = new Set(events.messages.map((chat) => chat.key));
  const kept = Object.entries(seen).filter(([key]) => listed.has(key));
  return kept.length === Object.keys(seen).length ? seen : Object.fromEntries(kept);
}

type Person = { key: string; name: string; status: string; playing?: boolean };
/** The Messages list: who wrote and waits first (newest first), then the chats opened in Core lately, then who is on. Steam
 *  gives no list of past conversations, so friends who are offline and quiet are on the Friends tab only. */
export function conversationOrder<T extends Person>(friends: readonly T[], unread: readonly UnreadChat[], recent: readonly string[], open?: string): T[] {
  const byKey = new Map(friends.map((friend) => [friend.key, friend]));
  const keys = [...unread.map((chat) => chat.key), ...recent, ...(open ? [open] : []),
    ...friends.filter((friend) => friend.status !== "offline").map((friend) => friend.key)];
  return [...new Set(keys)].flatMap((key) => { const friend = byKey.get(key); return friend ? [friend] : []; });
}

/** The chats opened in Core, newest first: who, never what. */
export function rememberChat(recent: readonly string[], key: string, most = 20): string[] {
  return [key, ...recent.filter((entry) => entry !== key)].slice(0, most);
}

// ---- Steam: sending ---------------------------------------------------------------------------------------------------

export const STEAM_TEXT_LIMIT = 500;
export const STEAM_QUICK_REPLIES = ["On my way", "Give me 10 minutes", "Not tonight"] as const;

/** Why Steam's chat can't take a text (the same rules as src-tauri/src/steam_chat.rs valid_message), or null. */
export function steamTextProblem(text: string): string | null {
  if (!text.trim()) return "Write something first";
  if (Array.from(text).length > STEAM_TEXT_LIMIT) return "Steam takes up to 500 characters";
  if (/^\s*\//u.test(text) || /[[\]\p{Cc}]/u.test(text)) return "Steam takes plain text here: no brackets, no new lines, no slash at the start";
  return null;
}

/** Bubbles as they are drawn: the time under the last one of a run, a day where it changes. */
export type ChatLine = { text: string; mine: boolean; timestamp: number; invite?: number };
export type ChatBubble = ChatLine & { day: boolean; time: boolean };
const RUN = 5 * 60;
export function chatBubbles(messages: readonly ChatLine[], dayOf: (seconds: number) => string): ChatBubble[] {
  return messages.map((message, at) => {
    const before = messages[at - 1], after = messages[at + 1];
    const day = !before || dayOf(before.timestamp) !== dayOf(message.timestamp);
    const time = !after || after.mine !== message.mine || after.timestamp - message.timestamp > RUN || dayOf(after.timestamp) !== dayOf(message.timestamp);
    return { ...message, day, time };
  });
}

/** "12:40", "1:02:03". */
export function callTime(since: number, now: number): string {
  const all = Math.max(0, Math.floor((now - since) / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(all / 3600), minutes = Math.floor(all / 60) % 60;
  return hours ? `${hours}:${two(minutes)}:${two(all % 60)}` : `${minutes}:${two(all % 60)}`;
}

// ---- Why there is nothing to show --------------------------------------------------------------------------------------

export type SteamLink = { installed: boolean; running: boolean; remoteControl: boolean } | null;
export type SteamBlock = "missing" | "switch" | "closed" | null;
/** What stands between Core and Steam's chat. Null while Core doesn't know, or when nothing does. The switch comes before
 *  "closed": without it, starting Steam changes nothing. */
export function steamBlock(link: SteamLink): SteamBlock {
  if (!link) return null;
  return !link.installed ? "missing" : !link.remoteControl ? "switch" : !link.running ? "closed" : null;
}

export type XboxFriend = { key: string; name: string; avatar?: string | null; status: "online" | "idle" | "offline"; game?: string | null; detail?: string | null };
export type XboxAnswer = { state: "ok" | "signedOut" | "expired" | "refused" | "busy" | "offline" | "unreadable"; friends: XboxFriend[] };
export type XboxFeed = { state: XboxAnswer["state"] | "loading"; friends?: XboxFriend[]; good: number };

/** How long the last good list outlives failed reads. */
export const XBOX_KEEP_MS = 3 * 60_000;
/** The next state of the list. A short absence keeps the friends on screen; an ended sign-in never does. */
export function xboxNext(before: XboxFeed, answer: XboxAnswer, now: number): XboxFeed {
  if (answer.state === "ok") return { state: "ok", friends: answer.friends, good: now };
  const passing = answer.state === "busy" || answer.state === "offline" || answer.state === "unreadable";
  if (passing && before.friends && now - before.good < XBOX_KEEP_MS) return { ...before, state: "ok" };
  return { state: answer.state, friends: undefined, good: 0 };
}

/** One plain line for each reason. */
export function xboxLine(state: XboxFeed["state"]): string | null {
  switch (state) {
    case "expired": return "Your Xbox sign-in has ended.";
    case "refused": return "Xbox doesn't let Core read this account's friends.";
    case "busy": return "Xbox asked Core to wait a few minutes.";
    case "offline": return "Xbox didn't answer.";
    case "unreadable": return "Xbox answered in a way Core can't read yet.";
    default: return null;
  }
}

/** A friend's game in his own library, by its title: Xbox gives a name, not a store id. */
export function libraryByTitle<T extends { name: string; hidden?: boolean; kind?: string | null; installed?: boolean }>(games: readonly T[], title?: string | null): T | undefined {
  const plain = (text: string) => text.replace(/[™®©]/g, "").replace(/\s*\((?:pc|windows|xbox[^)]*)\)\s*$/i, "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
  const wanted = title ? plain(title) : "";
  if (!wanted) return undefined;
  const found = games.filter((game) => !game.hidden && game.kind !== "app" && plain(game.name) === wanted);
  return found.find((game) => game.installed) ?? found[0];
}

// ---- Notices ----------------------------------------------------------------------------------------------------------

/** Core's defaults for Steam's notices: "The two chatty ones start off". His saved choice always wins; Aster mode keeps Aster's. */
export function coreSteamNotify(saved: unknown, core: boolean): unknown {
  return core ? { online: false, ...(saved && typeof saved === "object" ? saved : {}) } : saved;
}

export type Playing = { key: string; name: string; avatar?: string | null; status: string; appid?: number | null; game?: string | null };
/** More friends than this starting at once is Steam coming back, not news. */
const STARTS_BURST = 4;
/** Friends who started a game (or another one) between two reads of the list. The first read only learns. */
export function gameStarts(before: readonly Playing[] | null, after: readonly Playing[]): Playing[] {
  if (!before) return [];
  const game = (friend?: Playing) => !friend || friend.status === "offline" ? "" : friend.appid ? "app:" + friend.appid : friend.game ? "name:" + friend.game : "";
  const old = new Map(before.map((friend) => [friend.key, friend]));
  // A friend the earlier read didn't have is new to the list, not to the game.
  const started = after.filter((friend) => old.has(friend.key) && game(friend) && game(friend) !== game(old.get(friend.key)));
  return started.length > STARTS_BURST ? [] : started;
}

// ---- Long lists -------------------------------------------------------------------------------------------------------

export const ROWS_STEP = 60;
/** How many rows of a long list are drawn once row `at` has the focus: always a screen or two past it. */
export function rowsDrawn(drawn: number, at: number, total: number): number {
  return at < drawn - 15 || drawn >= total ? drawn : Math.min(total, drawn + ROWS_STEP);
}
