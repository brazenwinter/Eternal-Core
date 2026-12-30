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
// Core 2.5.0 (the voice review, his "Add all eight", 22 Dec; board VoicePanel): the panel follows the ears part's phase
// (`useVoice.phase`): "One moment, sir." with the thinking arc until the mic is truly open, then a soft tick and
// "Listening" with live level bars from his voice and the mic's name. When it hears nothing it says why ("I hear silence
// from this mic." with the ears part's plain detail), with A for another mic and X for Settings › Audio. Holding Y while
// muted says so and never opens the mic. Words Core can do itself ("open Persona three", "pause", "next song", "volume
// thirty") are done on the PC (../voice/commands.ts): opening a game waits 2 s (B cancels, A opens now) and closing one
// always waits for A. Every line Core says is spoken in home's voice when home can be reached. The first hold of Y while
// Core's own ears could be downloaded shows the one-time card (Download / Not now). The rules are ../voice/panelRules.ts.
// Nothing here logs or keeps his words; commands done on the PC aren't added to Talk's memory.
// Core 3.2.0 (board M32Natural, signed off 24 Dec, "Lock in and build"): after a question of Jarvis's own (home's assistant
// asks back, Core's "Suspend Ember Reach and open it?", "Which one, sir?") the mic stays open for four seconds with no
// button, once he has stopped talking (he never hears himself) and with the TV still low: a ring round his mark empties over
// the four seconds and bursts the moment he answers (`beginFollow`). Yes or A, no or B; silence lets it go ("I'll leave it,
// sir."), never a yes; anything else goes on as a new request. A spoken yes never closes, buys, deletes or sends. A name he
// isn't sure of shows up to three close matches, dealt one, two, three, the one he plays most first; "the first one" or A
// picks and the card steps forward. Over a game the panel over the game shows the ring too, and no button is taken from the
// game (A and B count only while Core is in front). The rules are ../voice/follow.ts.
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { api, isTauri } from "../../api";
import { Glyph } from "../../components/Glyph";
import { t } from "../../i18n";
import { coreHeldMs, corePadState, Layer, useInput, type Action } from "../../input";
import { openAsterSettings, type SettingsCategory } from "../../settingsRoute";
import { cue } from "../../sound";
import { gameById, gamesRunning, isGame, launch, launchFromDetails, openGameDetails, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { JarvisCore } from "../jarvis/marks";
import { askJarvis, homeAnswers, homeAsksBack, rememberExchange } from "../jarvis/home";
import { fallbackLine, freshLine, securityAsk, STILL_THINKING_LINES, STILL_THINKING_MS, type Answer } from "../jarvis/homeRules";
import { speakHome, speakLine, stopSpeaking, useJarvisSpeaking } from "../jarvis/voice";
import { player } from "../music/player";
import { playerHasSomething } from "../music/playerEngine";
import { closeGame, resumeGame, suspendGame, suspendedGames } from "../resume/api";
import { jarvisAnswer } from "../search/jarvis";
import { localGames } from "../search/sources";
import { cancelListening, duckForFollow, startListening, stopListening, useVoice } from "../search/voice";
import { listenOnce } from "../voice/listen";
import { asksBack, cardLine, declinedLine, leaveLine, noneOfThese, ordinal, PICK_MS, spokenYesCan, yesNo } from "../voice/follow";
import { thumbSrc } from "../../artLoader";
import { eternalSettings, setEternal } from "../settings";
import { useReducedMotionSetting } from "../shell/marks";
import { toggleMicMute, useMic } from "../system/mic";
import { MicOffIcon } from "../system/micBadge";
import { runScreensCommand } from "../screens/voice"; // Core 3.3.0 (R3)
import { findForVoice, guideOpenForVoice, jumpForVoice } from "../guides/dockFeeder"; // Core 4.0.0 (guide slice)
import { closeMatches, COMMAND_LABELS, matchCommand, OPEN_AFTER_MS, volumeAfter, type Command, type Library, type LibraryEntry } from "../voice/commands";
import { chooseMicDevice, downloadVoiceModel, micDevices, refreshVoiceModel, useVoiceModel } from "../voice/model";
import { cardSizeLine, endChoice, levelBars, listeningHead, listeningLine, mutedHint, otherMic, otherMicLabel, shortMicName, shownPhase,
  startChoice, type VoicePhase, type VoiceReason } from "../voice/panelRules";
import { pressOrHold } from "./hold";
import { meaningOf } from "./map";
import { shortcutTable, useHandPad } from "./shortcuts";
import { selectName } from "./padButtons"; // Core 3.1.0 (X2): Select in the pad's own word
import "./voice-panel.css";
import { CURVE, SEC, fillStyle } from "../look/motion";
import { claimSwitch, releaseSwitch } from "../anywhere/switching"; // Core 3.2.0 join: one suspend-and-open at a time (TV or phone)
import { takeSpokenReply } from "../party/reply"; // Core 3.2.0 (M32Reply): a spoken Discord reply
import { PartyLine } from "../party/PartyLine"; // Core 3.2.0 (M32Party): "Friends can't hear you" under him

type Phase = "idle" | "listening" | "thinking" | "answer" | "command" | "muted" | "trouble" | "firstTime" | "choose";
/** Who holds the press: Y (default), View (Select-for-Jarvis, the controls part), or A after "Unmute and talk". */
type Source = "y" | "view" | "a";
type Pending = { kind: "open" | "resume"; id: string; name: string; app: boolean } | { kind: "close"; id: string; name: string }
  /** 3.2.0: a game is running: suspend it (never close), then open this one. */
  | { kind: "switch"; id: string; name: string; from: string; fromName: string };
/** 3.2.0: the mic open after a question of his. `at`: when it truly opened (the ring empties from there); `burst`: he answered. */
type Follow = { target: "home" | "pending" | "choose"; at: number | null; burst: boolean };
/** 3.2.0: one close-match card. */
type Choice = { id: string; name: string; sub: string; installed: boolean; app: boolean; art: string | null };
/** from: who answered (home, Core itself, a guard line, or "pc" for something Core did on the PC); note: the plain line under it. */
type Talk = {
  phase: Phase; words: string; answer: string; game?: Game; guard?: boolean; from?: Answer["from"] | "none" | "pc"; note?: string | null;
  source: Source;
  /** An older build without the ears part's phase: Windows said it listens. */
  started: boolean;
  pending?: Pending;
  /** When it heard nothing: the mic it tried, and another one to use. */
  mic?: string | null;
  other?: { id: string; label: string } | null;
  /** The one-time card: 0 Download, 1 Not now. */
  focus?: 0 | 1;
  /** 3.2.0: the mic open after a question of his. */
  follow?: Follow | null;
  /** 3.2.0: three close matches, the focused card and the one picked (stepping forward). */
  choices?: Choice[];
  pick?: number;
  picked?: number | null;
};
// Core 3.0.0: exported for Jarvis over a game (control/gyro/jarvisHud.ts), which mirrors it in a small window over the game.
export const useTalk = create<Talk>(() => ({ phase: "idle", words: "", answer: "", source: "y", started: false }));

/** The ears part's new fields on useVoice (search/voice.ts); a build without them reads them as missing. */
type VoiceExtras = { phase?: VoicePhase; level?: number; mic?: string | null; engine?: "core" | "windows" | null; reason?: VoiceReason; detail?: string | null };
const extras = (state: object) => state as VoiceExtras;

const ANSWER_MS = 9000;
const NOTHING_MS = 3200;
/** After the button is let go, the panel waits this long for the ears to finish, then stops by itself (never stuck). */
const STOP_WATCHDOG_MS = 12_000;
/** "Unmute and talk" with a tap of A: Core listens this long (a second A finishes sooner). */
const A_WINDOW_MS = 6000;
let hideTimer = 0;
let releaseWatch = 0;
let watchdog = 0;
let pendingTimer = 0;
let listenRun = 0;
let answeredRun = 0;
let unwatchVoice: (() => void) | undefined;
let stopAsked = false;

const log = (line: string, level: "info" | "warn" = "info") => { try { api.log(level, line); } catch { /* outside the app */ } };

function hideLater(ms: number) {
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => useTalk.setState({ phase: "idle" }), ms);
}

