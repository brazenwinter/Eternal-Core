// Core 3.5.0 (tour note 14, board T34Xbox): Xbox messages on Friends, behind "Xbox messages in Core" (off at first). Core's
// half is src-tauri/src/eternal/xbox_messages.rs, learned from Scarlett (MIT, credited in docs/eternal/CREDITS.md).
// - Read only while the switch is on: the inbox once a minute while Core runs (for the one small notice over a game), and
//   while the page shows; a conversation while it's open, every 10 s.
// - Sent only on his press: one press, one message. Core then looks for it on Xbox and says Sent only once it's there.
// - What he has opened here is kept on this PC as the friend's opaque key and a time, never a name or a word.
// - The way in isn't official. When Xbox closes it the page says so calmly and the friends list keeps working.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { notify } from "../../notifications";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";
import { xboxNewMessages, xboxTextProblem, type XboxConversation, type XboxInbox, type XboxMessage, type XboxSent, type XboxThread } from "./friendsRules";
import { readXboxFriends, useXboxFeed } from "./xbox";

const SEEN = "core.friends.xboxSeen";
const INBOX_PACE = 60_000;
const THREAD_PACE = 10_000;

function readSeen(): Record<string, number> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(SEEN) ?? "{}");
    if (!kept || typeof kept !== "object") return {};
    return Object.fromEntries(Object.entries(kept as Record<string, unknown>)
      .filter((entry): entry is [string, number] => /^[0-9a-f]{18}$/.test(entry[0]) && typeof entry[1] === "number").slice(-200));
  } catch { return {}; }
}

type SendState = { key: string; text: string; state: "sending" | XboxSent["state"] };
type Store = {
  inbox: XboxInbox | null;
  threads: Record<string, XboxThread | undefined>;
  seen: Record<string, number>;
  /** The last send and how it went ("sending", "sent", "notArrived", …). */
  send: SendState | null;
};
export const useXboxMessages = create<Store>(() => ({ inbox: null, threads: {}, seen: readSeen(), send: null }));

export const xboxMessagesOn = () => isTauri && eternalSettings().xboxMessages === true && !!useStore.getState().accounts?.xboxGamertag;
const log = (line: string, level: "info" | "warn" = "info") => { try { void api.log(level, `[core:xbox] messages: ${line}`); } catch { /* outside the app */ } };

let inboxAt = 0;
let reading = false;
let learned: XboxConversation[] | null = null;
/** The inbox (the list and the notice). Every read compares with the last to find what's new. */
export async function readXboxInbox(force = false): Promise<void> {
  if (!xboxMessagesOn() || reading || (!force && Date.now() - inboxAt < INBOX_PACE - 2000)) return;
  reading = true;
  try {
    // Messages are matched to friends by the list Core read for this account: read it first when it isn't there.
    if (!useXboxFeed.getState().friends) await readXboxFriends();
    const inbox = await core<XboxInbox>("xbox_messages_inbox").catch((): XboxInbox => ({ state: "offline", conversations: [] }));
    inboxAt = Date.now();
    if (!xboxMessagesOn()) return;
    useXboxMessages.setState({ inbox });
    if (inbox.state !== "ok") return;
    const fresh = xboxNewMessages(learned, inbox.conversations);
    learned = inbox.conversations;
    for (const row of fresh) announce(row);
  } finally { reading = false; }
}

/** One small notice: "Jun: Still on for nine?", Home then A to answer. Not while that chat is open on screen. */
function announce(row: XboxConversation) {
  const friend = useXboxFeed.getState().friends?.find((entry) => entry.key === row.key);
  if (!friend || !row.last) return;
  if (openChat === row.key && document.visibilityState === "visible" && document.hasFocus()) return;
  notify(`${friend.name}: ${row.last}`, "info", "system", false, { // their words as they wrote them, not translated
    brand: "xbox", kind: "message", icon: friend.avatar ?? null, detail: "Home, then A to answer", overGame: true, eventId: `xbox-message:${row.key}:${row.at ?? 0}`,
  });
  log("a new message from a friend, shown as a notice");
}

/** The chat on screen now (the notice stays quiet for it). */
let openChat = "";
export function setOpenXboxChat(key: string) { openChat = key; }

export async function readXboxThread(key: string): Promise<void> {
  if (!xboxMessagesOn() || !key) return;
  const thread = await core<XboxThread>("xbox_messages_thread", { key }).catch((): XboxThread => ({ state: "offline", messages: [] }));
  useXboxMessages.setState((now) => ({ threads: { ...now.threads, [key]: thread.state === "ok" || !now.threads[key] ? thread : { ...now.threads[key]!, state: thread.state } } }));
  if (thread.state === "ok") markSeen(key, thread.messages);
}

function markSeen(key: string, messages: readonly XboxMessage[]) {
  const newest = messages.reduce((most, message) => Math.max(most, message.at), 0);
  if (!newest) return;
  useXboxMessages.setState((now) => {
    if ((now.seen[key] ?? 0) >= newest) return now;
    const seen = { ...now.seen, [key]: newest };
    try { localStorage.setItem(SEEN, JSON.stringify(seen)); } catch { /* for this run only */ }
    return { seen };
  });
}

/** One message, from his press only. Never sent again by itself: "It didn't arrive" waits for his next press. */
export async function sendXboxMessage(key: string, text: string): Promise<XboxSent["state"] | "problem"> {
  const clean = text.trim();
  if (xboxTextProblem(clean) || !xboxMessagesOn()) return "problem";
  if (useXboxMessages.getState().send?.state === "sending") return "problem";
  useXboxMessages.setState({ send: { key, text: clean, state: "sending" } });
  const sent = await core<XboxSent>("xbox_messages_send", { key, text: clean }).catch((): XboxSent => ({ state: "offline", messages: [] }));
  useXboxMessages.setState((now) => ({
    send: { key, text: clean, state: sent.state },
    threads: sent.messages.length ? { ...now.threads, [key]: { state: "ok", messages: sent.messages } } : now.threads,
  }));
  if (sent.messages.length) markSeen(key, sent.messages);
  log(sent.state === "sent" ? "sent, and it shows on Xbox" : `not confirmed (${sent.state})`, sent.state === "sent" ? "info" : "warn");
  return sent.state;
}

/** The chat open on screen is read every 10 s; the inbox with it. */
export function followXboxThread(key: string): () => void {
  setOpenXboxChat(key);
  void readXboxThread(key);
  const timer = window.setInterval(() => { if (document.visibilityState === "visible") { void readXboxThread(key); void readXboxInbox(); } }, THREAD_PACE);
  return () => { window.clearInterval(timer); setOpenXboxChat(""); };
}

/** From Core's start (friends/index.ts): the inbox once a minute while the switch is on, so a message over a game gets its
 *  one small notice. Off: nothing is asked, and what was read goes. */
export function watchXboxMessages() {
  if (!isTauri) return;
  const look = () => {
    if (!xboxMessagesOn()) {
      if (useXboxMessages.getState().inbox) { useXboxMessages.setState({ inbox: null, threads: {}, send: null }); learned = null; }
      return;
    }
    void readXboxInbox();
  };
  window.setTimeout(look, 15_000);
  window.setInterval(look, INBOX_PACE);
}
