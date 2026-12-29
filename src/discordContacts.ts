import type { DiscordEntry, DiscordFriend, DiscordStatus, DiscordWidgetState } from "./discord";

type GameActivity = Pick<DiscordEntry, "gameName" | "gameSince" | "gamePlatform" | "gameIcon" | "recentGame" | "status">;
export type FriendActivityReply = GameActivity & { accountId: string; personId: string; recentGameCleared?: boolean };

const SNOWFLAKE = /^\d{16,20}$/;
// Discord's application icons only; anything else is dropped rather than shown.
const ICON = /^https:\/\/cdn\.discordapp\.com\/app-icons\/\d{16,20}\/[a-f0-9]{32}\.png\?size=64$/i;
const gameIconOf = (icon?: string) => typeof icon === "string" && ICON.test(icon) ? icon : undefined;

// Only Discord supplies the timestamp. A live title disappearing is not a play-history event.
export function recentDiscordGame(game: GameActivity["recentGame"], now = Date.now()) {
  const name = typeof game?.name === "string" ? game.name.trim() : "";
  if (!game || !name || name.length > 120 || !Number.isSafeInteger(game.at) || game.at <= 0 ||
      game.at > now || now - game.at > 30 * 86400000) return;
  const icon = gameIconOf(game.icon);
  return icon ? { name, at: game.at, icon } : { name, at: game.at };
}

/** When a live session began, only if Discord gave a plausible start (never in the future, under a week). */
export function discordGameSince(since: number | undefined, now = Date.now()) {
  return typeof since === "number" && Number.isSafeInteger(since) && since > 0 && since <= now + 60000 && now - since < 7 * 86400000
    ? Math.min(since, now) : undefined;
}

export function discordSpotlight(face: GameActivity, profile?: FriendActivityReply) {
  // A matching profile is read after the roster. A newly online friend
  // can already be playing while the directory still says offline.
  const status = profile?.status ?? face.status;
  const fromProfile = status !== "offline" && !!profile?.gameName?.trim();
  const live = fromProfile ? profile : status !== "offline" && face.status !== "offline" && face.gameName?.trim() ? face : undefined;
  const playing = live?.gameName?.trim() || undefined;
  // An authoritative empty profile withdraws the card. A status-only reply does not.
  const recent = playing || profile?.recentGameCleared ? undefined :
    recentDiscordGame(profile?.recentGame) ?? recentDiscordGame(face.recentGame);
  return { status, playing, recent, title: playing || recent?.name,
    since: playing ? discordGameSince(live?.gameSince) : undefined,
    platform: playing ? live?.gamePlatform : undefined,
    icon: playing ? gameIconOf(live?.gameIcon) : recent?.icon };
}

/** Rows read without a user ID take the one of the only friend with that name, when that friend is not drawn already. */
function namedFriends(people: DiscordEntry[], directory: readonly DiscordEntry[]) {
  const nameless = people.filter(person => !SNOWFLAKE.test(person.id));
  if (!nameless.length) return people;
  const only = (list: DiscordEntry[]) => {
    const names = new Map<string, DiscordEntry | null>();
    for (const entry of new Map(list.map(person => [person.id, person])).values()) {
      const name = plainName(entry.name);
      names.set(name, names.has(name) ? null : entry);
    }
    return names;
  };
  const rows = only(nameless), friends = only(directory.filter(person => SNOWFLAKE.test(person.id)));
  const listed = new Set(people.map(person => person.id));
  return people.map(person => {
    const name = plainName(person.name);
    const friend = name && rows.get(name) === person && !person.bot && !person.blocked && !person.request ? friends.get(name) : undefined;
    if (!friend || listed.has(friend.id) || friend.bot || friend.blocked || friend.request) return person;
    return { ...person, id: friend.id, dm: person.dm ?? friend.dm, status: person.status ?? friend.status, messageable: friend.messageable,
      ...(person.gameName ? undefined : { gameName: friend.gameName, gameSince: friend.gameSince, gamePlatform: friend.gamePlatform, gameIcon: friend.gameIcon }),
      recentGame: person.recentGame ?? friend.recentGame };
  });
}

export function discordWidgetPeople(state: DiscordWidgetState | null) {
  if (!state?.accountId || state.requiresLogin) return state?.people ?? [];
  const directory = state.friendsAll ?? state.friendLists?.all ?? [];
  const online = namedFriends(state.people ?? [], directory);
  // The "online" tab deliberately excludes offline contacts. Restore only roster
  // entries with shared activity, preserving the existing order and DM matches.
  const listed = new Set(online.map(person => person.id));
  const extra = directory.filter(person =>
    !listed.has(person.id) && person.id !== state.accountId && SNOWFLAKE.test(person.id) &&
    !person.bot && !person.blocked && !person.request && !!discordSpotlight(person).title);
  return extra.length ? [...online, ...extra] : online;
}