/** How long an answer stays: longer ones from home stay longer (9 to 20 seconds). */
const shownFor = (text: string) => Math.min(20_000, Math.max(ANSWER_MS, 4000 + text.length * 55));

/** Says one of Core's own lines in home's voice (text only when home can't be reached), then lets the panel go a little later. */
function say(text: string, after = 2500) {
  const run = listenRun;
  void speakLine(text).then((said) => {
    const phase = useTalk.getState().phase;
    if (said && run === listenRun && phase !== "idle" && phase !== "listening" && phase !== "command") hideLater(after);
  });
}

/** A soft tick when the mic is truly open: short and quiet, and only when Core's interface sounds are on. */
const tick = cue((context, output) => {
  const at = context.currentTime;
  const tone = context.createOscillator();
  const gain = context.createGain();
  tone.type = "sine";
  tone.frequency.setValueAtTime(1567.98, at);
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.03, at + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
  tone.connect(gain).connect(output);
  tone.start(at);
  tone.stop(at + 0.08);
  tone.onended = () => { tone.disconnect(); gain.disconnect(); };
});

/** Whether a button is down now: the press Core tracks, or the pad's own last report. */
function buttonDown(button: Action): boolean {
  return coreHeldMs(button) > 0 || corePadState(button) === "down";
}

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

/** What a voice can open: his games and apps (hidden ones left out), Quick Resume's suspended games and the running ones. */
function voiceLibrary(): Library {
  const state = useStore.getState();
  return {
    games: state.games.filter((game) => !game.hidden).map((game) => ({ id: game.id, name: game.name, installed: game.installed,
      lastPlayed: game.lastPlayed ?? null, app: !isGame(game) })),
    suspended: suspendedGames().map((game) => ({ id: game.id, title: game.title })),
    running: gamesRunning(state).map((entry) => entry.id),
    guideOpen: guideOpenForVoice(), // Core 4.0.0 (guide slice, M40Guide)
  };
}

function answer(words: string, toHome = false) {
  // Core 3.2.0 (M32Reply): "Tell Rhea …" or "Reply …" becomes a Discord draft that waits for a press (party/reply.ts).
  if (!toHome && takeSpokenReply(words)) { close(); return; }
  const run = ++asked;
  stopSpeaking();
  window.clearTimeout(stillTimer);
  // 2.5.0: what Core can do itself is done on the PC first (never sent home, never kept in Talk). 3.2.0: an answer to home's
  // own question goes back to home as it is.
  const command = toHome ? null : matchCommand(words, voiceLibrary());
  if (command) log(`[core:voice] command: ${COMMAND_LABELS[command.kind]} (matched on the PC)`);
  if (command && command.kind !== "refused") { runCommand(command, words); return; }
  const local = localReply(words);
  const guard = securityAsk(words);
  if (!guard && !homeAnswers()) {
    useTalk.setState({ phase: "answer", words, answer: local.text, game: local.game, guard: false, from: "tv", note: null });
    rememberExchange(words, { text: local.text, from: "tv", why: "off" });
    hideLater(ANSWER_MS);
    say(local.text, 4000);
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
    // 3.2.0: home asked something back: once he's done speaking the mic stays open for the answer (the TV stays low between).
    const question = reply.from === "home" && asksBack(text, homeAsksBack());
    if (question) { window.clearTimeout(hideTimer); void duckForFollow(true); }
    else hideLater(reply.from === "home" ? shownFor(reply.text) : ANSWER_MS);
    // Home's answer in home's voice, and since 2.5.0 Core's own answers too (the guard line, the TV's reply): the panel
    // stays while he speaks, then a few seconds more.
    void speakHome(text).then((said) => {
      if (run !== asked || useTalk.getState().phase !== "answer") { if (question) void duckForFollow(false); return; }
      if (question) { beginFollow("home"); return; }
      if (said) hideLater(4000);
    });
  });
}

// ——— Commands done on the PC (voice item 6) ———

/** A short line from Core after something it did on the PC: on screen, spoken, then gone. */
function done(words: string, line: string, note: string | null = t("Done on this PC")) {
  useTalk.setState({ phase: "answer", words, answer: line, game: undefined, guard: false, from: "pc", note, pending: undefined });
  hideLater(4500);
  say(line);
}

