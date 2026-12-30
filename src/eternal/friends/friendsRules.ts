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

export type XboxFriend = { key: string; name: string; avatar?: string | null; status: "online" | "idle" | "offline"; game?: string | null; detail?: string | null;
  /** Core 3.5.0 (board T34Xbox): the last game an offline friend played, and when they were last on (ms). */
  lastGame?: string | null; seenAt?: number | null };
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

// ---- Xbox messages (Core 3.5.0, tour note 14, board T34Xbox) ---------------------------------------------------------

/** Why messages can't be read or sent: the inbox's state from src-tauri/src/eternal/xbox_messages.rs. */
export type XboxMessagesState = "ok" | "signedOut" | "expired" | "closed" | "busy" | "offline" | "unreadable" | "unknown";
export type XboxConversation = { key: string; unread: number; last?: string | null; mine: boolean; at?: number | null };
export type XboxInbox = { state: XboxMessagesState; conversations: XboxConversation[] };
export type XboxMessage = { id: string; text: string; mine: boolean; at: number };
export type XboxThread = { state: XboxMessagesState; messages: XboxMessage[] };
export type XboxSent = { state: "sent" | "notArrived" | "notSent" | XboxMessagesState; messages: XboxMessage[] };

/** Xbox's own apps stop at 256 characters (xbox_messages.rs MOST_CHARS). */
export const XBOX_TEXT_LIMIT = 256;
/** The drawing's three quick replies. */
export const XBOX_QUICK_REPLIES = ["On my way", "Give me 10 min", "Not tonight"] as const;

/** Why a text can't go, or null. */
export function xboxTextProblem(text: string): string | null {
  if (!text.trim()) return "Write something first";
  if (Array.from(text).length > XBOX_TEXT_LIMIT) return "Xbox takes up to 256 characters";
  return null;
}

/** One calm line for each reason messages aren't there. The friends list stays whatever this says. */
export function xboxMessagesLine(state: XboxMessagesState): string | null {
  switch (state) {
    case "closed": return "Xbox closed the way Core reads messages. Your friends are still here.";
    case "expired": return "Your Xbox sign-in has ended.";
    case "busy": return "Xbox asked Core to wait a few minutes.";
    case "offline": return "Xbox didn't answer.";
    case "unreadable": return "Xbox answered in a way Core can't read yet.";
    case "unknown": return "Core can't find this friend on Xbox right now.";
    case "signedOut": return "Sign in to Xbox to see your messages.";
    default: return null;
  }
}

/** What the friend's row says: playing, or (with the switch on) the last game they played, or how they are. */
export function xboxRowLine(friend: Pick<XboxFriend, "status" | "game" | "detail" | "lastGame">, lastPlayed: boolean): { text: string; playing: boolean } {
  if (friend.status !== "offline" && friend.game) return { text: friend.game, playing: true };
  if (friend.status === "offline" && lastPlayed && friend.lastGame) return { text: "Last played {game}", playing: false };
  if (friend.status === "offline") return { text: "Offline", playing: false };
  return { text: friend.status === "idle" ? "Away" : "Online", playing: false };
}

/** The time at the right of a row: minutes, hours, Yesterday, a weekday within the week, else the date. */
export function xboxWhen(at: number | null | undefined, now: number): { key: string; vars?: Record<string, string | number> } | null {
  if (!at || at > now + 60_000) return null;
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return { key: "Now" };
  if (minutes < 60) return { key: "{n} min", vars: { n: minutes } };
  const day = (time: number) => { const date = new Date(time); return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); };
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days === 0) return { key: "{n} h", vars: { n: Math.floor(minutes / 60) } };
  if (days === 1) return { key: "Yesterday" };
  if (days < 7) return { key: "weekday", vars: { at } };
  return { key: "date", vars: { at } };
}

/** Unread from a friend: what Xbox counts, minus what he has already opened here since (seen: friend key → ms). */
export function xboxUnread(conversation: XboxConversation, seen: Readonly<Record<string, number>>): number {
  if (conversation.mine || !conversation.unread) return 0;
  const opened = seen[conversation.key];
  return opened && conversation.at && conversation.at <= opened ? 0 : conversation.unread;
}

/** New messages since the last look, for the one small notice: a friend whose newest message is theirs and newer. The
 *  first look only learns, so nothing old is announced at start. */
export function xboxNewMessages(before: readonly XboxConversation[] | null, after: readonly XboxConversation[]): XboxConversation[] {
  if (!before) return [];
  const old = new Map(before.map((row) => [row.key, row.at ?? 0]));
  return after.filter((row) => !row.mine && row.last && row.at && row.unread > 0 && row.at > (old.get(row.key) ?? 0));
}

/** The friend a chat opens on: the one asked for, else the newest unread, else the newest conversation, else the first friend. */
export function xboxChatFor(wanted: string, friends: readonly { key: string }[], conversations: readonly XboxConversation[], seen: Readonly<Record<string, number>>): string {
  const known = new Set(friends.map((friend) => friend.key));
  if (wanted && known.has(wanted)) return wanted;
  const listed = [...conversations].filter((row) => known.has(row.key)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return listed.find((row) => xboxUnread(row, seen) > 0)?.key ?? listed[0]?.key ?? friends[0]?.key ?? "";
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

/** Core 4.0.0 (his 3.5.0 tour 8, "Messages not integrated"): the Xbox page's first row offers "Turn on messages" until he
 *  chooses (on, off in Settings, or "Not now"), only while he is signed in to Xbox, and never in the Control Center's card. */
export function offerXboxMessages(state: { signedIn: boolean; messages: boolean | undefined; asked: boolean | undefined; embedded: boolean }): boolean {
  return state.signedIn && !state.embedded && state.messages !== true && state.asked !== true;
}
