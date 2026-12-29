// Core 3.2.0, ask from anywhere (board M32Anywhere): what Core does when Jarvis on his phone, or in the kitchen, asks it
// something through Home Assistant. system/homeAssistant.ts hears the `core_command` event (read against Rust's allowlist in
// home_assistant.rs) and hands it here; the decisions are pure in anywhereRules.ts.
//
// - One switch per kind in Settings › Home Assistant › What home may ask (WhatHomeMayAsk.tsx). A switched-off ask is
//   answered "switched off" and nothing else happens.
// - On the TV: one small notice under the clock, what happened and who asked, then it goes. No panel, no voice: he
//   answers where he asked.
// - Every ask gets an answer back through the same bridge: a `core_event` of type `reply` with the ask's id, the kind, a
//   short result and the line Jarvis says on the phone.
// - A game already running: the TV isn't touched; the answer is a question, and only a yes that comes back acts.
// - Logged: `[core:anywhere] <kind>: <result>`, never the game, the words or where he was.
import { isAdult } from "../adult/adult"; // Core 3.5.0 (drawing 61): the phone hears "a game", never an adult game's name
import { api } from "../../api";
import { notify } from "../../notifications";
import { gamesRunning, isGame, launch, launchFromDetails, openGameDetails, useStore } from "../../store";
import type { Game } from "../../types";
import { coreLog } from "../downloads/log";
import { canSuspend, resumeGame, suspendedGames, suspendGame } from "../resume/api";
import { core } from "../coreApi";
import { useCoreHold } from "../shell/hold";
import { eternalSettings } from "../settings";
import { PIP_COMMAND_EVENT, PIP_STATE_EVENT, type PipState } from "../media/pip";
import {
  answerFits, answerReply, askAllowed, DECLINED, fromLine, logLine, noticeFor, openReply, planOpen, refusedReply, STALE, SWITCHED_OFF,
  switchFor, UNKNOWN, volumeTarget, type HomeCommand, type OpenPlan, type Question, type Said,
} from "./anywhereRules";
import { claimSwitch, releaseSwitch } from "./switching";
import "./anywhere.css";

/** The notice drops in first; the game opens behind it this long after (M32Motion, "Asked from your phone": 0.4 s). */
const NOTICE_LEAD_MS = 400;
/** Long enough to read on a TV, then it goes (the board holds it three seconds). */
const NOTICE_MS = 3200;

let seed = Math.floor(Math.random() * 1000);
let question: Question | null = null;

// The picture in picture window's last state, so a pause from home knows whether a video plays there.
let pip: PipState = { active: false };
if (typeof window !== "undefined") {
  window.addEventListener(PIP_STATE_EVENT, (event) => {
    const detail = (event as CustomEvent<PipState>).detail;
    if (detail && typeof detail.active === "boolean") pip = detail;
  });
}

function log(kind: string, result: string) { coreLog("info", logLine(kind, result)); }

