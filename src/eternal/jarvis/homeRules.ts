// Core 2.2.0, Jarvis at home (owner's call 21 Dec: "Yes, one brain at home"): the pure rules, kept apart so they can be
// tested on their own (homeRules.test.mjs). home.ts asks Home Assistant; this file decides which assistant answers,
// which words never leave the TV, and what happens when home doesn't answer in time. Plain TypeScript with only
// erasable types and no imports. The same security rule is kept in Rust (home_assistant.rs `security_ask`), so the
// one command that reaches Home Assistant's conversation API refuses those words too.

export type HaAgent = { id: string; name: string };
export type HaPipeline = { id: string; name: string; agent: string | null };
export type HaAssistants = { agents: HaAgent[]; pipelines: HaPipeline[]; preferred: string | null };
/** found: an assistant named Jarvis. default: none is, so the house's preferred assistant (its default pipeline). */
export type JarvisPick = { id: string; name: string; how: "found" | "default" };

const exact = (name: string) => name.trim().toLowerCase() === "jarvis";
const loose = (name: string) => /\bjarvis\b/i.test(name);

/** Home Assistant's own (non-AI) assistant: it matches sentences to intents, so Core sends it the words alone. */
export function isBuiltInAgent(id: string | null | undefined): boolean {
  return !id || id === "homeassistant" || id === "conversation.home_assistant";
}

/**
 * Which assistant answers: the conversation agent named Jarvis (case doesn't matter), else an Assist pipeline named
 * Jarvis (its conversation agent), else one whose name has the word Jarvis in it ("Jarvis (home)"), else the house's
 * preferred pipeline's agent. Null when there's nothing to name: Core then sends no agent and Home Assistant's own
 * assistant answers.
 */
export function pickJarvis(list: HaAssistants | null | undefined): JarvisPick | null {
  if (!list) return null;
  const agents = (list.agents ?? []).filter((agent) => agent.id && agent.name);
  const pipelines = (list.pipelines ?? []).filter((pipeline) => pipeline.agent && pipeline.name);
  for (const test of [exact, loose]) {
    const agent = agents.find((entry) => test(entry.name));
    if (agent) return { id: agent.id, name: agent.name.trim(), how: "found" };
    const pipeline = pipelines.find((entry) => test(entry.name));
    if (pipeline) return { id: pipeline.agent!, name: pipeline.name.trim(), how: "found" };
  }
  const preferred = pipelines.find((entry) => entry.id === list.preferred);
  if (preferred) {
    const agent = agents.find((entry) => entry.id === preferred.agent);
    return { id: preferred.agent!, name: (agent?.name ?? preferred.name).trim(), how: "default" };
  }
  return null;
}

/** The choices for Settings › Home Assistant: every agent once, by name. */
export function assistantChoices(list: HaAssistants | null | undefined): HaAgent[] {
  const seen = new Set<string>();
  const out: HaAgent[] = [];
  for (const agent of list?.agents ?? []) {
    if (!agent.id || !agent.name || seen.has(agent.id)) continue;
    seen.add(agent.id);
    out.push({ id: agent.id, name: agent.name.trim() });
  }
  for (const pipeline of list?.pipelines ?? []) {
    if (!pipeline.agent || seen.has(pipeline.agent)) continue;
    seen.add(pipeline.agent);
    out.push({ id: pipeline.agent, name: pipeline.name.trim() });
  }
  return out.slice(0, 24);
}

// ——— Locks, the garage, the alarm: never by voice from the TV ———