// A pin identifies a conversation. A presence identifies an account, whose
// display name may differ in the conversation. Only a direct avatar URL
// carries a user ID. Generic avatars, group icons and display names do not.
function avatarOwner(avatar?: string) {
  return /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\/avatars\/(\d{16,20})\//i.exec(avatar ?? "")?.[1];
}
/** Discord's generic avatar: shared by many accounts, so it never outranks a personal one. */
const genericAvatar = (avatar?: string) => !avatar || /\/embed\/avatars\//.test(avatar);
const betterAvatar = (first?: string, second?: string) => genericAvatar(first) && !genericAvatar(second) ? second : first ?? second;

/** The friend a saved pin is with: what this read says, or what was kept with the pin when it was last known.
    A conversation Discord has not drawn has no status of its own: its friend's is the pin's. */
export function discordPinOwner(pin: DiscordFriend, state: Pick<DiscordWidgetState, "dmOwners" | "accountId" | "friendActivity"> | null): DiscordFriend {
  const owner = pin.recipientId ?? state?.dmOwners?.[pin.id] ?? pin.person;
  if (!owner || owner === state?.accountId) return pin;
  const live = pin.status ? undefined : state?.friendActivity?.[owner];
  return live || !pin.recipientId ? { ...pin, ...live, recipientId: owner } : pin;
}

const plainName = (name?: string) => (name ?? "").normalize("NFC").trim().toLowerCase();

/** `owners` are the client's own conversation → friend pairs; a pinned conversation Discord has not drawn still has its friend.
    `directory` is every friend, also the ones not shown: a name counts only when a single friend has it.
    `others` are the conversations Discord says are not with a friend: a friend's name on one proves nothing. */
export function discordContacts(conversations: DiscordFriend[], people: DiscordEntry[], owners?: Record<string, string>,
  directory: readonly DiscordEntry[] = people, others: readonly string[] = []) {
  const known = (dm: DiscordFriend) => {
    const listed = owners?.[dm.id];
    return dm.recipientId ?? (listed && SNOWFLAKE.test(listed) ? listed : undefined);
  };
  const ownerOf = (dm?: DiscordFriend) => dm && (known(dm) ?? avatarOwner(dm.avatar));
  const byDM = new Map(conversations.map(dm => [dm.id, dm]));
  const byOwner = new Map<string, DiscordFriend | null>();
  // A group without a picture of its own shows a member's: what Discord says outranks what a picture suggests.
  for (const sure of [true, false]) {
    const claims = new Map<string, DiscordFriend | null>();
    for (const dm of conversations) {
      const owner = sure ? known(dm) : known(dm) ? undefined : avatarOwner(dm.avatar);
      if (!owner || byOwner.has(owner)) continue;
      claims.set(owner, claims.has(owner) && claims.get(owner)?.id !== dm.id ? null : dm);
    }
    for (const [owner, dm] of claims) byOwner.set(owner, dm);
  }
  const peers = new Map<string, DiscordEntry | null>();
  const matches = new Map<string, DiscordFriend>();
  const unique = new Map<string, DiscordEntry>();
  for (const person of people) {
    if (person.bot || person.blocked || person.request || unique.has(person.id)) continue;
    unique.set(person.id, person);
    const owner = SNOWFLAKE.test(person.id) ? person.id : avatarOwner(person.avatar);
    const explicit = person.dm ? byDM.get(person.dm) : undefined;
    const claimed = ownerOf(explicit);
    if (owner && claimed && owner !== claimed) continue;
    const match = explicit ?? (owner ? byOwner.get(owner) : undefined);
    if (match) {
      peers.set(match.id, peers.has(match.id) ? null : person);
      matches.set(person.id, match);
    }
  }
  // Andrea, 27 Dec: a pinned friend was still shown twice when Discord had not said yet whose conversation it is
  // and the pin had no picture. One friend and one such conversation with the same name are the same person.
  const same = new Map<string, number>();
  for (const id of new Map(directory.map(person => [person.id, plainName(person.name)])).values()) same.set(id, (same.get(id) ?? 0) + 1);
  // That was not enough: his pin did have its friend, and it was the friend's row that had no user ID, because Discord's
  // default picture has none in its address. Such a row may also be the friend of a conversation that has one.
  const unowned = new Map<string, DiscordFriend | null>(), owned = new Map<string, DiscordFriend | null>();
  for (const dm of byDM.values()) {
    const name = plainName(dm.name);
    if (!name || dm.bot || peers.has(dm.id) || others.includes(dm.id)) continue;
    const list = ownerOf(dm) ? owned : unowned;
    list.set(name, list.has(name) ? null : dm);
  }
  const drawn = new Map<string, number>();
  for (const person of unique.values()) drawn.set(plainName(person.name), (drawn.get(plainName(person.name)) ?? 0) + 1);
  const ownedBy = (person: DiscordEntry, name: string) => {
    if (SNOWFLAKE.test(person.id) || avatarOwner(person.avatar)) return;
    const dm = owned.get(name), owner = ownerOf(dm ?? undefined);
    // Never when that friend has a row of their own, or when the name is known to be another friend's.
    return dm && owner && !unique.has(owner) && !directory.some(friend => SNOWFLAKE.test(friend.id) && friend.id !== owner && plainName(friend.name) === name)
      ? dm : undefined;
  };
  const elsewhere = new Set(Object.values(owners ?? {}));
  for (const person of unique.values()) {
    const name = plainName(person.name);
    const dm = unowned.has(name) ? unowned.get(name) : ownedBy(person, name);
    // Two people on the page with this name: it is not known which of them the conversation is with.
    if ((drawn.get(name) ?? 0) > 1) continue;
    if (!dm || matches.has(person.id) || elsewhere.has(person.id) || (same.get(name) ?? 1) > 1 || peers.has(dm.id)) continue;
    peers.set(dm.id, person);
    matches.set(person.id, dm);
  }
  const enrich = (dm: DiscordFriend): DiscordFriend => {
    const peer = peers.get(dm.id);
    const owner = ownerOf(dm);
    const recipientId = dm.recipientId ?? (peer && SNOWFLAKE.test(peer.id) ? peer.id : undefined) ?? (!dm.bot && owner && byOwner.get(owner) === dm ? owner : undefined);
    if (!peer) return recipientId && !dm.recipientId ? { ...dm, recipientId } : dm;
    const game = dm.gameName ? dm : peer.gameName ? peer : undefined;
    return { ...dm, recipientId, status: peer.status ?? dm.status, avatar: betterAvatar(peer.avatar, dm.avatar),
      gameName: game?.gameName, gameSince: game?.gameSince, gamePlatform: game?.gamePlatform, gameIcon: game?.gameIcon,
      recentGame: dm.recentGame ?? peer.recentGame };
  };
  return { people: [...unique.values()], enrich, match: (person: DiscordEntry) => matches.get(person.id) };
}

