// Core 2.2.0, Jarvis at home (owner's call 21 Dec: "Yes, one brain at home"). Core has no model of its own: holding Y
// sends the words to Jarvis on Home Assistant (Latveria) through the 1.4.0 bridge's address and token, naming the Jarvis
// agent, with one short line about what's on screen (the page, the game playing or suspended, what the Player plays).
// When home isn't set up, can't be reached or is slow, the TV's own reply (search/jarvis.ts) stands in; since 2.3.0 the
// panel says so plainly (homeRules.ts `fallbackLine`), home gets 30 s instead of 8, and every step is logged
// ([core:jarvis], never the words, the answer or the token). Home's answers are spoken in home's voice (voice.ts).
// Words about locks, doors, the garage or the alarm are never sent: those are confirmed on the phone, never by voice.
// The rules are in homeRules.ts (tested); Rust (home_assistant.rs) refuses the same words and logs neither the words
// nor the answers.
import { isAdult } from "../adult/adult"; // Core 3.5.0
import { noteJarvisAsk } from "../datedLog/watch"; // 3.4.0
import { api, isTauri } from "../../api";
import { create } from "zustand";
import { useMusic } from "../../music";
import { gameById, gamesRunning, useStore } from "../../store";
import { core } from "../coreApi";
import { PIP_STATE_EVENT, sendPipCommand, type PipState } from "../media/pip";
import { suspendedGames } from "../resume/api";
import { eternalSettings, setEternal, type EternalSettings } from "../settings";
import { haConfigured } from "../system/homeAssistant";
import { forgetTalk, keepTalk } from "./talk";
import { askWithFallback, assistantChoices, contextLine, HOME_WAIT_MS, isBuiltInAgent, pickJarvis, securityAsk, securityLine, type Answer, type HaAssistants, type HomeReply } from "./homeRules";

const log = (message: string, level: "info" | "warn" = "info") => { try { api.log(level, `[core:jarvis] ${message}`); } catch { /* no log outside the app */ } };

/** Jarvis's last exchange, for the Jarvis widget and tab (Core 2.3.0): what was asked, what he said, and from where. */
export type JarvisExchange = { asked: string; answer: string; from: Answer["from"]; why?: Answer["why"]; at: number };
export const useJarvisLast = create<{ last: JarvisExchange | null }>(() => ({ last: null }));
/** A follow-up within this time continues the same conversation at home. */
const FOLLOW_UP_MS = 5 * 60_000;

type Reply = { speech: string; conversationId: string | null; failed: boolean; ms: number; asksBack?: boolean };
type Saved = NonNullable<EternalSettings["haJarvis"]>;

let conversation: { id: string; at: number } | null = null;
/** 3.2.0: home's last answer asked something back (Home Assistant's continue_conversation). */
let askedBack = false;
let lastGuard: string | null = null;
let discovering: Promise<Saved | null> | null = null;
let discoveredAt = 0;