/** Core's answer, back through the bridge for Jarvis to say. Only when the bridge is set up; failures go to the log. */
async function reply(command: HomeCommand, kind: string, said: Said) {
  log(kind, said.result);
  const address = eternalSettings().haUrl.trim();
  if (!address) return;
  const data: Record<string, string> = { kind, result: said.result, text: said.text.slice(0, 280) };
  if (command.id) data.id = command.id;
  await core("ha_fire", { address, kind: "reply", data }).catch((error) =>
    coreLog("warn", `[core:anywhere] the reply didn't reach home: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200)));
}

/** The one notice under the clock: what happened, and who asked. */
function showNotice(text: string, command: HomeCommand) {
  notify(text, "info", "system", false, { brand: "phone", detail: fromLine(command.from), duration: NOTICE_MS });
}

const wait = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));

/** Answers one ask from home. */
export async function answerHome(command: HomeCommand): Promise<void> {
  seed += 1;
  const kind = command.action;
  if (kind === "refused") return reply(command, "refused", refusedReply());
  const key = switchFor(kind);
  if (!key) return reply(command, "unknown", UNKNOWN);
  if (!askAllowed(eternalSettings().haAllow, key)) return reply(command, kind, SWITCHED_OFF);
  try {
    switch (kind) {
      case "launch": case "resume": return await openOrResume(command, kind === "resume");
      case "answer": return await answer(command);
      case "media": return await media(command);
      case "volume": case "mute": return await volume(command);
      case "search": return await search(command);
      case "sleep": return await sleep(command);
    }
  } catch (error) {
    coreLog("warn", `[core:anywhere] ${kind}: failed (${error instanceof Error ? error.message : String(error)})`.slice(0, 200));
    return reply(command, kind, { result: "failed", text: "That didn't work this time, sir." });
  }
}

// ——— Opening and resuming games ———

function videoInFront(): string | null {
  if (!useCoreHold.getState().video || pip.active) return null;
  return "the film";
}

function openInput(command: HomeCommand, resume: boolean) {
  const state = useStore.getState();
  const running = [...gamesRunning(state)].sort((a, b) => a.startedAt - b.startedAt).map((entry) => {
    const verdict = canSuspend(entry.id);
    const game = state.games.find((item) => item.id === entry.id);
    return { id: entry.id, name: game && !isAdult(game) ? game.name : "The game", canSuspend: verdict.ok || verdict.reason === "Core is still checking this game." };
  });
  return {
    wanted: command.game ?? null, resume,
    games: state.games.filter((game) => !game.hidden && !isAdult(game)).map((game) => ({ id: game.id, name: game.name, installed: game.installed,
      lastPlayed: game.lastPlayed ?? null, app: !isGame(game) })),
    suspended: [...suspendedGames()].filter((game) => !isAdult(game.id)).sort((a, b) => b.suspendedAt - a.suspendedAt).map((game) => ({ id: game.id, title: game.title })),
    running, video: videoInFront(),
  };
}

async function openOrResume(command: HomeCommand, resume: boolean) {
  const plan = planOpen(openInput(command, resume));
  const said = openReply(plan, seed);
  if (plan.do === "ask" || plan.do === "askVideo") {
    question = { id: command.id ?? null, plan, at: Date.now() };
    return reply(command, resume ? "resume" : "launch", said);
  }
  if (plan.do === "open" || plan.do === "resume") {
    await reply(command, resume ? "resume" : "launch", said);
    return go(plan, command);
  }
  return reply(command, resume ? "resume" : "launch", said);
}

/** The notice first, then the game behind it. */
async function go(plan: { do: "open" | "resume"; id: string; name: string; app?: boolean }, command: HomeCommand) {
  showNotice(noticeFor(plan.do === "resume" ? "resume" : "open", plan.name), command);
  await wait(NOTICE_LEAD_MS);
  if (plan.do === "resume") { await resumeGame(plan.id); return; }
  const game = useStore.getState().games.find((entry) => entry.id === plan.id) as Game | undefined;
  if (!game) return;
  if (plan.app || !isGame(game)) { await launch(game); return; }
  openGameDetails(game);
  await launchFromDetails(game);
}

/** The answer to "Shall I suspend it first?". Only a yes that fits the question waiting acts; a no leaves everything. */
async function answer(command: HomeCommand) {
  const waiting = question;
  if (!answerFits(waiting, command.id, Date.now())) { question = null; return reply(command, "answer", STALE); }
  question = null;
  if (!command.yes) return reply(command, "answer", DECLINED);
  const plan = waiting!.plan as Extract<OpenPlan, { do: "ask" | "askVideo" }>;
  // 3.2.0 join: one switch at a time: the TV's voice panel may be saying yes to the same thing right now (switching.ts).
  if (!claimSwitch()) return reply(command, "answer", STALE);
  let settle = false;
  try {
    if (plan.do === "ask") {
      // Still the same game in front? Otherwise the question no longer holds.
      const front = [...gamesRunning(useStore.getState())].sort((a, b) => b.startedAt - a.startedAt)[0]?.id;
      if (front !== plan.running.id) return await reply(command, "answer", STALE);
      try {
        await suspendGame(plan.running.id);
      } catch {
        return await reply(command, "answer", { result: "busy", text: `${plan.running.name} wouldn't suspend, so I've left it running.` });
      }
    } else {
      await pauseVideo();
    }
    settle = true;
    await reply(command, "answer", answerReply(waiting!, seed));
    return await go(plan.resume ? { do: "resume", id: plan.id, name: plan.name } : { do: "open", id: plan.id, name: plan.name, app: plan.app }, command);
  } finally {
    releaseSwitch(settle);
  }
}

// ——— Play, pause and skip: films and episodes first, then music and podcasts ———

async function mpv() { return import("../../cinemaMpv"); }

async function pauseVideo() {
  if (pip.active && pip.playing) { window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd: "play-pause" } })); return; }
  if (useCoreHold.getState().video) await (await mpv()).setProperty("pause", true).catch(() => undefined);
}

async function media(command: HomeCommand) {
  const want = command.media ?? "toggle";
  // A film or episode in picture in picture.
  if (pip.active) {
    const playing = pip.playing !== false;
    if (want === "next" || want === "previous") {
      if (want === "next" && pip.hasNext) {
        window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd: "next" } }));
        showNotice(noticeFor("next"), command);
        return reply(command, "media", { result: "skipped", text: "Next episode, sir." });
      }
      return reply(command, "media", { result: "no next", text: want === "next" ? "There's no next episode, sir." : "I can only go forward from here, sir." });
    } else {
      const pause = want === "pause" || (want === "toggle" && playing);
      if (pause !== playing) return reply(command, "media", { result: pause ? "paused" : "playing", text: pause ? "It's already paused, sir." : "It's already playing, sir." });
      window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd: "play-pause" } }));
      showNotice(noticeFor(pause ? "pause" : "play", pip.title ?? ""), command);
      return reply(command, "media", { result: pause ? "paused" : "playing", text: pause ? `Paused${pip.title ? ` ${pip.title}` : ""}, sir.` : "Playing." });
    }
  }
  // A film or episode full screen in Core's player.
  if (useCoreHold.getState().video && (want === "play" || want === "pause" || want === "toggle")) {
    const player = await mpv();
    const paused = (await player.getText("pause")) === "yes";
    const pause = want === "pause" || (want === "toggle" && !paused);
    const title = (await player.getText("media-title"))?.slice(0, 80) ?? "";
    if (pause === paused) return reply(command, "media", { result: pause ? "paused" : "playing", text: pause ? "It's already paused, sir." : "It's already playing, sir." });
    await player.setProperty("pause", pause);
    showNotice(noticeFor(pause ? "pause" : "play", title), command);
    return reply(command, "media", { result: pause ? "paused" : "playing", text: pause ? (title ? `Paused ${title}.` : "Paused, sir.") : "Playing." });
  }
  if (useCoreHold.getState().video) return reply(command, "media", { result: "no next", text: "That one plays full screen, sir. Skip it on the TV." });
  // Music and podcasts: the one music engine (YouTube Music, his files, a podcast).
  const [{ player }, { playerHasSomething }] = await Promise.all([import("../music/player"), import("../music/playerEngine")]);
  if (!playerHasSomething()) return reply(command, "media", { result: "nothing playing", text: "Nothing's playing, sir." });
  if (want === "play") player.play();
  else if (want === "pause") player.pause();
  else if (want === "next") player.next();
  else if (want === "previous") player.previous();
  else player.toggle();
  const notice = want === "toggle" ? "play" : want as "play" | "pause" | "next" | "previous";
  if (want !== "toggle") showNotice(noticeFor(notice), command);
  else showNotice("Played or paused your music", command); // rare: Latveria asks for play or pause by name
  const text = want === "play" ? "Playing." : want === "pause" ? "Paused, sir." : want === "next" ? "Next one." : want === "previous" ? "Back one." : "Done.";
  return reply(command, "media", { result: want === "next" || want === "previous" ? "skipped" : want === "pause" ? "paused" : "playing", text });
}

// ——— Volume and mute ———

async function volume(command: HomeCommand) {
  const quick = await api.quickStatus().catch(() => null);
  if (command.action === "mute") {
    const mute = command.on !== false;
    // The mute key is a toggle: without knowing the state now, pressing it could do the opposite of what was asked.
    if (!quick || typeof quick.muted !== "boolean") return reply(command, "mute", { result: "failed", text: "I couldn't tell whether the sound is on, sir, so I've left it." });
    if (quick.muted === mute) return reply(command, "mute", { result: mute ? "muted" : "unmuted", text: mute ? "It's already muted, sir." : "The sound is already on, sir." });
    await core("shortcut_mute");
    showNotice(noticeFor(mute ? "mute" : "unmute"), command);
    return reply(command, "mute", { result: mute ? "muted" : "unmuted", text: mute ? "Muted, sir." : "Sound's back." });
  }
  const level = volumeTarget(command.level, command.step, quick?.volume ?? 50);
  if (level === null) return reply(command, "volume", UNKNOWN);
  await api.setVolume(level);
  showNotice(noticeFor("volume", "", level), command);
  return reply(command, "volume", { result: "set", text: `Volume ${level}.` });
}

// ——— Search: looks it up and leaves it on the TV ———

async function search(command: HomeCommand) {
  const words = (command.words ?? "").trim().slice(0, 120);
  if (!words) return reply(command, "search", UNKNOWN);
  const behindGame = gamesRunning(useStore.getState()).length > 0 && !!useCoreHold.getState().game;
  // Core's own search, as hold Y's "search for" does; over a game it waits behind it, and Core isn't brought forward.
  useStore.setState({ overlay: "search", resumeSearch: false });
  window.setTimeout(() => window.dispatchEvent(new CustomEvent("core-search-words", { detail: words })), 60);
  if (behindGame) return reply(command, "search", { result: "searched behind a game", text: "It's waiting in Core's search, sir. A game is in front." });
  showNotice(noticeFor("search", words.slice(0, 40)), command);
  return reply(command, "search", { result: "searched", text: `Looked up ${words}. It's on the TV.` });
}

// ——— Sleep with the house: never while a game runs ———

async function sleep(command: HomeCommand) {
  if (gamesRunning(useStore.getState()).length) {
    // The house's own sleep mode (an automation, nobody waiting for the reply) still gets the 1.4.0 line on the TV.
    if (!command.id) notify("The house went to sleep. I stayed up: a game is running.", "info", "system");
    return reply(command, "sleep", { result: "stayed up", text: "A game is running, so the PC stays up, sir." });
  }
  await reply(command, "sleep", { result: "sleeping", text: "Goodnight, sir. The PC is going to sleep." });
  const [{ haGoingToSleep }, { sleepPc }] = await Promise.all([import("../system/homeAssistant"), import("../controlCenter/power")]);
  await haGoingToSleep();
  await sleepPc();
}
