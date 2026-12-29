// ---- Aster's own notifications for Steam friends ----
// Every few seconds Aster looks at the friends list of the running Steam client (the same one Steam's
// own friends window shows) and tells the player what is new: a friend coming online, a message, an
// invite to a game, to a group chat or a call. Nothing is opened or marked as read in Steam.
import { api, isTauri } from "./api";
import { patchAster } from "./aster";
import { t } from "./i18n";
import { notify } from "./notifications";
import { gamesRunning, toast, useStore } from "./store";
import { steamFriends } from "./steamFriends";
import { libraryGame } from "./steamFriendsModel";
import { coreSteamNotify } from "./eternal/friends/friendsRules"; // Core 3.3.0
import { readSteamEvents } from "./eternal/friends/steamEvents"; // Core 3.3.0
import { coreMarksOn } from "./eternal/shell/marks"; // Core 3.3.0
import {
  followSteamFriends, steamFriendNotifySettings as readSettings, steamListStarts,
  type SteamFriendNotice, type SteamFriendNotifySettings, type SteamFriendWatch,
} from "./steamFriendNoticeModel";

declare module "./types" {
  interface AsterSettings { steamFriendNotify?: Partial<SteamFriendNotifySettings> }
}

export function steamFriendNotifySettings(): SteamFriendNotifySettings {
  return readSettings(coreSteamNotify(useStore.getState().settings?.aster?.steamFriendNotify, coreMarksOn())); // Core 3.3.0: "comes online" starts off
}

export async function setSteamFriendNotify(patch: Partial<SteamFriendNotifySettings>) {
  await patchAster({ steamFriendNotify: { ...steamFriendNotifySettings(), ...patch } })
    .catch(() => toast(t("Could not save changes"), "warn"));
}

export function showSteamFriendNotice(notice: SteamFriendNotice) {
  const { name, avatar: icon } = notice;
  switch (notice.kind) {
    case "online":
      return notify({ key: "{name} is online", vars: { name } }, "good", "steamFriends", false, { icon, detail: name, kind: "friend" });
    case "message":
      // A name is never translated: as plain text a name like «Online» would be rewritten.
      return notice.text
        ? notify({ key: "{name}", vars: { name } }, "info", "steamFriends", false, { icon, detail: notice.text, kind: "message" })
        : notify({ key: "New message from {name}", vars: { name } }, "info", "steamFriends", false, { icon, detail: name, kind: "message" });
    case "game": {
      const game = libraryGame(useStore.getState().games, notice.appid);
      return game
        ? notify({ key: "{name} invited you to play {game}", vars: { name, game: game.name } }, "info", "steamFriends", false,
          { icon, detail: game.name, kind: "invite", gameId: game.id })
        : notify({ key: "{name} invited you to play", vars: { name } }, "info", "steamFriends", false, { icon, kind: "invite" });
    }
    case "room":
      return notice.group
        ? notify({ key: "{name} invited you to {group}", vars: { name, group: notice.group } }, "info", "steamFriends", false,
          { icon, detail: notice.group, kind: "invite" })
        : notify({ key: "{name} invited you to a group chat", vars: { name } }, "info", "steamFriends", false, { icon, kind: "invite" });
    case "call":
      return notify({ key: "{name} is calling you", vars: { name } }, "info", "steamFriends", false, { icon, kind: "invite" });
  }
}

const POLL = 10_000;
let last: { account: string; watch: SteamFriendWatch } | null = null;
/** Whose list was complete when a game started: Steam kept running, so nothing has to settle again after it. */
let steadyFor: string | undefined;
let reading = false;

function account() {
  const steam = useStore.getState().accounts?.steam;
  return steam?.connected ? "steam:" + (steam.revision ?? 0) : undefined;
}

// One line when the watch changes state, and one for every notice shown: its kind, never who or what.
let said = "";
function say(line: string) {
  if (line === said) return;
  said = line;
  api.log("info", "Steam friend notices: " + line);
}

/** Who Steam's servers say is online now: the client can take over a minute to know it after it starts. */
async function onlineNow() {
  const friends = await steamFriends().catch(() => []);
  return friends.length ? friends.filter(friend => friend.status !== "offline").map(friend => friend.key) : undefined;
}

async function poll() {
  if (reading) return;
  const owner = account();
  const settings = steamFriendNotifySettings();
  const wanted = settings.online || settings.messages || settings.games || settings.chats;
  // While a game is played Aster stays quiet, like its Discord notifications: what arrives then
  // stays in Steam, and the list is learnt again once the game is over.
  if (!owner || !wanted || gamesRunning(useStore.getState()).length) {
    say(!owner ? "paused, Aster is not signed in to Steam" : !wanted ? "paused, every kind is turned off in Settings"
      : "paused while a game runs");
    if (last && owner && wanted) steadyFor = Date.now() >= last.watch.quiet ? last.account : undefined;
    else if (!owner || !wanted) steadyFor = undefined;
    last = null;
    return;
  }
  reading = true;
  try {
    const read = await readSteamEvents(owner); // Core 3.3.0: one reader, shared with the Friends page (Steam takes one question at a time)
    // Steam closed or restarting, or another account: start again from what is there next time.
    if (!read || account() !== owner || gamesRunning(useStore.getState()).length) {
      say(!read ? "nothing read from Steam (the reason is in the line «Steam friend events»)" : "read dropped, the account or a game changed meanwhile");
      last = null;
      if (!read) steadyFor = undefined;
      return;
    }
    const before = last?.account === owner ? last.watch : null;
    const steady = steadyFor === owner;
    steadyFor = undefined;
    const now = Date.now();
    const known = settings.online && steamListStarts(before, read) ? await onlineNow() : undefined;
    if (account() !== owner) { last = null; return; }
    const { watch, notices } = followSteamFriends(before, read, steamFriendNotifySettings(), now, { steady, known });
    last = { account: owner, watch };
    for (const notice of notices) showSteamFriendNotice(notice);
    const kinds = settings.online + "/" + settings.messages + "/" + settings.games + "/" + settings.chats;
    if (notices.length) {
      api.log("info", "Steam friend notices: shown " + notices.map(notice => notice.kind + (notice.kind === "message" && notice.text ? "+preview" : "")).join(", "));
    } else say((before ? "watching" : "first read, nothing is announced yet") + ", online/messages/games/chats=" + kinds);
  } finally {
    reading = false;
  }
}

if (typeof window !== "undefined" && isTauri) window.setInterval(() => void poll(), POLL);
