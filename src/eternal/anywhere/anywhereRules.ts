// Core 3.2.0, ask from anywhere (board M32Anywhere, his "Lock in and build", 24 Dec): the pure rules. Jarvis on his phone or
// in the kitchen asks Core through Home Assistant (home_assistant.rs reads the `core_command` event against its allowlist);
// anywhere.ts does what these rules decide. Plain TypeScript with only erasable types, so anywhereRules.test.mjs runs it
// with node. Its two imports are pure as well.
//
// - Each kind of ask sits behind one switch in Settings › Home Assistant › What home may ask, all on unless he turns one off.
// - Open a game while another runs: the TV isn't touched; Core answers with a question, and acts only on a yes that comes
//   back. Not installed: Core says so, nothing opens or downloads. A lock, the garage or the alarm: "That one needs your tap".
// - On the TV: one small notice under the clock ("Opening Neon Courier" · "Asked from your phone"), then it goes. Nothing
//   on the TV for a question, a refusal or something Core didn't do.
// - The log has the kind and the result only, never the game, the words or where he was.
import { securityAsk } from "../jarvis/homeRules.ts";
import { findGame } from "../voice/commands.ts";

/** The six switches, as drawn: open and resume games, play/pause/skip, volume and mute, search, movie mode, sleep. */
export type HomeAsk = "launch" | "media" | "volume" | "search" | "movie" | "sleep";
export const HOME_ASKS: HomeAsk[] = ["launch", "media", "volume", "search", "movie", "sleep"];

/** One ask as Rust passes it on (home_assistant.rs `Command`). */
export type HomeCommand = {
  action: string;
  game?: string | null;
  id?: string | null;
  from?: string | null;
  words?: string | null;
  level?: number | null;
  step?: number | null;
  on?: boolean | null;
  media?: string | null;
  yes?: boolean | null;
};

/** The switch an ask sits behind; null for refused, unknown and anything else no switch covers. Movie mode is what Core
 *  tells home (a video starting), not an ask. */
export function switchFor(action: string): HomeAsk | null {
  switch (action) {
    case "launch": case "resume": case "answer": return "launch";
    case "media": return "media";
    case "volume": case "mute": return "volume";
    case "search": return "search";
    case "sleep": return "sleep";
    default: return null;
  }
}

/** On unless he turned it off (a key an older save doesn't have reads as on, as drawn). */
export function askAllowed(allow: Partial<Record<HomeAsk, boolean>> | null | undefined, key: HomeAsk): boolean {
  return allow?.[key] !== false;
}

/** How many of the six are on, for the row that opens the page. */
export function asksOn(allow: Partial<Record<HomeAsk, boolean>> | null | undefined): number {
  return HOME_ASKS.filter((key) => askAllowed(allow, key)).length;
}

/** The notice's second line: "Asked from your phone", "Asked from the kitchen", or "Asked from home". */
export function fromLine(from: string | null | undefined): string {
  const place = (from ?? "").trim().toLowerCase();
  if (!place || place === "home" || place === "house") return "Asked from home";
  if (place === "phone" || place === "mobile" || place === "app") return "Asked from your phone";
  if (!/^[a-z ]{1,20}$/.test(place)) return "Asked from home";
  return `Asked from the ${place}`;
}

// ——— Opening and resuming ———

export type Entry = { id: string; name: string; installed?: boolean; lastPlayed?: number | null; app?: boolean };
export type Running = { id: string; name: string; canSuspend: boolean };
export type OpenInput = {
  /** The name he said; null with `resume` for "resume my game". */
  wanted: string | null;
  resume: boolean;
  games: Entry[];
  /** Quick Resume's suspended games, newest first. */
  suspended: { id: string; title: string }[];
  /** Running games, oldest first: the last is the one in front. */
  running: Running[];
  /** A film or episode playing full screen in Core (its title, or "the film"); null when none. */
  video: string | null;
};