// What picture in picture is showing (pip.ts sends its state to the window as an event).
let pip: PipState = { active: false };
if (typeof window !== "undefined") {
  window.addEventListener(PIP_STATE_EVENT, (event) => {
    const detail = (event as CustomEvent<PipState>).detail;
    if (detail && typeof detail.active === "boolean") pip = detail;
  });
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Asks Home Assistant which assistants it has and keeps the one that answers (Settings › Home Assistant shows it).
 * A choice made in Settings stays while that assistant exists. `again`: look even if Core looked a minute ago.
 */
export function discoverJarvis(again = false): Promise<Saved | null> {
  if (!isTauri || !haConfigured()) return Promise.resolve(null);
  if (discovering) return discovering;
  if (!again && Date.now() - discoveredAt < 60_000) return Promise.resolve(eternalSettings().haJarvis);
  discovering = (async () => {
    try {
      const list = await core<HaAssistants>("ha_assistants", { address: eternalSettings().haUrl });
      discoveredAt = Date.now();
      const choices = assistantChoices(list);
      const current = eternalSettings().haJarvis;
      let next: Saved;
      const chosen = current?.how === "chosen" ? choices.find((entry) => entry.id === current.id) : undefined;
      if (chosen) next = { id: chosen.id, name: chosen.name, how: "chosen", choices };
      else {
        const pick = pickJarvis(list);
        next = pick ? { ...pick, choices } : { id: "", name: "", how: "default", choices };
      }
      if (!same(next, current)) await setEternal({ haJarvis: next });
      return next;
    } catch {
      return eternalSettings().haJarvis;
    } finally {
      discovering = null;
    }
  })();
  return discovering;
}

/** Settings › Home Assistant: "auto" looks for Jarvis again; anything else is the assistant the player picked. */
export function chooseJarvis(id: string) {
  const choices = eternalSettings().haJarvis?.choices ?? [];
  if (id === "auto") {
    void setEternal({ haJarvis: { id: "", name: "", how: "default", choices } }).then(() => discoverJarvis(true));
    return;
  }
  const entry = choices.find((choice) => choice.id === id);
  if (entry) void setEternal({ haJarvis: { id: entry.id, name: entry.name, how: "chosen", choices } });
}

/** The assistant to name: the saved one, or (never looked yet) a quick look first. */
async function agent(): Promise<string> {
  const saved = eternalSettings().haJarvis;
  if (saved?.id) return saved.id;
  const found = await Promise.race([discoverJarvis(), new Promise<null>((done) => window.setTimeout(() => done(null), 3000))]);
  return found?.id ?? "";
}

const PAGES: Record<string, string> = { home: "Home", tonight: "Tonight", apps: "Apps", library: "Library", emulation: "Emulation",
  steam: "Steam store", gamepass: "Game Pass", xboxstore: "Xbox store", music: "Music", spotify: "Spotify", youtubeMusic: "YouTube Music",
  streaming: "Streaming", news: "News", discord: "Discord", settings: "Settings", club: "Club" };

/** What's on screen, briefly: the page, the game playing and the suspended ones, what the Player plays. */
function screen() {
  const state = useStore.getState();
  const running = gamesRunning(state);
  // Core 3.5.0 (drawing 61): home's assistant never hears an adult game's name ("a game"), playing, open or suspended.
  const front = running.length ? gameById(running[running.length - 1].id) : undefined;
  const playing = front ? isAdult(front) ? "a game" : front.name : null;
  const details = state.detailsId ? isAdult(state.detailsId) ? "a game" : gameById(state.detailsId)?.name : null;
  const page = state.overlay === "search" ? "Search" : details ? `${details} (game page)` : PAGES[state.view] ?? (String(state.view).startsWith("custom:") ? "a tab of their own" : String(state.view));
  let player: string | null = null;
  if (pip.active && pip.title) player = [pip.title, pip.detail ?? pip.source].filter(Boolean).join(" · ");
  else {
    const music = useMusic.getState();
    const track = music.queue[music.index];
    if (track && music.playing) player = [track.title, track.artist].filter(Boolean).join(" · ");
  }
  return contextLine({ page, playing, suspended: suspendedGames().filter((game) => !isAdult(game.id)).map((game) => game.title), player });
}

/**
 * Jarvis's answer to what was said while Y was held. `local` is the TV's own reply, used when home doesn't answer.
 * `from`: home (Jarvis at home answered), tv (the TV's own reply), guard (a security request, not sent).
 */
export async function askJarvis(words: string, local: () => string): Promise<Answer> {
  noteJarvisAsk(); // 3.4.0 (the dated log): a count for today, never the words
  if (securityAsk(words)) {
    lastGuard = securityLine(lastGuard);
    return { text: lastGuard, from: "guard" };
  }
  askedBack = false;
  if (!isTauri || !haConfigured()) return askWithFallback(null, local, 0);
  sendPipCommand("report"); // picture in picture says what it shows, for the screen line
  const started = Date.now();
  const ask = async (): Promise<HomeReply> => {
    const id = await agent();
    const recent = conversation && Date.now() - conversation.at < FOLLOW_UP_MS ? conversation.id : null;
    const context = isBuiltInAgent(id) ? null : screen() || null;
    log(`asking home (assistant ${id || "Home Assistant's own"}${recent ? ", same conversation" : ""}${context ? ", with the screen line" : ""})`);
    let reply: Reply;
    try {
      reply = await core<Reply>("ha_ask", {
        address: eternalSettings().haUrl, words, agent: id || null, conversation: recent,
        // Home Assistant's own assistant matches sentences, so it gets the words alone.
        context,
      });
    } catch (error) {
      log(`home couldn't be asked: ${String(error).slice(0, 120)}`, "warn");
      return { fail: "down" };
    }
    if (reply.conversationId) conversation = { id: reply.conversationId, at: Date.now() };
    askedBack = !reply.failed && reply.asksBack === true;
    if (reply.failed) {
      log(`home's assistant answered with an error after ${reply.ms} ms`, "warn");
      // The assistant may have gone (renamed, removed): look again for next time.
      void discoverJarvis(true);
      return { fail: "error" };
    }
    return reply.speech;
  };
  const answer = await askWithFallback(ask, local, HOME_WAIT_MS);
  const ms = Date.now() - started;
  if (answer.from === "home") log(`home answered (${ms} ms in all)`);
  else log(`Core answered on its own: ${answer.why === "slow" ? `no answer from home in ${HOME_WAIT_MS / 1000} s` : answer.why} (${ms} ms)`, "warn");
  return answer;
}

/** Keeps the last exchange for the Jarvis widget (called by the hold-Y panel once the answer shows). */
export function rememberExchange(asked: string, answer: Answer) {
  const at = Date.now();
  useJarvisLast.setState({ last: { asked, answer: answer.text, from: answer.from, why: answer.why, at } });
  // Core 2.5.0: the hub's Talk keeps it too, in memory for this run only and never logged (talk.ts).
  keepTalk({ asked, answer: answer.text, from: answer.from, at });
}

/** Core 3.2.0 (M32Natural): whether home's last answer waits for his answer (the panel keeps the mic open for four seconds). */
export function homeAsksBack(): boolean { return askedBack; }

/** Forget conversations: the Talk list, the widget's last exchange and the conversation home would carry on. */
export function forgetJarvis() {
  forgetTalk();
  useJarvisLast.setState({ last: null });
  conversation = null;
  askedBack = false;
}

/** Whether a hold of Y goes to Jarvis at home (to show "One moment" while he thinks). */
export function homeAnswers(): boolean { return isTauri && haConfigured(); }
