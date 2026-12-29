// Core 3.2.0 (board M32Reply, signed off 24 Dec): a Discord message arrives mid-game and he answers out loud. Holding Select
// (Y in Core), "Tell Rhea on my way, give me ten minutes" or "Reply on my way" makes a draft; he reads it; nothing is sent until
// he presses: over a game Home, then A (Home opens the Control Center on the reply with Send in focus, so the game never gets the
// press); in Core A alone. B, silence or a minute untouched never send.
// - The draft goes to one conversation only, chosen when it's made: the friend he named (his direct messages, by the name Discord
//   shows), or the conversation of the message that just came in. Two friends with that name: he picks one first.
// - "Say it again" listens once more through the voice slice's listenOnce (voice/listen.ts, source "reply"); "Change it" opens
//   Core's keyboard over the words in Core.
// - Discord only for now: Steam and Xbox replies wait for Aster's code.
// Never logged: the words, the message, who it's for. `[core:party]` lines say only what happened.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { discordSnapshot } from "../../discord";
import { discordApi, discordErrorCode } from "../../discordData";
import { gamesRunning, useStore } from "../../store";
import { DRAFT_MS, wholeText, parseReplyWords, pressSends, splitNameAndText, type Contact, type ReplyPress } from "./partyRules";

export type ReplyState =
  | { step: "idle" }
  | { step: "draft"; to: Contact; text: string; overGame: boolean; at: number; sending: boolean; note: string | null; listening: boolean; editing: boolean }
  | { step: "which"; options: Contact[]; text: string; overGame: boolean; at: number }
  | { step: "nobody"; line: string; overGame: boolean; at: number }
  | { step: "sent"; to: Contact; overGame: boolean; at: number };

export const useReply = create<ReplyState>(() => ({ step: "idle" }));

const log = (line: string, level: "info" | "warn" = "info") => { try { api.log(level, `[core:party] ${line}`); } catch { /* outside the app */ } };

/** The message that just came in: its conversation and who wrote it (never its words). Kept 15 minutes. */
let lastMessage: { contact: Contact; at: number } | null = null;
const LAST_MS = 15 * 60_000;
let expiry = 0;
let shownTimer = 0;

function linked(): boolean {
  return isTauri && useStore.getState().accounts?.discordLinked === true;
}

/** A game is in front of Core: A would reach it, so sending takes Home first. */
function gameInFront(): boolean {
  return gamesRunning(useStore.getState()).length > 0 && !document.hasFocus();
}

/** Everyone a reply can go to: his direct messages and group chats, the friends with a known conversation, and the conversation
 *  that just wrote to him. Each is one conversation id. */
export function replyContacts(): Contact[] {
  const snapshot = discordSnapshot();
  const list: Contact[] = [];
  const seen = new Set<string>();
  const add = (contact: Contact) => { if (/^\d{16,20}$/.test(contact.channel) && contact.name && !seen.has(contact.channel)) { seen.add(contact.channel); list.push(contact); } };
  for (const friend of snapshot?.friends ?? []) if (!friend.bot) add({ channel: friend.id, name: friend.name, avatar: friend.avatar, dm: true });
  for (const person of snapshot?.people ?? []) if (person.dm && !person.bot) add({ channel: person.dm, name: person.name, avatar: person.avatar, detail: person.detail, dm: true });
  if (lastMessage && Date.now() - lastMessage.at < LAST_MS) add(lastMessage.contact);
  return list;
}

function armExpiry() {
  window.clearTimeout(expiry);
  expiry = window.setTimeout(() => {
    const state = useReply.getState();
    if (state.step === "draft" && (state.sending || state.listening || state.editing)) { armExpiry(); return; }
    if (state.step !== "idle") leaveReply("timeout");
  }, DRAFT_MS);
}

function show(state: ReplyState) {
  window.clearTimeout(shownTimer);
  useReply.setState(state, true);
  if (state.step === "nobody" || state.step === "sent") {
    window.clearTimeout(expiry);
    shownTimer = window.setTimeout(() => { if (useReply.getState() === state) useReply.setState({ step: "idle" }, true); }, state.step === "sent" ? 2600 : 5000);
  } else if (state.step !== "idle") armExpiry();
}

function draft(to: Contact, text: string, overGame: boolean) {
  show({ step: "draft", to, text, overGame, at: Date.now(), sending: false, note: text ? null : "What should I say?", listening: false, editing: false });
  log(`reply drafted (${to.dm ? "a direct message" : "a channel"}, ${overGame ? "over a game: Home then A sends" : "in Core: A sends"})`);
}

/**
 * The words he said to Jarvis: a reply ("Tell Rhea …", "Reply …") becomes a draft and this returns true, so the panel says nothing
 * more; anything else returns false and Jarvis answers as usual. Called by the voice panel (controls/VoicePanel.tsx answer()).
 */
