// Core 3.3.0: the Xbox friends the page and the card show (src-tauri/src/eternal/xbox_friends.rs). Asked only while one of
// them is on screen, once a minute at most; Core's own half keeps an answer 45 s and rests when Xbox Live says so.
// Read only: there is no way to write to anyone here, and no Messages tab until one is found that Microsoft documents.
import { useEffect, type RefObject } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { toast, useStore } from "../../store";
import { core } from "../coreApi";
import { xboxNext, type XboxAnswer, type XboxFeed } from "./friendsRules";

const PACE = 60_000;
export const useXboxFeed = create<XboxFeed & { account?: string; at: number }>(() => ({ state: "loading", good: 0, at: 0 }));

/** The signed-in account, by its gamertag (only compared, never kept or logged). */
const account = () => useStore.getState().accounts?.xboxGamertag?.trim() || undefined;

let reading = false;
export async function readXboxFriends(force = false) {
  const owner = account();
  const now = useXboxFeed.getState();
  if (now.account !== owner) useXboxFeed.setState({ account: owner, state: "loading", friends: undefined, good: 0, at: 0 }); // another account: nothing of the last one stays
  else if (!force && Date.now() - now.at < PACE - 2000) return;
  if (reading || !owner || !isTauri) return;
  reading = true;
  try {
    const answer = await core<XboxAnswer>("xbox_friends_read").catch((): XboxAnswer => ({ state: "offline", friends: [] }));
    if (account() !== owner) return;
    useXboxFeed.setState((before) => ({ ...xboxNext(before, answer, Date.now()), at: Date.now() }));
  } finally { reading = false; }
}

/** The list, read while `active` and `host` is on screen. */
export function useXboxFriends(active: boolean, host: RefObject<HTMLElement | null>): XboxFeed {
  const owner = useStore((state) => state.accounts?.xboxGamertag);
  const feed = useXboxFeed();
  useEffect(() => {
    if (!active) return;
    const view = host.current?.ownerDocument ?? document;
    const read = () => { if (!view.hidden) void readXboxFriends(); };
    read();
    const timer = window.setInterval(read, PACE);
    view.addEventListener("visibilitychange", read);
    return () => { window.clearInterval(timer); view.removeEventListener("visibilitychange", read); };
  }, [active, owner, host]);
  return feed.account === (owner?.trim() || undefined) ? feed : { state: "loading", good: 0 };
}

/** Game Bar over what's in front, the way Win + G does. Only ever from his press. */
export async function openGameBar() {
  try { await core("xbox_game_bar_open"); }
  catch (error) { toast(isTauri ? errorText(error) : t("Game Bar needs the app"), "warn"); }
}
