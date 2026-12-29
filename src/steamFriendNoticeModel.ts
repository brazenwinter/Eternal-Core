// Steam friends notifications: what changed between two reads of Steam's friends list.
// Pure logic, no store and no React, so it runs in tests.

export type SteamFriendNotifySettings = {
  /** A friend comes online. */
  online: boolean;
  /** A new chat message. */
  messages: boolean;
  /** An invite to join a game. */
  games: boolean;
  /** An invite to a group chat or voice channel, or a friend calling. */
  chats: boolean;
};
export const STEAM_FRIEND_NOTIFY_DEFAULTS: SteamFriendNotifySettings = { online: true, messages: true, games: true, chats: true };

/** One read, as `steam_friend_events` returns it. Friends are named by the widget's per-account key. */
export type SteamFriendEvents = {
  people: { key: string; name: string; avatar?: string | null; online: boolean }[];
  messages: { key: string; count: number; at: number; text?: string | null }[];
  games: { key: string; appid: number; at: number }[];
  rooms: { key: string; at: number; group?: string | null }[];
  calls: string[];
};

export type SteamFriendNotice = {
  kind: "online" | "message" | "game" | "room" | "call";
  key: string;
  name: string;
  avatar: string | null;
  text?: string | null;
  appid?: number;
  group?: string | null;
};

/** More friends than this coming online at once is Steam reconnecting, not news. */
const ONLINE_BURST = 2;
/** Steam fills its list little by little after it starts: first nobody is online, then everybody, one read after
    the other (seen up to 90 seconds later). Meanwhile who was already online is known from Steam's servers, which
    answer in about a second; only without that answer nobody is announced until this has passed. */
export const STEAM_SETTLES_MS = 180_000;
/** Seconds a message or an invite may be older than the first read and still be news. */
const FRESH = 30;
/** A busy moment still never fills the screen: the rest stays in Steam. */
const MOST_PER_READ = 6;

/** What the watch remembers between two reads. `quiet` is until when Steam is still filling its list, `known` who
    was already online according to Steam's servers when that began. */
export type SteamFriendWatch = { read: SteamFriendEvents; since: number; quiet: number; known?: readonly string[] };

const onlineIn = (events: SteamFriendEvents) => events.people.filter(person => person.online).length;
/** Nothing was followed yet, or everybody went away, or more friends at once than ever leave together: Steam starts,
    or lost its connection. They come back one by one, and that is not news. */
export function steamListStarts(before: SteamFriendWatch | null, read: SteamFriendEvents) {
  if (!before) return true;
  const still = new Set(read.people.filter(person => person.online).map(person => person.key));
  const left = before.read.people.filter(person => person.online && !still.has(person.key)).length;
  return left > ONLINE_BURST || left > 0 && !still.size;
}

/** One more read. `steady`: Steam was already being followed a moment ago (a game just closed), so its list is full,
    unless it lost its connection meanwhile: when its servers answered, who they name is not news either way. */
export function followSteamFriends(before: SteamFriendWatch | null, read: SteamFriendEvents, settings: SteamFriendNotifySettings,
  now = Date.now(), start: { steady?: boolean; known?: readonly string[] } = {}): { watch: SteamFriendWatch; notices: SteamFriendNotice[] } {
  const quiet = start.steady && !start.known && onlineIn(read) ? now : now + STEAM_SETTLES_MS;
  const watch = !before || steamListStarts(before, read) ? { read, since: now, quiet, known: start.known } : { ...before, read };
  return { watch, notices: steamFriendChanges(before?.read ?? null, read, settings, now < watch.quiet ? watch : undefined) };
}

/** `settling`: Steam is still filling its list, since when (milliseconds) and who was already online. */
export function steamFriendChanges(before: SteamFriendEvents | null, after: SteamFriendEvents,
  settings: SteamFriendNotifySettings, settling?: { since: number; known?: readonly string[] }): SteamFriendNotice[] {
  // The first read only learns what is already there: an old unread message is not new.
  if (!before) return [];
  const fresh = (at: number) => settling === undefined || at >= settling.since / 1000 - FRESH;
  const people = new Map(after.people.map(person => [person.key, person]));
  const who = (key: string) => people.get(key);
  const notices: SteamFriendNotice[] = [];
  const add = (notice: Omit<SteamFriendNotice, "name" | "avatar">) => {
    const person = who(notice.key);
    if (person) notices.push({ ...notice, name: person.name, avatar: person.avatar ?? null });
  };

  if (settings.online && (!settling || settling.known)) {
    const wasOnline = new Set(before.people.filter(person => person.online).map(person => person.key));
    const arrived = after.people.filter(person => person.online && !wasOnline.has(person.key) && !settling?.known?.includes(person.key));
    if (arrived.length <= ONLINE_BURST) for (const person of arrived) add({ kind: "online", key: person.key });
  }
  if (settings.messages) for (const message of after.messages) {
    const old = before.messages.find(entry => entry.key === message.key);
    if (fresh(message.at) && (!old || message.count > old.count || message.at > old.at)) add({ kind: "message", key: message.key, text: message.text ?? null });
  }
  if (settings.games) for (const invite of after.games) {
    if (fresh(invite.at) && !before.games.some(entry => entry.key === invite.key && entry.at === invite.at && entry.appid === invite.appid))
      add({ kind: "game", key: invite.key, appid: invite.appid });
  }
  if (settings.chats) {
    for (const invite of after.rooms) {
      if (fresh(invite.at) && !before.rooms.some(entry => entry.key === invite.key && entry.at === invite.at))
        add({ kind: "room", key: invite.key, group: invite.group ?? null });
    }
    for (const key of after.calls) if (!before.calls.includes(key)) add({ kind: "call", key });
  }
  // Invites and calls first: they expire, a message or a friend online can wait.
  const order = { call: 0, game: 1, room: 2, message: 3, online: 4 } as const;
  return notices.sort((a, b) => order[a.kind] - order[b.kind]).slice(0, MOST_PER_READ);
}

/** Saved settings merged over the defaults; anything that is not a boolean is ignored. */
export function steamFriendNotifySettings(saved: unknown): SteamFriendNotifySettings {
  const value = saved && typeof saved === "object" ? saved as Record<string, unknown> : {};
  const pick = (id: keyof SteamFriendNotifySettings) => typeof value[id] === "boolean" ? value[id] as boolean : STEAM_FRIEND_NOTIFY_DEFAULTS[id];
  return { online: pick("online"), messages: pick("messages"), games: pick("games"), chats: pick("chats") };
}