function runCommand(command: Command, words: string) {
  window.clearTimeout(pendingTimer);
  switch (command.kind) {
    case "openGame": case "resumeGame": {
      const game = gameById(command.id);
      if (command.kind === "openGame" && game && isGame(game) && !game.installed) {
        // Never starts a download by voice: its page, where he chooses.
        const line = t("{name} isn't installed, sir. A opens its page.", { name: game.name });
        useTalk.setState({ phase: "answer", words, answer: line, game, guard: false, from: "pc", note: null, pending: undefined });
        hideLater(ANSWER_MS);
        say(line, 4000);
        return;
      }
      // 3.2.0: a game is running: he's asked first (suspend, never close), and can answer out loud.
      const front = command.kind === "openGame" && game && isGame(game) ? gamesRunning(useStore.getState()).map((entry) => entry.id)
        .filter((id) => id !== command.id).at(-1) : undefined;
      if (front) {
        const fromName = gameById(front)?.name ?? t("the game");
        const question = t("Suspend {running} and open {name}?", { running: fromName, name: command.name });
        useTalk.setState({ phase: "command", words, answer: question, game: undefined, guard: false, from: "pc", note: null,
          pending: { kind: "switch", id: command.id, name: command.name, from: front, fromName } });
        window.clearTimeout(hideTimer);
        askThenFollow(question, "pending", () => useTalk.getState().pending?.kind === "switch");
        return;
      }
      const line = command.kind === "resumeGame" ? t("Back to {name}.", { name: command.name }) : t("Opening {name}.", { name: command.name });
      useTalk.setState({ phase: "command", words, answer: line, game: undefined, guard: false, from: "pc", note: t("Done on this PC"),
        pending: { kind: command.kind === "resumeGame" ? "resume" : "open", id: command.id, name: command.name, app: command.kind === "openGame" && command.app } });
      window.clearTimeout(hideTimer);
      void speakLine(line);
      // Two seconds to cancel (B), then it opens; A opens now.
      pendingTimer = window.setTimeout(runPending, OPEN_AFTER_MS);
      return;
    }
    case "closeGame": {
      if (!command.id) {
        done(words, command.name ? t("{name} isn't running, sir.", { name: command.name }) : t("Nothing's running, sir."), null);
        return;
      }
      // Never closed by voice alone: A confirms.
      const line = t("Close {name}?", { name: command.name ?? t("the game") });
      useTalk.setState({ phase: "command", words, answer: line, game: undefined, guard: false, from: "pc",
        note: t("A closes it. B keeps it going."), pending: { kind: "close", id: command.id, name: command.name ?? "" } });
      hideLater(20_000);
      // Core 3.4.0 (code check 34, saves + fixes slices): speaking the line stopped the 20 s timer, so the question stayed and
      // a much later A closed the game. Once the line ends, the same question (still showing, same listen) gets its 20 s again.
      const asked = useTalk.getState().pending;
      const run = listenRun;
      void speakLine(line).finally(() => { if (run === listenRun && asked && useTalk.getState().pending === asked) hideLater(20_000); });
      return;
    }
    case "music": {
      if (!playerHasSomething()) { done(words, t("Nothing's playing, sir."), null); return; }
      if (command.action === "play") player.play();
      else if (command.action === "pause") player.pause();
      else if (command.action === "next") player.next();
      else player.previous();
      done(words, command.action === "play" ? t("Playing.") : command.action === "pause" ? t("Paused.")
        : command.action === "next" ? t("Next song.") : t("Previous song."));
      return;
    }
    case "volume": {
      void (async () => {
        const now = command.level === null ? await api.quickStatus().then((quick) => quick.volume ?? 50, () => 50) : 0;
        const level = volumeAfter(command, now);
        try {
          await api.setVolume(level);
          done(words, t("Volume {n}.", { n: level }));
        } catch {
          done(words, t("The volume wouldn't change, sir."), null);
        }
      })();
      return;
    }
    case "mic": {
      const muted = useMic.getState().muted;
      if (command.mute === muted) { done(words, muted ? t("You're already muted, sir.") : t("Your mic is already on, sir."), null); return; }
      void toggleMicMute().then((status) => {
        if (!status) { done(words, t("The mic wouldn't change, sir."), null); return; }
        done(words, status.muted ? t("Muted, sir.") : t("You're unmuted."), status.muted ? t(mutedHint(shortcutTable())) : null);
      });
      return;
    }
    case "screenshot": {
      // The panel goes first, so it isn't in the picture.
      close();
      if (!isTauri) return;
      void core("capture_now", { kind: "shot", delayMs: 450 }).then(() => void speakLine(t("Got it.")), () => undefined);
      return;
    }
    case "search": {
      close();
      useStore.setState({ overlay: "search", resumeSearch: false });
      const query = command.words;
      window.setTimeout(() => window.dispatchEvent(new CustomEvent("core-search-words", { detail: query })), 60);
      return;
    }
    case "settings": {
      close();
      openAsterSettings(command.page ? command.page as SettingsCategory : undefined);
      return;
    }
    case "chooseGame": {
      // 3.2.0: not sure of the name: up to three close matches, the one he plays most first.
      const choices = command.options.map(toChoice);
      const line = choices.length > 1 ? t("Which one, sir?") : t("Is it this one, sir?");
      useTalk.setState({ phase: "choose", words, answer: line, choices, pick: 0, picked: null, game: undefined, guard: false, from: "pc",
        note: choices.length > 1 ? t("Say “the first one”, or pick it.") : t("Say yes, or pick it."), pending: undefined });
      window.clearTimeout(hideTimer);
      askThenFollow(line, "choose", () => useTalk.getState().phase === "choose");
      return;
    }
    case "screens": { // 3.3.0 (R3, Tour32Screens): the TV and the monitor without a remote
      void runScreensCommand(command).then((line) => done(words, t(line.text), line.note ? t(line.note) : null));
      return;
    }
    case "guide": { // Core 4.0.0 (guide slice, M40Guide): the guide open on the monitor, searched on the PC
      const line = command.action === "jump" ? jumpForVoice() ?? t("There's nothing to jump to just now, sir.") : findForVoice(command.words);
      done(words, t(line), null);
      return;
    }
    case "refused": return; // askJarvis says the guard line
    case "page": { // Core 4.0.0 (drawing 44): Apps left Orbit; Jarvis still opens it
      close();
      useStore.setState({ view: command.page, detailsId: null, overlay: null });
      return;
    }
  }
}
// ——— end of commands

