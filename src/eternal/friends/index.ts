// Core 3.3.0: what runs from Core's start for Friends (called once from src/eternal/index.ts).
// - The tab: in Core's look Aster's Discord tab is Friends, with the two people for an icon; Aster mode puts both back.
// - "A friend starts a game", the one switch Aster has no notice for. Off at first. While it's on, and only while no game
//   runs, Core reads Aster's own list of Steam friends once a minute (the pace that list keeps on screen) and says who
//   started what since the last look.
import { isTauri } from "../../api";
import { BUILTIN_TABS } from "../../aster";
import { notify } from "../../notifications";
import { steamFriends } from "../../steamFriends";
import { libraryGame } from "../../steamFriendsModel";
import { gamesRunning, useStore } from "../../store";
import { eternalSettings } from "../settings";
import { coreMarksOn } from "../shell/marks";
import { gameStarts, type Playing } from "./friendsRules";
import { FRIENDS_ICON } from "./icon";
import { followDiscordOpenings } from "./open";
import { steamAccount } from "./steamEvents";
import { watchXboxMessages } from "./xboxMessages"; // Core 3.5.0 (tour 14)

function nameTab() {
  const tab = BUILTIN_TABS.find((entry) => entry.id === "discord");
  if (!tab) return;
  const core = coreMarksOn();
  tab.label = core ? "Friends" : "Discord";
  tab.icon = core ? FRIENDS_ICON : "discord";
}

const STARTS_PACE = 60_000;
let last: { account: string; friends: Playing[] } | null = null;
let reading = false;
async function lookForStarts() {
  if (reading) return;
  const account = steamAccount();
  // As Aster's own Steam notices: quiet while he plays, and the list is learnt again after.
  if (!account || !coreMarksOn() || !eternalSettings().steamFriendStarts || gamesRunning(useStore.getState()).length) { last = null; return; }
  reading = true;
  try {
    const friends: Playing[] | null = await steamFriends().catch(() => null);
    if (!friends || steamAccount() !== account || gamesRunning(useStore.getState()).length) { last = null; return; }
    const started = gameStarts(last?.account === account ? last.friends : null, friends);
    last = { account, friends };
    for (const friend of started) {
      const game = libraryGame(useStore.getState().games, friend.appid);
      const title = game?.name ?? friend.game ?? "";
      notify(title ? { key: "{name} started {game}", vars: { name: friend.name, game: title } } : { key: "{name} started a game", vars: { name: friend.name } },
        "info", "steamFriends", false, { icon: friend.avatar ?? null, detail: title || undefined, kind: "friend", gameId: game?.id });
    }
  } finally { reading = false; }
}

export function watchFriends() {
  nameTab();
  useStore.subscribe(nameTab);
  followDiscordOpenings();
  if (isTauri) window.setInterval(() => void lookForStarts(), STARTS_PACE);
  watchXboxMessages(); // asks nothing while "Xbox messages in Core" is off
}
