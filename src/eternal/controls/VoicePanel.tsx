// Hold Y to talk to Jarvis, from any screen outside a game (Core 2.0.0, T15Controls): a small panel drops under the top
// bar while Windows' speech recognition listens (the 1.4.0 voice code in ../search/voice.ts), letting go asks him, and
// his answer stays a few seconds. A opens what he points at (a game, or Search with the words), B closes.
// Core 2.2.0: the words go to Jarvis at home (Home Assistant, ../jarvis/home.ts) with a short line about the screen;
// while he thinks the panel says so, and when home can't answer in time the TV's own reply stands in. Locks, doors, the
// garage and the alarm are never sent: Jarvis says those go through the phone.
// Core 2.3.0 (T22Jarvis, signed off 22 Dec): home gets 30 s and the thinking line changes at 8 s; the panel sits under the
// bar at the left, Jarvis's own mark speaking and the bubble coming out of it (never the Core logo); a pill says whether
// home answered ("Home is answering") or Core did ("Answering here", with the plain reason under the answer); home's
// answers are spoken in home's own voice (../jarvis/voice.ts) and the panel stays while he speaks; dictation failures
// show Windows' own reason; hold Y on an answer asks again.
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import { useEffect } from "react";
import { Glyph } from "../../components/Glyph";
import { t } from "../../i18n";
import { coreHeldMs, Layer, useInput } from "../../input";
import { openGameDetails, useStore } from "../../store";
import type { Game } from "../../types";
import { JarvisCore } from "../jarvis/marks";
import { askJarvis, homeAnswers, rememberExchange } from "../jarvis/home";
import { fallbackLine, freshLine, securityAsk, STILL_THINKING_LINES, STILL_THINKING_MS, type Answer } from "../jarvis/homeRules";
import { speakHome, stopSpeaking, useJarvisSpeaking } from "../jarvis/voice";
import { pressOrHold } from "./hold";
import { jarvisAnswer } from "../search/jarvis";
import { localGames } from "../search/sources";
import { cancelListening, startListening, stopListening, useVoice } from "../search/voice";
import { useReducedMotionSetting } from "../shell/marks";
import "./voice-panel.css";

type Phase = "idle" | "listening" | "thinking" | "answer";
/** from: who answered (home, Core itself, or a guard line); note: the plain line under an answer Core gave instead of home. */
type Talk = { phase: Phase; words: string; answer: string; game?: Game; guard?: boolean; from?: Answer["from"] | "none"; note?: string | null };
const useTalk = create<Talk>(() => ({ phase: "idle", words: "", answer: "" }));

const ANSWER_MS = 9000;
const NOTHING_MS = 3200;
let hideTimer = 0;
let releaseWatch = 0;

function hideLater(ms: number) {
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => useTalk.setState({ phase: "idle" }), ms);
}

/** How long an answer stays: longer ones from home stay longer (9 to 20 seconds). */
const shownFor = (text: string) => Math.min(20_000, Math.max(ANSWER_MS, 4000 + text.length * 55));

const THINKING = ["One moment, sir.", "Asking the house.", "Thinking it over.", "Let me check, sir."];
let thinkingAt = 0;
let asked = 0;
let stillTimer = 0;
let lastStill: string | null = null;
let lastNote: string | null = null;

/** The TV's own reply (1.4.0): what Core knows, or the game the words name. */
function localReply(words: string): { text: string; game?: Game } {
  const found = localGames(words);
  const games = found.games.flatMap((item) => "game" in item ? [item.game] : []);
  const reply = jarvisAnswer(words, games, games.length + found.apps.length);
  const game = reply?.game ?? games[0];
  const text = reply?.text ?? (game ? t("{name}, I believe. A to open it.", { name: game.name }) : t("Nothing in Core by that name. A searches everywhere."));
  return { text, game };
}