// ——— 3.2.0: talking naturally (board M32Natural) ———

let followRun = 0;
let lastLeave: string | null = null;
let lastDeclined: string | null = null;

/** A card for one close match. */
function toChoice(entry: LibraryEntry): Choice {
  const game = gameById(entry.id);
  const art = game ? game.art.hero?.[0] ?? game.art.cover?.[0] ?? null : null;
  return { id: entry.id, name: entry.name, sub: t(cardLine(entry)), installed: entry.installed !== false, app: !!entry.app,
    art: art ? thumbSrc(art, 512) : null };
}

/** Says Jarvis's own question (the TV stays low), then, once he has finished speaking, keeps the mic open for the answer. */
function askThenFollow(question: string, target: Follow["target"], still: () => boolean) {
  const run = listenRun;
  void duckForFollow(true);
  void speakLine(question).then(() => {
    if (run !== listenRun || !still()) { void duckForFollow(false); return; }
    beginFollow(target);
  });
}

/** The mic stays open for four seconds with no button: "follow" in Rust ends it once he stops, or lets go if he never starts. */
function beginFollow(target: Follow["target"]) {
  if (!isTauri) { void duckForFollow(false); hideLater(ANSWER_MS); return; }
  const run = ++followRun;
  window.clearTimeout(hideTimer);
  useTalk.setState({ follow: { target, at: null, burst: false } });
  void duckForFollow(true);
  log(`[core:voice] follow-up: listening up to 4 s for the answer (${target === "home" ? "home asked" : target === "choose" ? "close matches" : "Core asked"})`);
  const watch = useVoice.subscribe((state, previous) => {
    if (run !== followRun) { watch(); return; }
    if (state.phase === "listening" && previous.phase !== "listening") useTalk.setState((now) => now.follow ? { follow: { ...now.follow, at: Date.now() } } : {});
    if (state.speaking && !previous.speaking) useTalk.setState((now) => now.follow ? { follow: { ...now.follow, burst: true } } : {});
  });
  void listenOnce({ source: "follow", auto: "follow" }).then((heard) => {
    watch();
    if (run !== followRun) return;
    endFollow(false);
    if (heard.text) { followWords(target, heard.text); return; }
    if (heard.reason === "silence") { letGo(); return; }
    if (heard.reason !== "cancelled") { log(`[core:voice] follow-up ended: ${heard.reason}`); hideLater(NOTHING_MS); }
  });
}

/** The follow-up is over (answered, let go, or a button): the ring goes and the TV comes back. */
function endFollow(cancel: boolean) {
  if (!useTalk.getState().follow && !cancel) { void duckForFollow(false); return; }
  followRun++;
  if (cancel && useVoice.getState().listening) cancelListening();
  void duckForFollow(false);
  useTalk.setState({ follow: null });
}

/** What he said after Jarvis's question. Only a plain yes acts as yes; anything else is a new request. */
function followWords(target: Follow["target"], words: string) {
  const said = yesNo(words);
  if (target === "choose") {
    const choices = useTalk.getState().choices ?? [];
    const named = closeMatches(words, choices.map((choice) => ({ id: choice.id, name: choice.name }))).sure;
    const index = ordinal(words, choices.length) ?? (said === "yes" && choices.length === 1 ? 0 : named ? choices.findIndex((choice) => choice.id === named.id) : null);
    if (index !== null && index >= 0) { log(`[core:voice] close matches: card ${index + 1} picked (spoken)`); pickChoice(index); return; }
    if (noneOfThese(words)) { declined(); return; }
    answer(words);
    return;
  }
  if (target === "pending") {
    // A spoken yes never closes, buys, deletes or sends: only Core's switch question takes one.
    const pending = useTalk.getState().pending;
    if (said === "yes" && pending && spokenYesCan(pending.kind)) { log("[core:voice] follow-up: yes (spoken)"); runPending(); return; }
    if (said === "yes") { log("[core:voice] follow-up: a spoken yes can't do that, A is needed"); return; }
    if (said === "no") { declined(); return; }
    answer(words);
    return;
  }
  // Home asked: whatever he says goes back to home, the same conversation.
  log("[core:voice] follow-up: the answer goes back to home");
  answer(words, true);
}

/** Silence after his question: he lets it go. Never a yes. */
function letGo() {
  lastLeave = leaveLine(lastLeave);
  log("[core:voice] follow-up: no answer in 4 s, let go");
  useTalk.setState({ phase: "answer", answer: t(lastLeave), game: undefined, guard: false, from: "none", note: null, pending: undefined,
    choices: undefined, picked: null });
  hideLater(NOTHING_MS);
  say(t(lastLeave));
}

/** No, B, or none of these. */
function declined() {
  endFollow(true);
  lastDeclined = declinedLine(lastDeclined);
  useTalk.setState({ phase: "answer", answer: t(lastDeclined), game: undefined, guard: false, from: "none", note: null, pending: undefined,
    choices: undefined, picked: null });
  hideLater(NOTHING_MS);
  say(t(lastDeclined));
}

/** A close match picked: the card steps forward (0.5 s), then it opens (asking first if a game is running). */
function pickChoice(index: number) {
  const choice = useTalk.getState().choices?.[index];
  if (!choice) return;
  endFollow(true);
  useTalk.setState({ pick: index, picked: index });
  const run = listenRun;
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.setTimeout(() => {
    if (run !== listenRun || useTalk.getState().picked !== index) return;
    const game = gameById(choice.id);
    if (game && isGame(game) && !game.installed) { close(); openGameDetails(game); return; }
    const front = game && isGame(game) ? gamesRunning(useStore.getState()).map((entry) => entry.id).filter((id) => id !== choice.id).at(-1) : undefined;
    if (front) { runCommand({ kind: "openGame", id: choice.id, name: choice.name, app: choice.app }, useTalk.getState().words); return; }
    useTalk.setState({ pending: { kind: "open", id: choice.id, name: choice.name, app: choice.app } });
    runPending();
  }, reduced ? 120 : PICK_MS);
}