const fold = (text: string) => ` ${text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
const has = (text: string, words: string[]) => words.some((word) => text.includes(` ${word} `));

const GARAGE = ["garage", "garages", "garage door", "carport"];
const ALARM = ["alarm", "alarms", "security", "alarm system", "security system", "alarmo"];
const ALARM_ACTS = ["arm", "arms", "armed", "arming", "disarm", "disarms", "disarmed", "disarming", "set", "turn", "switch", "activate",
  "deactivate", "enable", "disable", "silence", "off", "on", "stop", "start", "reset", "trigger", "is", "status"];
const ARM_TARGETS = ["house", "home", "system", "away", "night", "stay", "vacation", "everything", "perimeter", "zones", "zone"];
const DOORS = ["door", "doors", "front door", "back door", "side door", "deadbolt", "deadbolts", "smart lock", "smart locks",
  "the gate", "front gate", "driveway gate", "garden gate", "porch door", "patio door"];
const LOCK_ACTS = ["lock", "locks", "locked", "locking", "unlock", "unlocks", "unlocked", "unlocking", "open", "opens", "opened", "opening",
  "close", "closes", "closed", "closing", "shut", "secure", "bolt", "unbolt", "let"];
const LOCK_VERBS = ["lock", "unlock", "locked", "unlocked", "locking", "unlocking"];
const HOUSE = ["house", "home", "up", "the place", "the doors"];
const LOCK_NOUNS = ["locks", "the lock", "the locks", "door lock", "door locks"];
const LOCK_NOUN_ACTS = ["unlock", "unlocked", "locked", "open", "opened", "close", "closed", "shut", "secure", "check", "status", "are"];

/**
 * True when the words reach for a lock, a door, the garage or the alarm: Core doesn't send those to Home Assistant at
 * all (security actions are confirmed on the phone, never by voice). Errs on the side of not sending: "is the garage
 * open" stays on the TV too, while "how do I unlock the secret ending" is a game question and goes.
 */
export function securityAsk(words: string): boolean {
  const text = fold(words);
  if (text.trim().length === 0) return false;
  if (has(text, GARAGE)) return true;
  if (has(text, ALARM) && has(text, ALARM_ACTS)) return true;
  if (has(text, ["arm", "disarm"]) && has(text, ARM_TARGETS)) return true;
  if (has(text, DOORS) && has(text, LOCK_ACTS)) return true;
  if (has(text, LOCK_VERBS) && has(text, HOUSE)) return true;
  if (has(text, LOCK_NOUNS) && has(text, LOCK_NOUN_ACTS)) return true;
  return false;
}

/** What Jarvis says instead, calmly, never the same line twice in a row. */
export const SECURITY_LINES = [
  "Locks, the garage and the alarm are for your phone, sir. It will ask you to confirm there.",
  "That one goes through your phone, with a confirmation. I don't do doors from the sofa.",
  "Security stays on your phone, sir. Confirm it there and the house will follow.",
] as const;

export function securityLine(last: string | null, random = Math.random): string {
  const options = SECURITY_LINES.filter((line) => line !== last);
  return options[Math.floor(random() * options.length) % options.length];
}

// ——— Home, or the TV's own answer ———

/**
 * Why Core answered on its own (Core 2.3.0: said plainly, never silently): off = home isn't set up; slow = no answer
 * in time; error = home's assistant said it failed; down = home couldn't be reached; empty = home said nothing.
 */
export type Fallback = "off" | "slow" | "error" | "down" | "empty";
export type Answer = { text: string; from: "home" | "tv" | "guard"; why?: Fallback };
/** What asking home gives back: the answer, or why there isn't one (a plain null counts as "empty"). */
export type HomeReply = string | null | { fail: Exclude<Fallback, "off" | "slow"> };

/** How long home gets before Core answers on its own (2.3.0: an AI agent at home often needs more than 8 s). */
export const HOME_WAIT_MS = 30_000;
/** After this long the thinking line changes, so a long wait doesn't look stuck. */
export const STILL_THINKING_MS = 8_000;

/**
 * Asks home, with a time limit. Whatever goes wrong (not set up, no answer in time, an error, an empty reply), the
 * TV's own reply stands in, and `why` says what went wrong so the panel can say the answer is Core's own.
 */
export async function askWithFallback(
  ask: (() => Promise<HomeReply>) | null,
  local: () => string,
  timeoutMs: number,
): Promise<Answer> {
  if (!ask) return { text: local(), from: "tv", why: "off" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((done) => { timer = setTimeout(() => done("late"), timeoutMs); });
  try {
    const reply = await Promise.race([ask().catch((): HomeReply => ({ fail: "down" })), late]);
    if (reply === "late") return { text: local(), from: "tv", why: "slow" };
    if (reply && typeof reply === "object") return { text: local(), from: "tv", why: reply.fail };
    const clean = typeof reply === "string" ? reply.trim() : "";
    return clean ? { text: clean, from: "home" } : { text: local(), from: "tv", why: "empty" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The second thinking line, once home has taken a while: calm, never the same twice in a row. */
export const STILL_THINKING_LINES = [
  "Still thinking, sir. The house is working on it.",
  "Home is taking its time. Bear with me.",
  "Still on it, sir.",
] as const;

/** One plain sentence under an answer that came from Core instead of home, by reason. None when home isn't set up. */
export const FALLBACK_LINES: Record<Exclude<Fallback, "off">, readonly string[]> = {
  slow: ["Home didn't answer in 30 seconds, so this is Core's own answer.", "Home took too long. This one is Core's own answer."],
  error: ["Home's assistant hit an error, so this is Core's own answer.", "Home couldn't answer that. This one is Core's own."],
  down: ["Home couldn't be reached, so this is Core's own answer.", "No word from home. This one is Core's own answer."],
  empty: ["Home said nothing back, so this is Core's own answer.", "Home answered with nothing. This one is Core's own."],
};

/** A line from `lines` that isn't `last`. */
export function freshLine(lines: readonly string[], last: string | null, random = Math.random): string {
  const options = lines.length > 1 ? lines.filter((line) => line !== last) : lines;
  return options[Math.floor(random() * options.length) % options.length];
}

/** What the panel says about where an answer came from: null for home's own answers, a guard line or no home set up. */
export function fallbackLine(answer: Answer, last: string | null = null, random = Math.random): string | null {
  if (answer.from !== "tv" || !answer.why || answer.why === "off") return null;
  return freshLine(FALLBACK_LINES[answer.why], last, random);
}

/** The short screen context sent with the words: what's on screen and playing, nothing personal. */
export type ScreenContext = { page?: string | null; playing?: string | null; suspended?: string[]; player?: string | null };

export function contextLine(context: ScreenContext): string {
  const clip = (text: string, length: number) => text.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, length);
  const parts: string[] = [];
  if (context.page) parts.push(`page: ${clip(context.page, 40)}`);
  if (context.playing) parts.push(`playing: ${clip(context.playing, 80)}`);
  const suspended = (context.suspended ?? []).filter(Boolean).slice(0, 3).map((name) => clip(name, 60));
  if (suspended.length) parts.push(`suspended: ${suspended.join(", ")}`);
  if (context.player) parts.push(`player: ${clip(context.player, 100)}`);
  return parts.join("; ").slice(0, 380);
}