export function takeSpokenReply(words: string): boolean {
  const asked = parseReplyWords(words);
  if (!asked) return false;
  const overGame = gameInFront();
  if (!linked()) {
    show({ step: "nobody", line: "Discord isn’t connected, sir. Replies go through Discord for now.", overGame, at: Date.now() });
    log("reply asked, Discord not connected: nothing drafted");
    return true;
  }
  const contacts = replyContacts();
  if (asked.to === "last") {
    const last = lastMessage && Date.now() - lastMessage.at < LAST_MS ? lastMessage.contact : null;
    if (!last) { show({ step: "nobody", line: "No message to answer yet, sir.", overGame, at: Date.now() }); log("reply asked with no message to answer"); return true; }
    draft(last, asked.text, overGame);
    return true;
  }
  const found = splitNameAndText(asked.tail, contacts);
  // Core 3.4.0 (code check 56): "tell"/"ask" with nobody of that name is for Jarvis, not a Discord reply.
  if (!found.matches.length && asked.loose) { log("tell/ask with no matching contact: left to Jarvis"); return false; }
  if (!found.matches.length) {
    show({ step: "nobody", line: `Nobody called ${found.name} in your Discord messages.`, overGame, at: Date.now() });
    log("reply asked for someone not in his Discord messages");
    return true;
  }
  if (found.matches.length > 1) {
    show({ step: "which", options: found.matches, text: found.text, overGame, at: Date.now() });
    log(`reply asked, ${found.matches.length} friends share that name: asked which`);
    return true;
  }
  draft(found.matches[0], found.text, overGame);
  return true;
}

/** Two friends with that name: the one he picked. Picking never sends. */
export function pickRecipient(index: number) {
  const state = useReply.getState();
  if (state.step !== "which" || !state.options[index]) return;
  draft(state.options[index], state.text, state.overGame);
}

/** B, or the draft left a minute: gone, and nothing was sent. */
export function leaveReply(reason: "b" | "timeout" | "closed") {
  const state = useReply.getState();
  if (state.step === "idle") return;
  window.clearTimeout(expiry);
  window.clearTimeout(shownTimer);
  if (state.step === "draft" || state.step === "which") log(`reply left, nothing sent (${reason === "b" ? "B" : reason === "timeout" ? "a minute untouched" : "closed"})`);
  useReply.setState({ step: "idle" }, true);
}

/** A press on Send. Over a game it only counts from the Control Center (`inCenter`), never from a press the game also got. */
export async function sendReply(press: ReplyPress, inCenter: boolean): Promise<boolean> {
  const state = useReply.getState();
  if (state.step !== "draft" || !pressSends(press, state, inCenter)) return false;
  const { to, text } = state;
  useReply.setState({ ...state, sending: true, note: null }, true);
  try {
    await discordApi("send", { channel: to.channel, text });
  } catch (error) {
    const code = discordErrorCode(error);
    log(`reply not sent: ${code}`, "warn");
    const now = useReply.getState();
    if (now.step === "draft" && now.to.channel === to.channel) {
      useReply.setState({ ...now, sending: false,
        note: code === "timeout" ? "Discord didn’t answer. Look at the chat before you send it again." : "Discord didn’t take it. Nothing was sent." }, true);
      armExpiry();
    }
    return false;
  }
  log(`reply sent (${to.dm ? "a direct message" : "a channel"}${state.overGame ? ", Home then A" : ""})`);
  show({ step: "sent", to, overGame: state.overGame, at: Date.now() });
  return true;
}

/** "Say it again": listens once more (the voice slice's listenOnce, source "reply", dictation that ends by itself once he stops
 *  talking), while A stays down or, after a tap, for six seconds at most. The new words replace the old ones; nothing is sent. */
export async function sayItAgain(held: () => boolean) {
  const state = useReply.getState();
  if (state.step !== "draft" || state.sending || state.listening) return;
  const { listenOnce, isListening, stopNow } = await import("../voice/listen");
  if (isListening()) return;
  useReply.setState({ ...state, listening: true, note: null }, true);
  const since = performance.now();
  let mode: "deciding" | "hold" | "window" = "deciding";
  const watch = window.setInterval(() => {
    const elapsed = performance.now() - since;
    if (mode === "deciding" && elapsed >= 400) mode = held() ? "hold" : "window";
    const keep = mode === "deciding" || (mode === "hold" ? held() : elapsed < 6000);
    if (!keep) { window.clearInterval(watch); stopNow(); }
  }, 40);
  const heard = await listenOnce({ source: "reply", auto: "dictate" });
  window.clearInterval(watch);
  const now = useReply.getState();
  if (now.step !== "draft") return;
  const text = wholeText(heard.text);
  useReply.setState({ ...now, text: text || now.text, listening: false, note: text ? null : "I didn’t catch that." }, true);
  if (text) { armExpiry(); log("reply said again"); }
}

/** "Change it": Core's keyboard over the words, in Core (from the Control Center Core comes to the front first). */
export function editReply(on: boolean, text?: string) {
  const state = useReply.getState();
  if (state.step !== "draft") return;
  const next = text === undefined ? state.text : wholeText(text) || state.text;
  // Once he's typing in Core, a game is no longer in front: A sends as it does anywhere in Core.
  useReply.setState({ ...state, editing: on, text: next, overGame: on ? false : state.overGame, note: next ? null : state.note }, true);
  armExpiry();
}

// ——— The message that just came in ———

type MessageEvent = { id?: unknown; channel?: unknown; dm?: unknown; title?: unknown; avatar?: unknown };
let watching = false;

/** Main window only, once (index.ts): remembers which conversation last wrote to him (its id and the name shown, never the words). */
export function watchReplies() {
  if (watching || !isTauri) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<MessageEvent>("aster-discord-message", ({ payload }) => {
    if (typeof payload?.channel !== "string" || !/^\d{16,20}$/.test(payload.channel) || typeof payload.title !== "string" || !payload.title.trim()) return;
    const name = payload.title.split(" · #")[0].trim().slice(0, 100);
    const avatar = typeof payload.avatar === "string" && /^https:\/\/(?:cdn\.discordapp\.com|media\.discordapp\.net)\//.test(payload.avatar) ? payload.avatar : undefined;
    lastMessage = { contact: { channel: payload.channel, name, avatar, dm: payload.dm === true }, at: Date.now() };
  })).catch(() => undefined);
}
