import { securityAsk } from "../jarvis/homeRules.ts";

// Core 2.5.0, voice item 6 ("Say it and Core does it", his "Add all eight", 22 Dec): before Jarvis asks home, the words are
// matched here, on the PC. "Open Persona three", "pause", "next song", "volume thirty", "search for Hades", "mute me" and a
// few Settings pages are done by Core itself; anything else goes to home as before. Pure (erasable types only; its one
// import, homeRules.ts, is pure too) so commands.test.mjs runs it with node. The panel (controls/VoicePanel.tsx) runs what this returns; closing a game only
// ever asks (A confirms), and locks, doors, the garage and the alarm are refused here as at home (homeRules.ts).
//
// Number words and digits match both ways ("three" = "3", "twenty one" = "21", "twenty seventy seven" = "2077"), and so do
// Roman numerals ("Final Fantasy VII" = "final fantasy seven"). Nothing here keeps or logs the words.

export type LibraryEntry = { id: string; name: string; installed?: boolean; lastPlayed?: number | null; app?: boolean;
  /** 3.2.0: minutes played, so the one he plays most comes first among close matches. */
  playtime?: number };
export type Library = {
  /** Every game and app he can open (hidden ones left out by the caller). */
  games: LibraryEntry[];
  /** Quick Resume's suspended games. */
  suspended?: { id: string; title: string }[];
  /** Running games, oldest first (the last is the one in front). */
  running?: string[];
  /** Core 4.0.0 (M40Guide): a guide is open on the monitor, so "where's…" questions are looked up in it, on the PC. */
  guideOpen?: boolean;
};

/** Settings pages a voice can open (Aster's categories, plus Core's Controllers). */
export type SettingsPage = "appearance" | "library" | "emulation" | "accounts" | "music" | "audio" | "video" | "system" | "controllers";

export type Command =
  | { kind: "openGame"; id: string; name: string; app: boolean }
  | { kind: "resumeGame"; id: string; name: string }
  | { kind: "closeGame"; id: string | null; name: string | null }
  | { kind: "music"; action: "play" | "pause" | "next" | "previous" }
  | { kind: "volume"; level: number | null; step: number }
  | { kind: "mic"; mute: boolean }
  | { kind: "screenshot" }
  | { kind: "search"; words: string }
  | { kind: "settings"; page: SettingsPage | null; label: string }
  /** 3.2.0 (M32Natural): not sure of the name: up to three close matches, the one he plays most first. */
  | { kind: "chooseGame"; options: LibraryEntry[] }
  /** 3.3.0 (R3, Tour32Screens): the TV and the monitor without a remote ("turn the TV on", "TV volume 20", "monitor off"). */
  | { kind: "screens"; target: "tv" | "monitor"; action: "on" | "off" | "screenOff" | "mute" | "unmute" | "volume"; level?: number }
  /** Locks, doors, the garage, the alarm: never by voice; the guard line says the phone handles those. */
  | { kind: "refused" }
  /** 4.0.0 (M40Guide): find something in the guide open on the monitor ("where's the second key?"), or take "Jump to this part?". */
  | { kind: "guide"; action: "find" | "jump"; words: string }
  /** Core 4.0.0 (drawing 44): "open apps": Apps left Orbit, Jarvis still opens it. */
  | { kind: "page"; page: "apps" };

/** What the log says for each kind (the kind, never the words): "[core:voice] command: open game (matched on the PC)". */
export const COMMAND_LABELS: Record<Command["kind"], string> = {
  openGame: "open game", resumeGame: "resume game", closeGame: "close game (asks first)", music: "music", volume: "volume",
  mic: "mic", screenshot: "screenshot", search: "search", settings: "settings page", refused: "refused (security)",
  chooseGame: "three close matches", screens: "tv or monitor", guide: "the open guide",
  page: "open a page",
};

// ——— Words into a plain form ———