/** The game Core was asked to open, resume or close: opens now (A or the two seconds), or closes on A. */
function runPending() {
  window.clearTimeout(pendingTimer);
  const pending = useTalk.getState().pending;
  if (!pending) return;
  // "Opening Persona 3 Reload." may still be playing: it finishes over the launch.
  close(pending.kind !== "close");
  if (pending.kind === "close") {
    void closeGame(pending.id, { fully: true }).catch(() => undefined);
    return;
  }
  if (pending.kind === "switch") {
    // 3.2.0 join: the phone may be answering the same question right now (anywhere/anywhere.ts asks through Home Assistant):
    // one switch at a time (anywhere/switching.ts), so the game is never suspended twice or the new one launched twice.
    const changed = () => done("", t("Things have changed since I asked, sir. I've left them as they are."), null);
    if (!claimSwitch()) { log("[core:voice] a switch from the phone is under way: nothing suspended here", "warn"); changed(); return; }
    // If the game asked about is no longer running, nothing is suspended here: with no game left running the one asked for
    // opens, otherwise things have changed and he's told so.
    const running = gamesRunning(useStore.getState()).map((entry) => entry.id);
    if (!running.includes(pending.from)) {
      const game = gameById(pending.id);
      if (running.includes(pending.id)) { releaseSwitch(false); log("[core:voice] the game asked for is already running"); return; }
      if (running.length || !game) { releaseSwitch(false); log("[core:voice] things changed since the question: nothing suspended", "warn"); changed(); return; }
      openGameDetails(game);
      void launchFromDetails(game).finally(() => releaseSwitch());
      return;
    }
    // Suspended, never closed: a game that can't be suspended stays as it is and he's told why.
    void suspendGame(pending.from).then(() => {
      log("[core:voice] suspended the running game, opening the one asked for");
      const game = gameById(pending.id);
      if (!game) { releaseSwitch(); return; }
      openGameDetails(game);
      void launchFromDetails(game).finally(() => releaseSwitch());
    }, () => {
      releaseSwitch(false);
      log("[core:voice] the running game couldn't be suspended: left as it is", "warn");
      done("", t("{name} can't be suspended, sir, so I've left things as they are.", { name: pending.fromName }), null);
    });
    return;
  }
  if (pending.kind === "resume") { void resumeGame(pending.id); return; }
  const game = gameById(pending.id);
  if (!game) return;
  if (pending.app || !isGame(game)) { void launch(game); return; }
  openGameDetails(game);
  void launchFromDetails(game);
}

// ——— Holding Y ———

/** Muted: the panel says so, and the mic is never opened. */
function showMuted() {
  window.clearTimeout(hideTimer);
  const line = t("You're muted, sir.");
  useTalk.setState({ phase: "muted", words: "", answer: line, note: t(mutedHint(shortcutTable())), game: undefined, from: "none", pending: undefined });
  hideLater(12_000);
  log("[core:voice] hold Y while muted: said so, the mic stayed shut");
  say(line, 3000);
}

/** The one-time card: Core's own ears, a download he starts. */
function showFirstTime() {
  window.clearTimeout(hideTimer);
  useTalk.setState({ phase: "firstTime", words: "", answer: "", note: null, focus: 0, pending: undefined });
  log("[core:voice] first-time card shown");
}

/**
 * Starts listening; letting go asks. `button`: the button whose release ends it, "y" by default, "view" for Select-for-Jarvis
 * (the controls part). A function still works for a press Core reads elsewhere (a shortcut over a game, the Wii Remote's 2).
 */
export function startTalking(button: "y" | "view" | (() => boolean) = "y") {
  // 3.2.0: holding Y during a follow-up asks something new.
  if (useTalk.getState().follow) endFollow(true);
  if (useVoice.getState().listening) return;
  window.clearTimeout(hideTimer);
  window.clearTimeout(pendingTimer);
  const source: Source = typeof button === "string" ? button : "y";
  const held = typeof button === "function" ? button : () => buttonDown(button);
  const choice = startChoice({ muted: useMic.getState().muted, model: useVoiceModel.getState().model, cardLater: eternalSettings().voiceCardLater });
  if (choice === "muted") { showMuted(); return; }
  if (choice === "firstTime") { showFirstTime(); return; }
  listen(source, held);
}

/** Listens while `held()` says so: preparing, then (the mic truly open) a tick and "Listening"; then the words or the reason. */
function listen(source: Source, held: () => boolean) {
  // Core 3.4.0: a new question makes any answer still on its way from home an old one.
  asked++;
  window.clearTimeout(stillTimer);
  const run = ++listenRun;
  answeredRun = 0;
  stopAsked = false;
  stopSpeaking();
  useTalk.setState({ phase: "listening", words: "", answer: "", game: undefined, from: undefined, note: null, source, started: false,
    pending: undefined, other: null, mic: null });
  window.clearTimeout(watchdog);
  unwatchVoice?.();
  let ticked = false;
  unwatchVoice = useVoice.subscribe((state, previous) => {
    if (run !== listenRun) return;
    if (extras(state).phase === "listening" && extras(previous).phase !== "listening" && !ticked) { ticked = true; tick(); }
    if (previous.listening && !state.listening) { unwatchVoice?.(); unwatchVoice = undefined; window.setTimeout(() => finished(run), 0); }
  });
  const listenWith = startListening as (done: (text: string) => void, source?: "y" | "view" | "search") => Promise<void>;
  void listenWith((text) => { answeredRun = run; answer(text); }, source === "view" ? "view" : "y").then(() => {
    if (run !== listenRun) return;
    const state = useVoice.getState();
    // An older build: Windows is listening once voice_start answered.
    if (state.listening && extras(state).phase === undefined) {
      useTalk.setState({ started: true });
      if (!ticked) { ticked = true; tick(); }
    }
    if (!state.listening && useTalk.getState().phase === "listening") window.setTimeout(() => finished(run), 0);
  });
  window.clearInterval(releaseWatch);
  releaseWatch = window.setInterval(() => {
    if (run !== listenRun) { window.clearInterval(releaseWatch); return; }
    if (held()) return;
    window.clearInterval(releaseWatch);
    // Always stop, whatever state the ears are in (the ears part finishes as soon as the mic is ready, with what it heard).
    if (useVoice.getState().listening) stopListening();
    window.clearTimeout(watchdog);
    watchdog = window.setTimeout(() => {
      if (run !== listenRun || useTalk.getState().phase !== "listening") return;
      log(`[core:voice] no finish ${STOP_WATCHDOG_MS / 1000} s after the button was let go: stopped`, "warn");
      cancelListening();
      finished(run, true);
    }, STOP_WATCHDOG_MS);
  }, 40);
}

