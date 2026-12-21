// Hold Y to talk to Jarvis, from any screen outside a game (Core 2.0.0, T15Controls): a small panel drops under the top
// bar while Windows' speech recognition listens (the 1.4.0 voice code in ../search/voice.ts), letting go asks him, and
// his answer stays a few seconds. A opens what he points at (a game, or Search with the words), B closes.
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import { useEffect } from "react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { coreHeldMs, Layer, useInput } from "../../input";
import { openGameDetails, useStore } from "../../store";
import type { Game } from "../../types";
import { JarvisCore } from "../jarvis/marks";
import { jarvisAnswer } from "../search/jarvis";
import { localGames } from "../search/sources";
import { cancelListening, startListening, stopListening, useVoice } from "../search/voice";
import { useReducedMotionSetting } from "../shell/marks";
import "./voice-panel.css";

type Phase = "idle" | "listening" | "answer";
type Talk = { phase: Phase; words: string; answer: string; game?: Game };
const useTalk = create<Talk>(() => ({ phase: "idle", words: "", answer: "" }));

const ANSWER_MS = 9000;
const NOTHING_MS = 3200;
let hideTimer = 0;
let releaseWatch = 0;

function hideLater(ms: number) {
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => useTalk.setState({ phase: "idle" }), ms);
}

function answer(words: string) {
  const found = localGames(words);
  const games = found.games.flatMap((item) => "game" in item ? [item.game] : []);
  const reply = jarvisAnswer(words, games, games.length + found.apps.length);
  const game = reply?.game ?? games[0];
  const text = reply?.text ?? (game ? t("{name}, I believe. A to open it.", { name: game.name }) : t("Nothing in Core by that name. A searches everywhere."));
  useTalk.setState({ phase: "answer", words, answer: text, game });
  hideLater(ANSWER_MS);
}

/** Starts listening; letting go of Y asks. */
export function startTalking() {
  if (useVoice.getState().listening) return;
  window.clearTimeout(hideTimer);
  useTalk.setState({ phase: "listening", words: "", answer: "", game: undefined });
  void startListening(answer).then(() => {
    const { error, listening } = useVoice.getState();
    if (error && !listening) { useTalk.setState({ phase: "answer", answer: t("I can't hear you just now: Windows' speech recognition didn't start."), game: undefined }); hideLater(NOTHING_MS * 2); }
  });
  window.clearInterval(releaseWatch);
  releaseWatch = window.setInterval(() => {
    if (coreHeldMs("y") > 0) return;
    window.clearInterval(releaseWatch);
    if (!useVoice.getState().listening) return;
    stopListening();
    // No words by the time recognition finishes: say so, briefly.
    window.setTimeout(() => {
      const talk = useTalk.getState();
      if (talk.phase === "listening" && !useVoice.getState().listening) {
        useTalk.setState({ phase: "answer", answer: t("I didn't catch that, sir."), game: undefined });
        hideLater(NOTHING_MS);
      }
    }, 1800);
  }, 40);
}

function close() {
  window.clearTimeout(hideTimer);
  window.clearInterval(releaseWatch);
  cancelListening();
  useTalk.setState({ phase: "idle" });
}

export function VoicePanel() {
  const talk = useTalk();
  const words = useVoice((state) => state.words);
  const reduced = useReducedMotionSetting();
  const shown = talk.phase !== "idle";
  useEffect(() => () => window.clearTimeout(hideTimer), []);
  useInput((action, repeat) => {
    if (repeat) return "silent";
    if (action === "b" || (action === "y" && talk.phase === "answer")) { close(); return; }
    if (action === "a" && talk.phase === "answer") {
      const { game, words: said } = talk;
      close();
      if (game) openGameDetails(game);
      else useStore.setState({ overlay: "search", resumeSearch: false });
      if (!game && said) window.setTimeout(() => window.dispatchEvent(new CustomEvent("core-search-words", { detail: said })), 60);
      return;
    }
    return talk.phase === "listening" ? "silent" : false;
  }, Layer.overlay + 6, shown);
  useHints(talk.phase === "answer" ? [["a", talk.game ? "Open" : "Search"], ["b", "Close"]] : [["b", "Cancel"]], Layer.overlay + 6, shown);
  return <AnimatePresence>{shown && <motion.div key="core-voice" className="core-voice core-surface-glass" role="status" aria-live="polite"
    initial={reduced ? { opacity: 0 } : { opacity: 0, y: "-1rem" }} animate={{ opacity: 1, y: 0 }} exit={reduced ? { opacity: 0 } : { opacity: 0, y: "-.75rem" }}
    transition={{ duration: reduced ? .12 : .22, ease: [0.2, 0.8, 0.2, 1] }}>
    <JarvisCore size="3.25rem" expression={talk.phase === "listening" ? "listening" : "speaking"} />
    <div className="core-voice-text">
      <span className="core-voice-cap">{talk.phase === "listening" ? t("Listening") : "Jarvis"}</span>
      {talk.phase === "listening"
        ? <span className={`core-voice-line${words ? "" : " is-waiting"}`}>{words || t("Go ahead, sir. Let go of Y when you're done.")}</span>
        : <><span className="core-voice-said">{talk.words && `“${talk.words}”`}</span><span className="core-voice-line">{talk.answer}</span></>}
    </div>
  </motion.div>}</AnimatePresence>;
}