export type DiscordFaceLike = { key: string; name: string; avatar?: string; status?: DiscordStatus; detail?: string; unread?: number;
  pinned?: boolean; dm?: string; person?: string; gameName?: string; gameSince?: number; gamePlatform?: "xbox" | "playstation";
  gameIcon?: string; recentGame?: { name: string; at: number; icon?: string } };

const presenceRank = (status?: DiscordStatus) => status === undefined ? 0 : status === "offline" ? 1 : 2;

/** One face per Discord account. Entries for the same user ID (a pinned conversation and the friend's
    presence, say) become one: the first keeps its place and key, the pin, the personal avatar, the
    freshest presence and the game are taken from whichever entry has them. Entries without a user ID
    are left alone: a name or a generic avatar never proves two entries are the same person. */
export function mergeDiscordFaces<T extends DiscordFaceLike>(faces: readonly T[]): T[] {
  const at = new Map<string, number>();
  const out: T[] = [];
  for (const face of faces) {
    const id = face.person && SNOWFLAKE.test(face.person) ? face.person : undefined;
    const index = id ? at.get(id) : undefined;
    if (index === undefined) {
      if (id) at.set(id, out.length);
      out.push(face);
      continue;
    }
    const first = out[index];
    const game = first.gameName ? first : face.gameName ? face : undefined;
    const recent = [first.recentGame, face.recentGame].filter(Boolean).sort((a, b) => b!.at - a!.at)[0];
    out[index] = { ...first, pinned: first.pinned || face.pinned || undefined, dm: first.dm ?? face.dm,
      avatar: betterAvatar(first.avatar, face.avatar),
      status: presenceRank(face.status) > presenceRank(first.status) ? face.status : first.status,
      detail: first.detail ?? face.detail,
      unread: Math.max(first.unread ?? 0, face.unread ?? 0) || undefined,
      gameName: game?.gameName, gameSince: game?.gameSince, gamePlatform: game?.gamePlatform, gameIcon: game?.gameIcon,
      recentGame: game ? undefined : recent };
  }
  return out;
}

/** «25 min», «1 h 40 min»: how long a live session has been running. */
export function discordElapsed(since: number, now = Date.now()) {
  const minutes = Math.max(1, Math.floor((now - since) / 60000));
  const hours = Math.floor(minutes / 60);
  return hours ? { hours, minutes: minutes % 60 } : { hours: 0, minutes };
}