const UNITS: Record<string, number> = { zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS: Record<string, number> = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ROMAN: Record<string, number> = { ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, xi: 11, xii: 12, xiii: 13, xiv: 14,
  xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20 };

/** Lower case, no accents or apostrophes, "&" as "and", everything else that isn't a letter or digit a space. */
export function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[’'`´]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Word numbers (0 to 99, "hundred" after a unit) as digits, Roman numerals II to XX (and V) as digits; two spoken two-digit
 *  numbers in a row join ("twenty seventy seven" = "2077"). Digits already there stay. */
export function numberWords(tokens: string[]): string[] {
  const out: string[] = [];
  /** Indexes in `out` that came from spoken words (only those join into years). */
  const spoken = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i];
    let value: number | null = null;
    if (word in TENS) {
      value = TENS[word];
      const next = tokens[i + 1];
      if (next !== undefined && next in UNITS && UNITS[next] > 0) { value += UNITS[next]; i++; }
    } else if (word in TEENS) value = TEENS[word];
    else if (word in UNITS && word !== "oh") {
      value = UNITS[word];
      if (tokens[i + 1] === "hundred") { value *= 100; i++; }
    } else if (word in ROMAN) {
      out.push(String(ROMAN[word]));
      continue;
    }
    if (value === null) { out.push(word); continue; }
    const last = out.length - 1;
    if (value >= 10 && value <= 99 && spoken.has(last) && /^\d\d$/.test(out[last])) {
      out[last] = out[last] + String(value).padStart(2, "0");
      spoken.delete(last);
      continue;
    }
    out.push(String(value));
    spoken.add(out.length - 1);
  }
  return out;
}

const STOP = new Set(["the", "a", "an", "game", "please", "now", "for", "me", "up"]);

/** A title or a spoken name as tokens to compare: folded, numbers as digits, little words left out. */
export function nameTokens(text: string): string[] {
  return numberWords(fold(text).split(" ").filter(Boolean)).filter((token) => !STOP.has(token));
}

/** How well `spoken` names `title`: 0 (not at all) to 100 (the same). */
export function nameScore(spoken: string, title: string): number {
  const said = nameTokens(spoken), name = nameTokens(title);
  if (!said.length || !name.length) return 0;
  const a = said.join(" "), b = name.join(" ");
  if (a === b) return 100;
  const compactA = said.join(""), compactB = name.join("");
  if (compactA === compactB) return 95;
  // Every word of the title said (with a word or two more): "open persona 3 reload please".
  if (name.every((token) => said.includes(token)) && said.length <= name.length + 2) return 85 - (said.length - name.length);
  // What was said starts the title ("persona 3" for "Persona 3 Reload"), or is all in it in order.
  if (b.startsWith(a + " ") || compactB.startsWith(compactA)) return 60 + Math.round(25 * compactA.length / compactB.length);
  let at = 0;
  const inOrder = said.every((token) => { const found = name.indexOf(token, at); if (found < 0) return false; at = found + 1; return true; });
  // One short word alone ("open the") isn't a name.
  if (inOrder && (said.length > 1 || said[0].length >= 3))
    return 40 + Math.round(20 * said.length / name.length);
  // Spaces heard in other places ("spiderman remastered" in "Marvel's Spider-Man Remastered").
  if (compactA.length >= 5 && compactB.includes(compactA)) return 40 + Math.round(20 * compactA.length / compactB.length);
  return 0;
}

/** The best entry for a spoken name, or null. Ties go to installed, then the most recently played. */
export function findGame<T extends { id: string; name: string; installed?: boolean; lastPlayed?: number | null }>(spoken: string, list: T[]): T | null {
  let best: { entry: T; score: number } | null = null;
  for (const entry of list) {
    const score = nameScore(spoken, entry.name);
    if (score < 40) continue;
    if (!best || score > best.score || (score === best.score && rank(entry) > rank(best.entry))) best = { entry, score };
  }
  return best?.entry ?? null;
}
const rank = (entry: { installed?: boolean; lastPlayed?: number | null }) => (entry.installed ? 1e15 : 0) + (entry.lastPlayed ?? 0);

// ——— 3.2.0: a misheard name (M32Natural's three close matches) ———

/** Edits between two words (insert, delete, change one letter). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** How alike two words sound on paper, 0..1. Numbers only match themselves ("3" is never "5"). */
function wordLike(a: string, b: string): number {
  if (a === b) return 1;
  if (/^\d+$/.test(a) || /^\d+$/.test(b)) return 0;
  return Math.max(0, 1 - editDistance(a, b) / Math.max(a.length, b.length));
}

/**
 * How close a misheard name is to a title, 0..100, word by word ("amber reach" and "Ember Reach": 90). Every word said must
 * be a third like one of the title's, and at least half of them nearly the same, or it's no match at all.
 */