export type OpenPlan =
  | { do: "open"; id: string; name: string; app: boolean }
  | { do: "resume"; id: string; name: string }
  | { do: "already"; name: string }
  | { do: "ask"; id: string; name: string; resume: boolean; app: boolean; running: { id: string; name: string } }
  | { do: "askVideo"; id: string; name: string; resume: boolean; app: boolean; video: string }
  | { do: "notInstalled"; name: string }
  | { do: "cantSuspend"; name: string; running: string }
  | { do: "notFound"; wanted: string }
  | { do: "nothingSuspended" }
  | { do: "refused" };

/** What opening a game means right now. The TV is touched only by "open" and "resume" (and by a yes to "ask"). */
export function planOpen(input: OpenInput): OpenPlan {
  const wanted = (input.wanted ?? "").trim();
  if (wanted && securityAsk(wanted)) return { do: "refused" };
  const front = input.running[input.running.length - 1];
  let target: { id: string; name: string; installed: boolean; app: boolean } | null = null;
  if (!wanted) {
    if (!input.resume) return { do: "notFound", wanted: "" };
    const newest = input.suspended.find((game) => game.id !== front?.id);
    if (!newest) return { do: "nothingSuspended" };
    target = { id: newest.id, name: newest.title, installed: true, app: false };
  } else {
    const suspendedHit = findGame(wanted, input.suspended.map((game) => ({ id: game.id, name: game.title, installed: true })));
    const hit = suspendedHit ?? findGame(wanted, input.games);
    if (!hit) return { do: "notFound", wanted };
    const entry = input.games.find((game) => game.id === hit.id);
    target = { id: hit.id, name: entry?.name ?? hit.name, installed: entry ? entry.installed !== false || !!entry.app : true, app: !!entry?.app };
  }
  if (front && front.id === target.id) return { do: "already", name: target.name };
  const suspended = input.suspended.some((game) => game.id === target.id);
  if (!suspended && !target.installed) return { do: "notInstalled", name: target.name };
  if (front) {
    if (!front.canSuspend) return { do: "cantSuspend", name: target.name, running: front.name };
    return { do: "ask", id: target.id, name: target.name, resume: suspended, app: target.app, running: { id: front.id, name: front.name } };
  }
  if (input.video) return { do: "askVideo", id: target.id, name: target.name, resume: suspended, app: target.app, video: input.video };
  return suspended ? { do: "resume", id: target.id, name: target.name } : { do: "open", id: target.id, name: target.name, app: target.app };
}

/** A question waits this long for his answer; after that a yes does nothing. */
export const QUESTION_MS = 2 * 60_000;

export type Question = { id: string | null; plan: Extract<OpenPlan, { do: "ask" | "askVideo" }>; at: number };

/** Whether an answer belongs to the question that waits: the same id (or none given), and not too late. */
export function answerFits(question: Question | null, answerId: string | null | undefined, now: number): boolean {
  if (!question || now - question.at > QUESTION_MS || now < question.at) return false;
  return !answerId || !question.id || answerId === question.id;
}

// ——— Volume ———

/** The level an ask sets, from the level now (0 to 100). */
export function volumeTarget(level: number | null | undefined, step: number | null | undefined, now: number): number | null {
  if (typeof level === "number" && Number.isFinite(level)) return Math.max(0, Math.min(100, Math.round(level)));
  if (typeof step === "number" && Number.isFinite(step) && step !== 0) {
    const from = Number.isFinite(now) ? now : 50;
    return Math.max(0, Math.min(100, Math.round(from + step)));
  }
  return null;
}

// ——— What Core says back (Jarvis says it on the phone) and what the TV shows ———

/** One of a few lines, turning with `seed`, so he never hears the same one over and over. */
export function vary(lines: string[], seed: number): string {
  return lines[Math.abs(Math.trunc(seed)) % lines.length];
}

const fill = (line: string, vars: Record<string, string | number>) => line.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? ""));

export type Said = { text: string; result: string };

