// Core 3.3.0: one reader of what Steam's friends list holds that is new (unread chats, invites, calls), shared by Aster's
// notices (src/steamFriendNotices.ts) and the Friends page and card. Steam takes one such question at a time and refuses a
// second, so whoever asks while one is on its way gets the same answer. It goes through the running Steam app and opens
// nothing there: a chat read in Core stays unread in Steam's own app, which is why Core keeps what he has seen here (the
// friend's opaque key, a time and a count; never a name or a word).
import { useEffect, useMemo, type RefObject } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import type { SteamFriendEvents } from "../../steamFriendNoticeModel";
import { useStore } from "../../store";
import { keepListed, readSeen, seeChat, unreadChats, type SeenChats, type UnreadChat } from "./friendsRules";

const SEEN = "core.friends.steamSeen";
/** Aster's own pace for the notices, used by the page too. */
const PACE = 10_000;

/** The account a read belongs to: Aster's local revision, never a Steam id. */
export const steamAccount = () => {
  const steam = useStore.getState().accounts?.steam;
  return steam?.connected ? "steam:" + (steam.revision ?? 0) : undefined;
};

type EventState = { account?: string; events: SteamFriendEvents | null; at: number; seen: SeenChats };
export const useSteamEventState = create<EventState>(() => ({
  events: null, at: 0, seen: (() => { try { return readSeen(localStorage.getItem(SEEN)); } catch { return {}; } })(),
}));

let flight: Promise<SteamFriendEvents | null> | null = null;
export function readSteamEvents(account: string): Promise<SteamFriendEvents | null> {
  if (!isTauri) return Promise.resolve(null);
  flight ??= import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke<SteamFriendEvents>("steam_friend_events"))
    .catch(() => null)
    .then((events) => {
      flight = null;
      const state = useSteamEventState.getState();
      const seen = events ? keepListed(state.seen, events) : state.seen;
      useSteamEventState.setState({ account, events, at: Date.now(), seen });
      if (seen !== state.seen) saveSeen(seen);
      return events;
    });
  return flight;
}

function saveSeen(seen: SeenChats) {
  try { localStorage.setItem(SEEN, JSON.stringify(seen)); } catch { /* for this run only */ }
}

/** He has the chat open in Core: it no longer counts as unread here. */
export function sawSteamChat(key: string) {
  const { events, seen } = useSteamEventState.getState();
  const next = seeChat(seen, events, key);
  if (next === seen) return;
  useSteamEventState.setState({ seen: next });
  saveSeen(next);
}

/** Unread Steam chats, newest first. With `active`, Steam is asked every 10 s while `host` is on screen. */
export function useSteamUnread(active: boolean, host?: RefObject<HTMLElement | null>): UnreadChat[] {
  const account = useStore((state) => state.accounts?.steam?.connected ? "steam:" + (state.accounts.steam.revision ?? 0) : undefined);
  const { account: owner, events, seen } = useSteamEventState();
  useEffect(() => {
    if (!active || !account) return;
    // The Control Center can have a document of its own.
    const view = host?.current?.ownerDocument ?? document;
    const read = () => {
      if (view.hidden || Date.now() - useSteamEventState.getState().at < PACE * .8) return; // the notices read just now
      void readSteamEvents(account);
    };
    read();
    const timer = window.setInterval(read, PACE);
    view.addEventListener("visibilitychange", read);
    return () => { window.clearInterval(timer); view.removeEventListener("visibilitychange", read); };
  }, [active, account, host]);
  return useMemo(() => account && owner === account ? unreadChats(events, seen) : [], [account, owner, events, seen]);
}
/** The same outside React, from the last read: which service the page opens on. */
export function steamUnreadNow(): number {
  const { account, events, seen } = useSteamEventState.getState();
  return account && account === steamAccount() ? unreadChats(events, seen).length : 0;
}