export function fuzzyScore(spoken: string, title: string): number {
  const said = nameTokens(spoken), name = nameTokens(title);
  if (!said.length || !name.length) return 0;
  let sum = 0;
  let near = 0;
  for (const word of said) {
    const best = Math.max(...name.map((other) => wordLike(word, other)));
    if (best < 0.34) return 0;
    if (best >= 0.75) near++;
    sum += best;
  }
  if (near * 2 < said.length) return 0;
  return Math.round(100 * sum / Math.max(said.length, name.length));
}

/** Below this, a title isn't a close match. */
const CLOSE_MATCH = 55;
/** A real match this far ahead of the next one opens without asking. */
const AHEAD = 12;

/**
 * The game a spoken name opens, or the close matches to choose from (up to `max`, the one he plays most first), or
 * neither. Sure means: the same name (95 and up), or a real match well ahead of every other close one.
 */
export function closeMatches<T extends LibraryEntry>(spoken: string, list: T[], max = 3): { sure: T | null; options: T[] } {
  const scored = list.map((entry) => {
    const real = nameScore(spoken, entry.name);
    return { entry, real, score: Math.max(real, fuzzyScore(spoken, entry.name)) };
  }).filter((item) => item.real >= 40 || item.score >= CLOSE_MATCH)
    .sort((a, b) => b.score - a.score || rank(b.entry) - rank(a.entry));
  if (!scored.length) return { sure: null, options: [] };
  const [top, next] = scored;
  if (top.real >= 95 || (top.real >= 40 && (!next || top.score - next.score >= AHEAD))) return { sure: top.entry, options: [] };
  const options = scored.slice(0, max).map((item) => item.entry)
    .sort((a, b) => (b.playtime ?? 0) - (a.playtime ?? 0) || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
  return { sure: null, options };
}

// ——— Locks, the garage, the alarm: the same rule home's words go through (homeRules.ts), so one list decides. ———

export function securityWords(words: string): boolean { return securityAsk(words); }

// ——— Settings pages ———

const PAGES: [RegExp, SettingsPage, string][] = [
  [/^(display|video|screen|hdr|picture|graphics)$/, "video", "display settings"],
  [/^(sound|audio|mic|microphone|speaker|speakers)$/, "audio", "sound settings"],
  [/^(controller|controllers|gamepad|pad)$/, "controllers", "controller settings"],
  [/^(appearance|theme|themes|look)$/, "appearance", "appearance settings"],
  [/^(account|accounts)$/, "accounts", "account settings"],
  [/^music$/, "music", "music settings"],
  [/^(system|update|updates)$/, "system", "system settings"],
  [/^library$/, "library", "library settings"],
  [/^(emulation|emulator|emulators)$/, "emulation", "emulation settings"],
];

function settingsPage(rest: string): Command | null {
  const match = /^(?:the |my )?(?:(.+?) )?settings(?: page)?$/.exec(rest);
  if (!match) return null;
  if (!match[1]) return { kind: "settings", page: null, label: "settings" };
  const found = PAGES.find(([test]) => test.test(match[1]));
  return found ? { kind: "settings", page: found[1], label: found[2] } : null;
}

// ——— Volume ———

function volumeLevel(rest: string): number | null {
  const tokens = numberWords(rest.split(" ").filter(Boolean)).filter((token) => !["to", "at", "percent", "the", "level", "of"].includes(token));
  if (tokens.length !== 1 || !/^\d{1,3}$/.test(tokens[0])) return null;
  const level = Number(tokens[0]);
  return level >= 0 && level <= 100 ? level : null;
}

// ——— The matcher ———

const OPEN = /^(?:please |jarvis )?(?:open|play|start|launch|run|boot up|load up|fire up)(?: up)? (.+)$/;
const RESUME = /^(?:please |jarvis )?(?:resume|switch to|go back to|back to|continue|swap to) (.+)$/;
const CLOSE = /^(?:please |jarvis )?(?:close|quit|exit|stop playing) (.+)$/;

/** What Core does with the words on its own, or null to ask home. */
export function matchCommand(words: string, library: Library): Command | null {
  const text = fold(words).replace(/^(?:hey |ok |okay )?jarvis /, "").replace(/ (?:please|thanks|thank you|for me|now)$/, "").trim();
  if (!text) return null;
  if (securityWords(text)) return { kind: "refused" };

  // 4.0.0 (M40Guide): the guide open on the monitor (only while one is open; nothing leaves the PC).
  const guide = library.guideOpen ? guideCommand(text) : null;
  if (guide) return guide;

  // Music.
  if (/^(?:pause|stop|pause it|stop it|pause the music|stop the music|pause the song|stop the song|pause music|stop music|mute the music)$/.test(text))
    return { kind: "music", action: "pause" };
  if (/^(?:play|resume|unpause|play the music|resume the music|play music|resume music|keep playing|unpause the music|play it)$/.test(text))
    return { kind: "music", action: "play" };
  if (/^(?:next|skip|next song|next track|skip song|skip this|skip it|skip this song|skip track|skip the song|play the next song|next one)$/.test(text))
    return { kind: "music", action: "next" };
  if (/^(?:previous|previous song|previous track|last song|last track|go back a song|back a song|play the last song|play the previous song)$/.test(text))
    return { kind: "music", action: "previous" };

  // 3.3.0 (R3): the TV and the monitor (before the plain volume words: "TV volume 20" is the TV's).
  const screens = screensCommand(text);
  if (screens) return screens;

  // Volume.
  if (/^(?:volume up|turn it up|turn the volume up|turn up the volume|louder|raise the volume|increase the volume)$/.test(text))
    return { kind: "volume", level: null, step: 10 };
  if (/^(?:volume down|turn it down|turn the volume down|turn down the volume|quieter|lower the volume|decrease the volume)$/.test(text))
    return { kind: "volume", level: null, step: -10 };
  const volume = /^(?:set (?:the )?)?volume (?:to |at )?(.+)$/.exec(text) ?? /^(?:turn|set) (?:the )?volume (?:to )?(.+)$/.exec(text);
  if (volume) {
    const level = volumeLevel(volume[1]);
    if (level !== null) return { kind: "volume", level, step: 0 };
  }

  // The mic.
  if (/^(?:mute me|mute my mic|mute the mic|mute my microphone|mute the microphone|mic off|microphone off)$/.test(text)) return { kind: "mic", mute: true };
  if (/^(?:unmute me|unmute my mic|unmute the mic|unmute my microphone|unmute the microphone|mic on|microphone on)$/.test(text)) return { kind: "mic", mute: false };

  // A screenshot.
  if (/^(?:take a screenshot|screenshot|take a screen shot|screen shot|capture this|take a picture|grab a screenshot|screenshot this|capture the screen)$/.test(text))
    return { kind: "screenshot" };

  // Search.
  const search = /^(?:search for|search|look up|search core for) (.+)$/.exec(text);
  if (search) return { kind: "search", words: search[1] };

  // Close a game: say it, then A confirms.
  const close = CLOSE.exec(text);
  if (close) {
    const target = close[1];
    const running = new Set(library.running ?? []);
    const live = [...library.games.filter((game) => running.has(game.id)),
      ...(library.suspended ?? []).map((game) => ({ id: game.id, name: game.title }))];
    if (/^(?:the |this |my )?(?:game|it|this)$/.test(target)) {
      const front = (library.running ?? []).at(-1) ?? null;
      const name = front ? library.games.find((game) => game.id === front)?.name ?? null : null;
      return { kind: "closeGame", id: front, name };
    }
    const found = findGame(target, live) ?? findGame(target, library.games.filter((game) => !game.app));
    if (found) return { kind: "closeGame", id: live.some((game) => game.id === found.id) ? found.id : null, name: found.name };
    return null;
  }

  // Quick Resume: switch to a suspended (or running) game.
  const resume = RESUME.exec(text);
  if (resume) {
    const target = resume[1];
    if (/^(?:the )?(?:music|song|songs|track)$/.test(target)) return { kind: "music", action: "play" };
    const waiting = [...(library.suspended ?? []).map((game) => ({ id: game.id, name: game.title })),
      ...library.games.filter((game) => (library.running ?? []).includes(game.id))];
    const found = findGame(target, waiting);
    if (found) return { kind: "resumeGame", id: found.id, name: found.name };
    const any = findGame(target, library.games);
    return any ? { kind: "openGame", id: any.id, name: any.name, app: !!any.app } : null;
  }

  // Open a game, an app or a Settings page.
  const open = OPEN.exec(text);
  if (open) {
    const target = open[1];
    const page = settingsPage(target);
    if (page) return page;
    if (/^(?:the |my )?(?:apps|applications|app page|apps page)$/.test(target)) return { kind: "page", page: "apps" }; // Core 4.0.0 (drawing 44)
    if (/^(?:the )?(?:music|song|songs)$/.test(target)) return { kind: "music", action: "play" };
    // 3.2.0: sure of the name, it opens; not sure, the close matches to pick from (never just the nearest).
    const { sure, options } = closeMatches(target, library.games);
    if (sure) return { kind: "openGame", id: sure.id, name: sure.name, app: !!sure.app };
    if (options.length) return { kind: "chooseGame", options };
    return null;
  }
  const page = /^(?:show|go to|take me to|show me) (.+)$/.exec(text);
  if (page) return settingsPage(page[1]);
  return null;
}

/** Whether a command acts at once (no countdown, no confirm) and keeps the panel for a short line. */
export function actsAtOnce(command: Command): boolean {
  return command.kind === "music" || command.kind === "volume" || command.kind === "mic";
}

/** How long Core waits before opening a game it was asked for (B cancels, A opens now). */
export const OPEN_AFTER_MS = 2000;

/** The volume a command asks for, from the level now (0 to 100). */
export function volumeAfter(command: Extract<Command, { kind: "volume" }>, now: number): number {
  const level = command.level ?? Math.round((Number.isFinite(now) ? now : 50) + command.step);
  return Math.max(0, Math.min(100, level));
}

/** 3.3.0 (R3, board Tour32Screens): "turn the TV on", "TV off", "TV screen off", "mute the TV", "TV volume 20", "monitor off". */
export function screensCommand(text: string): Command | null {
  const tv = "(?:the )?(?:tv|telly|television)";
  const monitor = "(?:the )?(?:monitor|second screen|lower screen|desk screen)";
  if (new RegExp(`^(?:turn ${tv} on|turn on ${tv}|${tv} on|wake ${tv}|wake up ${tv}|switch ${tv} on|switch on ${tv})$`).test(text)) return { kind: "screens", target: "tv", action: "on" };
  if (new RegExp(`^(?:turn ${tv} off|turn off ${tv}|${tv} off|switch ${tv} off|switch off ${tv})$`).test(text)) return { kind: "screens", target: "tv", action: "off" };
  if (new RegExp(`^(?:turn off ${tv} screen|turn ${tv} screen off|${tv} screen off)$`).test(text)) return { kind: "screens", target: "tv", action: "screenOff" };
  if (new RegExp(`^(?:mute ${tv}|${tv} mute)$`).test(text)) return { kind: "screens", target: "tv", action: "mute" };
  if (new RegExp(`^(?:unmute ${tv}|${tv} unmute)$`).test(text)) return { kind: "screens", target: "tv", action: "unmute" };
  const volume = new RegExp(`^(?:set )?${tv} volume (?:to |at )?(.+)$`).exec(text) ?? new RegExp(`^(?:set|turn) ${tv} volume (?:to )?(.+)$`).exec(text);
  if (volume) {
    const level = volumeLevel(volume[1]);
    if (level !== null) return { kind: "screens", target: "tv", action: "volume", level };
  }
  if (new RegExp(`^(?:turn ${monitor} off|turn off ${monitor}|${monitor} off|${monitor} sleep|put ${monitor} to sleep)$`).test(text)) return { kind: "screens", target: "monitor", action: "off" };
  if (new RegExp(`^(?:turn ${monitor} on|turn on ${monitor}|${monitor} on|wake ${monitor}|wake up ${monitor})$`).test(text)) return { kind: "screens", target: "monitor", action: "on" };
  return null;
}

/** 4.0.0 (M40Guide): "where's the second key?", "how do I get past the bell", "find the lantern in the guide", and "jump
 *  there" / "go there" for "Jump to this part?". Only asked while a guide is open on the monitor. */
export function guideCommand(text: string): Command | null {
  if (/^(?:yes )?(?:jump|go|take me) (?:there|to (?:it|that part|this part))$|^jump to this part$/.test(text)) return { kind: "guide", action: "jump", words: text };
  const find = /^(?:where s|wheres|where is|where are|where do i find|where can i find|how do i (?:find|get|reach|beat|open|get past)) (.+?)(?: in (?:the|this) guide)?$/.exec(text)
    ?? /^(?:find|look up) (.+) in (?:the|this) guide$/.exec(text)
    ?? /^(?:what does|what do) (?:the|this) guide say about (.+)$/.exec(text);
  if (!find) return null;
  return { kind: "guide", action: "find", words: find[1] };
}