/** Core's answer to an open or resume, by plan. */
export function openReply(plan: OpenPlan, seed: number): Said {
  switch (plan.do) {
    case "open": return { result: "opened", text: fill(vary(["Opening {name}.", "{name}, coming up.", "{name} is on its way to the TV."], seed), { name: plan.name }) };
    case "resume": return { result: "resumed", text: fill(vary(["Back to {name}.", "Resuming {name}.", "{name}, right where you left it."], seed), { name: plan.name }) };
    case "already": return { result: "already", text: fill(vary(["{name} is already on, sir.", "That's {name} on the TV now, sir."], seed), { name: plan.name }) };
    case "ask": return { result: "asked", text: fill("{running} is running. Shall I suspend it first?", { running: plan.running.name }) };
    case "askVideo": return { result: "asked", text: plan.resume
      ? fill("{name} is suspended. Resume it and stop {video}?", { name: plan.name, video: plan.video })
      : fill("{video} is playing. Stop it and open {name}?", { name: plan.name, video: plan.video }) };
    case "notInstalled": return { result: "not installed", text: fill(vary(["It isn't installed, sir, so I've left things as they are.",
      "{name} isn't installed on the PC, sir. Nothing's downloading."], seed), { name: plan.name }) };
    case "cantSuspend": return { result: "busy", text: fill("{running} can't be suspended, so I've left it running. Close it on the TV first.", { running: plan.running }) };
    case "notFound": return { result: "not found", text: plan.wanted
      ? fill(vary(["I can't find {wanted} on the PC, sir.", "Nothing called {wanted} on the PC, sir."], seed), { wanted: plan.wanted })
      : "Which one, sir?" };
    case "nothingSuspended": return { result: "nothing suspended", text: "Nothing is waiting in Quick Resume, sir." };
    case "refused": return refusedReply();
  }
}

/** A yes to the question: what Core does now, and says. */
export function answerReply(question: Question, seed: number): Said {
  const plan = question.plan;
  return plan.resume
    ? { result: "resumed", text: fill(vary(["Done. Back to {name}.", "Resuming {name}."], seed), { name: plan.name }) }
    : { result: "opened", text: fill(vary(["Done. Opening {name}.", "Opening {name}."], seed), { name: plan.name }) };
}

export const DECLINED: Said = { result: "declined", text: "Left as it is, sir." };
export const STALE: Said = { result: "stale", text: "That question has gone, sir. Ask me again." };
export function refusedReply(): Said { return { result: "refused", text: "That one needs your tap, sir. Locks, the garage and the alarm stay on your phone." }; }
export const SWITCHED_OFF: Said = { result: "off", text: "That one's switched off in Core's settings, sir." };
export const UNKNOWN: Said = { result: "unknown", text: "That isn't something I can do from home, sir." };

/** What the notice under the clock says for something Core did; null: nothing on the TV. */
export function noticeFor(kind: "open" | "resume" | "pause" | "play" | "next" | "previous" | "volume" | "mute" | "unmute" | "search" | "sleep",
  name = "", level = 0): string {
  switch (kind) {
    case "open": return name ? `Opening ${name}` : "Opening";
    case "resume": return name ? `Resuming ${name}` : "Resuming";
    case "pause": return name ? `Paused ${name}` : "Paused";
    case "play": return name ? `Playing ${name}` : "Playing";
    case "next": return "Skipped ahead";
    case "previous": return "Went back one";
    case "volume": return `Volume ${level}`;
    case "mute": return "Sound off";
    case "unmute": return "Sound back on";
    case "search": return name ? `Searching for ${name}` : "Searching";
    case "sleep": return "Going to sleep";
  }
}

/** One log line: `[core:anywhere] launch: opened`. Only words from Core's own fixed lists reach it, never his. */
const LOG_KINDS = new Set(["launch", "resume", "answer", "media", "volume", "mute", "search", "sleep", "refused", "unknown"]);
const LOG_RESULTS = new Set(["opened", "resumed", "already", "asked", "not installed", "busy", "not found", "nothing suspended", "refused",
  "declined", "stale", "off", "unknown", "paused", "playing", "skipped", "nothing playing", "set", "muted", "unmuted", "searched",
  "searched behind a game", "sleeping", "stayed up", "failed", "no next"]);
export function logLine(kind: string, result: string): string {
  return `[core:anywhere] ${LOG_KINDS.has(kind) ? kind : "other"}: ${LOG_RESULTS.has(result) ? result : "other"}`;
}