/** Listening ended without words reaching answer(): say why, plainly. */
function finished(run: number, stuck = false) {
  window.clearTimeout(watchdog);
  window.clearInterval(releaseWatch);
  if (run !== listenRun || answeredRun === run || useTalk.getState().phase !== "listening") return;
  const state = useVoice.getState();
  const more = extras(state);
  const choice = endChoice({ words: "", reason: stuck ? null : more.reason, detail: more.detail, error: state.error });
  if (choice.show === "ask") return;
  if (choice.show === "closed") { close(); return; }
  if (choice.show === "muted") { showMuted(); return; }
  const mic = more.mic ?? useMic.getState().device;
  if (choice.show === "trouble") {
    log(`[core:voice] heard nothing: ${choice.reason}`);
    useTalk.setState({ phase: "trouble", answer: t(choice.line), note: choice.detail, mic, other: null, game: undefined, from: "none" });
    hideLater(15_000);
    say(t(choice.line), 4000);
    // One way out: another mic, the DualSense first.
    void micDevices().then((devices) => {
      if (run !== listenRun || useTalk.getState().phase !== "trouble") return;
      const other = otherMic(devices);
      useTalk.setState({ other: other ? { id: other.id, label: t(otherMicLabel(other)) } : null });
    });
    return;
  }
  useTalk.setState({ phase: "answer", answer: t(choice.line), game: undefined, from: "none", note: choice.detail });
  hideLater(choice.detail ? NOTHING_MS * 3 : NOTHING_MS);
  say(t(choice.line));
}

/** After "Unmute and talk" or "Use the DualSense": Core listens while A stays down, or (a tap) for a few seconds, A ending it sooner. */
function talkWithA() {
  const since = performance.now();
  let mode: "deciding" | "hold" | "window" = "deciding";
  listen("a", () => {
    if (stopAsked) return false;
    const elapsed = performance.now() - since;
    const down = buttonDown("a");
    if (mode === "deciding") {
      if (elapsed < 400) return true;
      mode = down ? "hold" : "window";
    }
    return mode === "hold" ? down : elapsed < A_WINDOW_MS;
  });
}

function unmuteAndTalk() {
  void toggleMicMute().then((status) => {
    if (!status || status.muted) { done("", t("The mic wouldn't unmute, sir."), null); return; }
    log("[core:voice] unmuted from the panel, listening");
    talkWithA();
  });
}

function switchMicAndTalk(id: string) {
  void chooseMicDevice(id).then((ok) => {
    if (!ok) { done("", t("That mic wouldn't switch, sir."), null); return; }
    log("[core:voice] switched to another mic from the panel, listening");
    // Windows takes a moment to make it the default.
    window.setTimeout(talkWithA, 250);
  });
}

/** 2.5.0: Select for Jarvis let go because another button joined (selectTalk.ts): close the panel, nothing is asked. */
export function cancelTalking() {
  close();
}

function close(keepVoice = false) {
  if (useTalk.getState().follow) endFollow(true);
  asked++;
  listenRun++;
  if (!keepVoice) stopSpeaking();
  window.clearTimeout(stillTimer);
  window.clearTimeout(hideTimer);
  window.clearTimeout(pendingTimer);
  window.clearTimeout(watchdog);
  window.clearInterval(releaseWatch);
  unwatchVoice?.();
  unwatchVoice = undefined;
  cancelListening();
  useTalk.setState({ phase: "idle", pending: undefined, follow: null, choices: undefined, picked: null });
}

function chooseCard(download: boolean) {
  if (download) {
    void downloadVoiceModel("card").then((started) => {
      done("", started ? t("Downloading now. Until it's done, I listen the usual way.") : t("The download didn't start, sir. Settings › Audio can try again."), null);
    });
    return;
  }
  void setEternal({ voiceCardLater: true });
  log("[core:voice] first-time card: not now");
  close();
}

// ——— The panel ———

function MicIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M6 11a6 6 0 0 0 12 0M12 17v4" />
  </svg>;
}

function MicPill({ name }: { name: string | null | undefined }) {
  if (!name) return null;
  return <span className="core-voice-pill core-voice-mic"><MicIcon />{shortMicName(name)}</span>;
}

/** The live level: bars that move only with his voice (the ears part's `level`, about 15 times a second). */
function LevelBars() {
  const level = useVoice((state) => extras(state).level);
  const history = useRef<number[]>([]);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (typeof level !== "number") return;
    history.current = [...history.current, level].slice(-34);
    redraw((n) => n + 1);
  }, [level]);
  if (typeof level !== "number" && !history.current.length) return null;
  return <span className="core-voice-bars" aria-hidden="true">
    {levelBars(history.current).map((value, index) => <i key={index} style={fillStyle(0.15 + 0.85 * value)} />)}
  </span>;
}

function FirstTimeCard({ focus }: { focus: 0 | 1 }) {
  const sizeMb = useVoiceModel((state) => state.model?.sizeMb || 490);
  return <div className="core-voice-card">
    <div className="core-voice-card-top">
      <JarvisCore size="5.25rem" expression="rest" />
      <div>
        <div className="core-voice-card-title">{t("Let Jarvis hear you")}</div>
        <div className="core-voice-card-sub">{t("Listening happens on this PC")}</div>
      </div>
    </div>
    <div className="core-voice-card-size">{t(cardSizeLine(sizeMb))}</div>
    <div className="core-voice-card-buttons">
      <span className={`core-voice-card-button${focus === 0 ? " is-focused" : ""}`}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>
        {t("Download")}
      </span>
      <span className={`core-voice-card-button${focus === 1 ? " is-focused" : ""}`}>{t("Not now")}</span>
    </div>
    <div className="core-voice-hints">
      <span><Glyph b="a" />{t("Select")}</span>
      <span><Glyph b="b" />{t("Back")}</span>
    </div>
  </div>;
}

