// Core 3.2.0 (board M32Natural, signed off 24 Dec): talking naturally. After a question of Jarvis's own, his mic stays open
// for four seconds with no button; a ring round his mark empties over those four seconds and bursts the moment he answers.
// "Yes" or A says yes, B says no, silence lets it go ("I'll leave it, sir."), never a yes. A plain answer (not a question)
// ends there, as before. Closing a game, buying, deleting and sending still need a press of A: a spoken yes never does them.
// When he's unsure of a word (a game's name), three close matches: "Say 'the first one', or pick it."
// Pure (no imports), so follow.test.mjs runs it with node. The panel (controls/VoicePanel.tsx) runs what this decides.

/** How long the mic stays open for him to start answering (Rust's voice.rs FOLLOW.wait_ms). */
export const FOLLOW_MS = 4000;
/** The picked card steps forward, then it opens (M32Motion: 0.5 s). */
export const PICK_MS = 500;

/** What a spoken yes may never do: those wait for a press of A. */
export type Needing = "close" | "buy" | "delete" | "send";
export const NEEDS_A: readonly Needing[] = ["close", "buy", "delete", "send"];
/** Whether a question about `kind` may take a spoken yes (and so keeps the mic open after it). */
export function spokenYesCan(kind: string): boolean { return !(NEEDS_A as readonly string[]).includes(kind); }

/**
 * Whether Jarvis's line asks something back. `asksBack`: home's assistant said it waits for an answer (Home Assistant's
 * continue_conversation). Otherwise the line itself: it ends in a question mark (closing quotes and brackets aside).
 */
export function asksBack(text: string, flag?: boolean): boolean {
  if (flag) return true;
  const clean = text.trim().replace(/[\s"'’”)\]»]+$/u, "");
  return clean.endsWith("?") || clean.endsWith("？");
}

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’'`]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const YES = /^(?:(?:oh |well |um |uh |ok |okay )?(?:yes|yeah|yep|yup|ya|sure|ok|okay|alright|all right|please|please do|do it|go ahead|go for it|go on|of course|absolutely|definitely|certainly|yes please|sure thing|sounds good|lets do it|lets go|why not|affirmative|open it|play it|start it|i do|correct|thats right|right)(?: (?:please|jarvis|sir|thanks|thank you|then|mate))*)$/;
const NO = /^(?:(?:oh |well |um |uh )?(?:no|nope|nah|no thanks|no thank you|not now|not right now|maybe later|later|dont|do not|never mind|nevermind|forget it|leave it|skip it|cancel|stop|negative|no way|not today|im good|i am good|pass)(?: (?:please|jarvis|sir|thanks|thank you|then|mate))*)$/;

/** A plain yes or no, or null for anything else (which goes on as a new request). */
export function yesNo(words: string): "yes" | "no" | null {
  const text = fold(words);
  if (!text) return null;
  if (YES.test(text)) return "yes";
  if (NO.test(text)) return "no";
  return null;
}

const ORDINALS: [RegExp, number][] = [
  [/\b(?:first|1st|one|number one|top|left|leftmost)\b/, 0],
  [/\b(?:second|2nd|two|number two|middle|centre|center)\b/, 1],
  [/\b(?:third|3rd|three|number three|right|rightmost)\b/, 2],
];

/** Which of `count` cards he means ("the first one", "number two", "the last one"), or null. */
export function ordinal(words: string, count: number): number | null {
  const text = fold(words);
  if (!text || count < 1) return null;
  // Only short replies: "open the first one" yes, a sentence that happens to hold "one" no.
  if (text.split(" ").length > 6) return null;
  if (/\b(?:last|final|last one|bottom)\b/.test(text)) return count - 1;
  // Core 3.4.0: third, then second, then first, since "the second one" holds "one" too; a card past the count is none.
  for (const [test, index] of [...ORDINALS].reverse()) if (test.test(text)) return index < count ? index : null;
  return null;
}

/** "None of these" in words. */
export function noneOfThese(words: string): boolean {
  return /^(?:none|none of (?:these|them|those)|neither|neither of (?:these|them|those)|not (?:these|those|them|any)|no|nope|wrong|never mind|nevermind|cancel)(?: (?:please|jarvis|sir|thanks))*$/.test(fold(words));
}

const LEAVE = ["I'll leave it, sir.", "Another time, then.", "I'll let that one go.", "As you were, sir."];
const DECLINED = ["Very well, sir.", "Right you are.", "As you wish.", "Understood."];

/** A line that isn't the one just said (never the same line over and over). */
export function freshFrom(lines: readonly string[], last: string | null, seed = Math.random()): string {
  const pool = lines.filter((line) => line !== last);
  return pool[Math.floor(seed * pool.length) % pool.length] ?? lines[0];
}
/** Silence after his question: he lets it go. */
export const leaveLine = (last: string | null, seed?: number) => freshFrom(LEAVE, last, seed);
/** "No", or B. */
export const declinedLine = (last: string | null, seed?: number) => freshFrom(DECLINED, last, seed);

/** How far the ring has emptied, 0 (full) to 1 (empty), `elapsed` ms after the mic opened. */
export function ringLeft(elapsed: number, ms = FOLLOW_MS): number {
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 1;
  return Math.max(0, 1 - elapsed / ms);
}

/** A close-match card's line under the name: when he last played it, or that it isn't installed. */
export function cardLine(entry: { installed?: boolean; lastPlayed?: number | null; app?: boolean }, now = Date.now()): string {
  if (!entry.app && entry.installed === false) return "Not installed";
  const at = entry.lastPlayed ?? 0;
  if (!at) return "Never played";
  const ms = at < 1e12 ? at * 1000 : at; // seconds or milliseconds
  const days = Math.floor((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days <= 0) return "Played today";
  if (days === 1) return "Played yesterday";
  if (days < 7) return `Played ${days} days ago`;
  if (days < 60) return `Played ${Math.round(days / 7)} weeks ago`;
  return "Played a while ago";
}
function startOfDay(ms: number) { const day = new Date(ms); day.setHours(0, 0, 0, 0); return day.getTime(); }