function answer(words: string) {
  const run = ++asked;
  stopSpeaking();
  window.clearTimeout(stillTimer);
  const local = localReply(words);
  const guard = securityAsk(words);
  if (!guard && !homeAnswers()) {
    useTalk.setState({ phase: "answer", words, answer: local.text, game: local.game, guard: false, from: "tv", note: null });
    rememberExchange(words, { text: local.text, from: "tv", why: "off" });
    hideLater(ANSWER_MS);
    return;
  }
  window.clearTimeout(hideTimer);
  if (!guard) {
    thinkingAt = (thinkingAt + 1) % THINKING.length;
    useTalk.setState({ phase: "thinking", words, answer: t(THINKING[thinkingAt]), game: undefined, guard: false, from: "home", note: null });
    // A long think at home: the line changes once, so the wait never looks stuck.
    stillTimer = window.setTimeout(() => {
      if (run !== asked || useTalk.getState().phase !== "thinking") return;
      lastStill = freshLine(STILL_THINKING_LINES, lastStill);
      useTalk.setState({ answer: t(lastStill) });
    }, STILL_THINKING_MS);
  }
  void askJarvis(words, () => local.text).then((reply) => {
    window.clearTimeout(stillTimer);
    if (run !== asked || useTalk.getState().phase === "idle") return; // closed or asked again meanwhile
    const fromTv = reply.from === "tv";
    const note = fallbackLine(reply, lastNote);
    if (note) lastNote = note;
    const text = fromTv ? local.text : reply.from === "guard" ? t(reply.text) : reply.text;
    useTalk.setState({ phase: "answer", words, answer: text, game: reply.from === "guard" ? undefined : local.game,
      guard: reply.from === "guard", from: reply.from, note: note ? t(note) : null });
    rememberExchange(words, { ...reply, text });
    hideLater(reply.from === "home" ? shownFor(reply.text) : ANSWER_MS);
    if (reply.from !== "home") return;
    // Home's answer in home's voice: the panel stays while he speaks, then a few seconds more.
    void speakHome(reply.text).then((said) => {
      if (said && run === asked && useTalk.getState().phase === "answer") hideLater(4000);
    });
  });
}

/** Starts listening; letting go of Y asks. 2.3.0: `held` says when the press is over for a press Core reads elsewhere
 *  (View + Y, the Wii Remote's 2, a shortcut over a game); by default Y on the pad. */
export function startTalking(held: () => boolean = () => coreHeldMs("y") > 0) {
  if (useVoice.getState().listening) return;
  window.clearTimeout(hideTimer);
  useTalk.setState({ phase: "listening", words: "", answer: "", game: undefined });
  void startListening(answer).then(() => {
    const { error, listening } = useVoice.getState();
    // Windows' own reason (Online speech recognition off, the microphone blocked, no speech language), said plainly.
    if (error && !listening) {
      useTalk.setState({ phase: "answer", words: "", answer: t("I can't hear you just now, sir."), game: undefined, from: "none",
        note: error.replace(/^Error:\s*/, "").slice(0, 200) });
      hideLater(NOTHING_MS * 3);
    }
  });
  window.clearInterval(releaseWatch);
  releaseWatch = window.setInterval(() => {
    if (held()) return;
    window.clearInterval(releaseWatch);
    if (!useVoice.getState().listening) return;
    stopListening();
    // No words by the time recognition finishes: say so, briefly.
    window.setTimeout(() => {
      const talk = useTalk.getState();
      if (talk.phase === "listening" && !useVoice.getState().listening) {
        useTalk.setState({ phase: "answer", answer: t("I didn't catch that, sir."), game: undefined, from: "none", note: null });
        hideLater(NOTHING_MS);
      }
    }, 1800);
  }, 40);
}

function close() {
  asked++;
  stopSpeaking();
  window.clearTimeout(stillTimer);
  window.clearTimeout(hideTimer);
  window.clearInterval(releaseWatch);
  cancelListening();
  useTalk.setState({ phase: "idle" });
}