/** 3.2.0 (M32Natural, M32Motion "He asks, you answer"): the ring round his mark that empties over the four seconds, as two half
 *  rings turning away (transform only), and bursts the moment he answers. With animations off it fades instead. */
function FollowRing({ follow }: { follow: Follow }) {
  return <span key={follow.at ?? 0} className={`core-voice-ring${follow.at ? " is-running" : ""}${follow.burst ? " is-burst" : ""}`} aria-hidden="true">
    <svg className="core-voice-ring-track" viewBox="0 0 120 120"><circle cx="60" cy="60" r="55" /></svg>
    <span className="core-voice-ring-half is-right"><i><svg viewBox="0 0 120 120"><path d="M60 5a55 55 0 0 1 0 110" /></svg></i></span>
    <span className="core-voice-ring-half is-left"><i><svg viewBox="0 0 120 120"><path d="M60 115a55 55 0 0 1 0 -110" /></svg></i></span>
  </span>;
}

/** 3.2.0 (M32Natural, M32Motion "Three close matches"): up to three cards, dealt one, two, three; the picked one steps forward. */
function ChoiceCards({ talk }: { talk: Talk }) {
  const choices = talk.choices ?? [];
  const picked = talk.picked ?? null;
  return <div className={`core-voice-choices${picked != null ? " is-picked" : ""}`} style={{ "--core-count": choices.length } as CSSProperties}>
    {choices.map((choice, index) => <div key={choice.id}
      className={`core-voice-choice${index === (talk.pick ?? 0) && picked == null ? " is-focused" : ""}${picked === index ? " is-chosen" : ""}`}
      style={{ "--core-i": index, "--core-shift": (choices.length - 1) / 2 - index } as CSSProperties}>
      <span className="core-voice-choice-art">{choice.art ? <img src={choice.art} alt="" draggable={false} /> : null}</span>
      <span className="core-voice-choice-num">{index + 1}</span>
      <span className="core-voice-choice-text"><b>{choice.name}</b><small>{choice.sub}</small></span>
    </div>)}
  </div>;
}