export function VoicePanel() {
  const talk = useTalk();
  const words = useVoice((state) => state.words);
  const speaking = useJarvisSpeaking((state) => state.speaking);
  const reduced = useReducedMotionSetting();
  const shown = talk.phase !== "idle";
  useEffect(() => () => window.clearTimeout(hideTimer), []);
  // While he speaks the panel stays; it goes a few seconds after he's done (voice.ts resolves, answer() hides).
  useEffect(() => { if (speaking) window.clearTimeout(hideTimer); }, [speaking]);
  useInput((action, repeat, _phase, origin) => {
    if (repeat) return "silent";
    if (action === "b") { close(); return; }
    // Y on an answer: a tap closes it, a hold asks again (hold Y is Jarvis everywhere). // meaning: jarvis
    if (action === "y" && talk.phase === "answer") {
      pressOrHold("y", origin, { tap: close, hold: () => { close(); startTalking(); } });
      return "silent";
    }
    if (action === "a" && talk.phase === "answer" && (talk.guard || talk.from === "none")) { close(); return; }
    if (action === "a" && talk.phase === "answer") {
      const { game, words: said } = talk;
      close();
      if (game) openGameDetails(game);
      else useStore.setState({ overlay: "search", resumeSearch: false });
      if (!game && said) window.setTimeout(() => window.dispatchEvent(new CustomEvent("core-search-words", { detail: said })), 60);
      return;
    }
    return talk.phase === "listening" || talk.phase === "thinking" ? "silent" : false;
  }, Layer.overlay + 6, shown);
  const answered = talk.phase === "answer";
  const fromHome = talk.from === "home"; // a guard line (locks, the garage, the alarm) is Core's own
  const pill = talk.phase === "listening" ? null : talk.from === "none" ? null
    : fromHome ? <span className="core-voice-pill is-home"><i aria-hidden="true" />{talk.phase === "thinking" ? t("Asking home") : t("Home is answering")}</span>
    : talk.from === "tv" || talk.from === "guard" ? <span className="core-voice-pill"><i aria-hidden="true" />{t("Answering here")}</span> : null;
  const expression = talk.phase === "listening" ? "listening" : talk.phase === "thinking" ? "thinking" : speaking || !answered ? "speaking" : "rest";
  const action = !answered ? null : talk.guard || talk.from === "none" ? null : talk.game ? t("Open {name}", { name: talk.game.name }) : t("Search");
  return <AnimatePresence>{shown && <motion.div key="core-voice" className="core-voice core-surface-glass" role="status" aria-live="polite"
    data-phase={talk.phase}
    initial={reduced ? { opacity: 0 } : { opacity: 0, y: "-1rem" }} animate={{ opacity: 1, y: 0 }} exit={reduced ? { opacity: 0 } : { opacity: 0, y: "-.75rem" }}
    transition={{ duration: reduced ? .12 : .22, ease: [0.2, 0.8, 0.2, 1] }}>
    <div className="core-voice-head">
      <span className="core-voice-said">{talk.phase === "listening" ? t("Listening") : talk.words ? `${t("You")} · “${talk.words}”` : "Jarvis"}</span>
      {pill}
    </div>
    <div className="core-voice-body">
      <JarvisCore size="5.375rem" expression={expression} />
      {/* The bubble comes out of Jarvis's mark: its tail points at him, never at the Core logo. */}
      <div className="core-voice-bubble">
        <i className="core-voice-tail" aria-hidden="true" />
        {talk.phase === "listening"
          ? <span className={`core-voice-line${words ? "" : " is-waiting"}`}>{words || t("Go ahead, sir. Let go of Y when you're done.")}</span>
          : <span className={`core-voice-line${talk.phase === "thinking" ? " is-waiting" : ""}${talk.answer.length > 140 ? " is-long" : ""}`}>{talk.answer}</span>}
        {talk.note && <span className="core-voice-note">{talk.note}</span>}
      </div>
    </div>
    {answered && <div className="core-voice-hints">
      <span><span className="core-voice-key">{t("Hold")} <Glyph b="y" /></span>{t("Ask again")}</span>
      {action && <span><Glyph b="a" />{action}</span>}
      <span><Glyph b="b" />{t("Close")}</span>
    </div>}
  </motion.div>}</AnimatePresence>;
}