export function VoicePanel() {
  const talk = useTalk();
  const words = useVoice((state) => state.words);
  const voicePhase = useVoice((state) => extras(state).phase);
  const voiceMic = useVoice((state) => extras(state).mic);
  const defaultMic = useMic((state) => state.device);
  const speaking = useJarvisSpeaking((state) => state.speaking);
  const reduced = useReducedMotionSetting();
  const handPad = useHandPad((state) => state.kind); // Core 3.1.0 (X2)
  const shown = talk.phase !== "idle";
  useEffect(() => () => window.clearTimeout(hideTimer), []);
  // Core's own ears: read once a little after start (the card and Settings › Audio's row need it).
  useEffect(() => { const timer = window.setTimeout(() => void refreshVoiceModel(), 4000); return () => window.clearTimeout(timer); }, []);
  // While he speaks the panel stays; it goes a few seconds after he's done (voice.ts resolves, answer() hides).
  useEffect(() => { if (speaking) window.clearTimeout(hideTimer); }, [speaking]);
  useInput((action, repeat, _phase, origin) => {
    if (repeat) return "silent";
    const meaning = meaningOf(action, "tap", "item");
    const phase = talk.phase;
    // Core 3.4.0: over a game (Core not in front) no card takes A or B, whatever it asks: those presses are the game's.
    if (typeof document !== "undefined" && !document.hasFocus()) return false;
    if (phase === "firstTime") {
      if (action === "left" || action === "right") { useTalk.setState({ focus: action === "left" ? 0 : 1 }); return; }
      if (meaning === "select") { chooseCard(talk.focus !== 1); return; }
      if (meaning === "back") { chooseCard(false); return; }
      return "silent";
    }
    // 3.2.0: over a game, A and B belong to the game: a follow-up is answered out loud there (Core isn't in front).
    if ((talk.follow || phase === "choose") && typeof document !== "undefined" && !document.hasFocus()) return false;
    if (phase === "choose") {
      const count = talk.choices?.length ?? 0;
      if (talk.picked != null) return "silent";
      if ((action === "left" || action === "right") && count) {
        useTalk.setState({ pick: Math.max(0, Math.min(count - 1, (talk.pick ?? 0) + (action === "left" ? -1 : 1))) });
        return;
      }
      if (meaning === "select") { log(`[core:voice] close matches: card ${(talk.pick ?? 0) + 1} picked (A)`); pickChoice(talk.pick ?? 0); return; }
      if (meaning === "back") { log("[core:voice] close matches: none of these (B)"); declined(); return; }
      if (meaning === "search") { pressOrHold(action, origin, { tap: () => close(), hold: () => { close(); startTalking(); } }); return "silent"; }
      return "silent";
    }
    if (talk.follow && phase === "answer") {
      // Home asked: A says yes (the word goes to home), B says no.
      if (meaning === "select") { endFollow(true); log("[core:voice] follow-up: yes (A)"); answer("yes", true); return; }
      if (meaning === "back") { log("[core:voice] follow-up: no (B)"); declined(); return; }
    }
    if (meaning === "back" && talk.phase === "command" && talk.pending?.kind === "switch") { log("[core:voice] follow-up: no (B)"); declined(); return; }
    if (meaning === "back") {
      if (phase === "command" && talk.pending) log("[core:voice] command cancelled with B");
      close();
      return;
    }
    if (phase === "listening") {
      // A tap of A after "Unmute and talk": a second A finishes.
      if (meaning === "select" && talk.source === "a") stopAsked = true;
      return "silent";
    }
    if (phase === "thinking") return "silent";
    // Y: a tap closes, a hold asks again (hold Y is Jarvis everywhere).
    if (meaning === "search") {
      pressOrHold(action, origin, { tap: () => close(), hold: () => { close(); startTalking(); } });
      return "silent";
    }
    if (phase === "muted") {
      if (meaning === "select") { unmuteAndTalk(); return; }
      return false;
    }
    if (phase === "trouble") {
      if (meaning === "select") { if (talk.other) switchMicAndTalk(talk.other.id); else close(); return; }
      if (meaning === "options") { close(); openAsterSettings("audio", "system-microphone-volume"); return; }
      return false;
    }
    if (phase === "command") {
      if (meaning === "select") { if (talk.pending?.kind === "close") log("[core:voice] close confirmed with A"); runPending(); return; }
      return false;
    }
    if (meaning === "select" && phase === "answer" && (talk.guard || talk.from === "none" || (talk.from === "pc" && !talk.game))) { close(); return; }
    if (meaning === "select" && phase === "answer") {
      const { game, words: said } = talk;
      close();
      if (game) openGameDetails(game);
      else useStore.setState({ overlay: "search", resumeSearch: false });
      if (!game && said) window.setTimeout(() => window.dispatchEvent(new CustomEvent("core-search-words", { detail: said })), 60);
      return;
    }
    return false;
  }, Layer.overlay + 6, shown);

  const listening = talk.phase === "listening";
  const phase = shownPhase(voicePhase, talk.started);
  const line = listeningLine(phase, words);
  const answered = talk.phase === "answer" || talk.phase === "command";
  const fromHome = talk.from === "home"; // a guard line (locks, the garage, the alarm) is Core's own
  const pill = listening ? <MicPill name={voiceMic ?? defaultMic} />
    : talk.phase === "muted" ? <span className="core-voice-pill is-muted"><MicOffIcon />{t("Mic muted")}</span>
    : talk.phase === "trouble" ? <MicPill name={talk.mic} />
    : talk.from === "none" ? null
    : fromHome ? <span className="core-voice-pill is-home"><i aria-hidden="true" />{talk.phase === "thinking" ? t("Asking home") : t("Home is answering")}</span>
    : talk.phase === "choose" ? <span className="core-voice-pill"><i aria-hidden="true" />{t("On this PC")}</span>
    : talk.from === "tv" || talk.from === "guard" || talk.from === "pc" ? <span className="core-voice-pill"><i aria-hidden="true" />{t("Answering here")}</span> : null;
  const dim = talk.phase === "muted" || talk.phase === "trouble";
  const expression = listening ? (phase === "preparing" ? "thinking" : "listening") : talk.follow?.at ? "listening" : talk.phase === "thinking" ? "thinking"
    : dim ? "rest" : speaking || !answered ? "speaking" : "rest";
  const head = listening ? t(listeningHead(phase, talk.source, selectName(handPad))) : talk.words ? `${t("You")} · “${talk.words}”` : "Jarvis";
  const action = talk.phase === "command" ? (talk.pending?.kind === "close" ? t("Close") : talk.pending?.kind === "switch" ? t("Yes") : t("Open now"))
    : !answered ? null : talk.guard || talk.from === "none" ? null : talk.from === "pc" && !talk.game ? null
    : talk.game ? t("Open {name}", { name: talk.game.name }) : t("Search");
  return <AnimatePresence>{shown && <motion.div key="core-voice" className={`core-voice core-surface-glass${reduced ? " is-still" : ""}${talk.phase === "firstTime" ? " is-card" : ""}`}
    role="status" aria-live="polite" data-phase={talk.phase} data-listening={listening ? phase : undefined}
    initial={reduced ? { opacity: 0 } : { opacity: 0, y: "-1rem" }} animate={{ opacity: 1, y: 0 }} exit={reduced ? { opacity: 0 } : { opacity: 0, y: "-.75rem" }}
    transition={{ duration: reduced ? SEC.fast : SEC.base, ease: CURVE.std }}>
    {talk.phase === "firstTime" ? <FirstTimeCard focus={talk.focus ?? 0} /> : <>
      <div className="core-voice-head">
        <span className="core-voice-said">{head}</span>
        {pill}
      </div>
      <div className="core-voice-body">
        <span className="core-voice-mark">
          <JarvisCore size="5.375rem" expression={expression} className={dim ? "is-dim" : undefined} />
          {talk.follow && <FollowRing follow={talk.follow} />}
        </span>
        {/* The bubble comes out of Jarvis's mark: its tail points at him, never at the Core logo. */}
        <div className="core-voice-bubble">
          <i className="core-voice-tail" aria-hidden="true" />
          {listening
            ? <span className={`core-voice-line${line.waiting ? " is-waiting" : ""}`}>{t(line.text)}</span>
            : <span className={`core-voice-line${talk.phase === "thinking" ? " is-waiting" : ""}${talk.answer.length > 140 ? " is-long" : ""}`}>{talk.answer}</span>}
          {listening && phase === "listening" && <LevelBars />}
          {!listening && talk.note && <span className="core-voice-note">{talk.note}</span>}
          {talk.follow && talk.phase !== "choose" && <span className="core-voice-note is-follow">{t("Just answer. No button.")}</span>}
        </div>
      </div>
      {talk.phase === "muted" && <div className="core-voice-hints">
        <span><Glyph b="a" />{t("Unmute and talk")}</span>
        <span><Glyph b="b" />{t("Close")}</span>
      </div>}
      {talk.phase === "trouble" && <div className="core-voice-hints">
        {talk.other && <span><Glyph b="a" />{talk.other.label}</span>}
        <span><Glyph b="x" />{t("Mic settings")}</span>
        <span><Glyph b="b" />{t("Close")}</span>
      </div>}
      {talk.phase === "choose" && <ChoiceCards talk={talk} />}
      {talk.phase === "choose" && <div className="core-voice-hints">
        <span><Glyph b="a" />{t("Open")}</span>
        <span><Glyph b="b" />{t("None of these")}</span>
      </div>}
      {answered && talk.follow && talk.phase === "answer" ? <div className="core-voice-hints">
        <span><Glyph b="a" />{t("Yes")}</span>
        <span><Glyph b="b" />{t("No")}</span>
      </div> : answered && <div className="core-voice-hints">
        {action && <span><Glyph b="a" />{action}</span>}
        <span><span className="core-voice-key">{t("Hold")} <Glyph b="y" /></span>{t("Ask again")}</span>
        <span><Glyph b="b" />{talk.pending?.kind === "switch" ? t("No") : talk.phase === "command" ? t("Cancel") : t("Close")}</span>
      </div>}
      <PartyLine />{/* Core 3.2.0 (M32Party) */}
    </>}
  </motion.div>}</AnimatePresence>;
}
