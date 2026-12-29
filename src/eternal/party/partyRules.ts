// Core 3.2.0 (boards M32Party and M32Reply, signed off 24 Dec): the pure rules of Jarvis in a party. No imports, so node's test
// runner reads it as it is (partyRules.test.mjs).
//
// - Friends can't hear you: while he talks to Jarvis (the mic open, home thinking, Jarvis answering aloud) Discord mutes him,
//   and turns his friends down while the switch is on. When Jarvis is done, both come back exactly as they were: a mic that
//   was muted before stays muted, a level he changed meanwhile is left alone.
// - Each friend's own volume: set once in the Discord card, kept for that friend.
// - A spoken reply: "Tell Rhea …" or "Reply …" makes a draft for one conversation, never more. Nothing is sent until a press:
//   over a game Home then A (Home opens the Control Center on the reply), in Core A alone. B, silence or time never send.

// ——— Friends can't hear you ———

/** Whether Jarvis has him now: the mic is open, home is thinking, or Jarvis is speaking. */
export function jarvisBusy(state: { listening: boolean; phase: string; speaking: boolean }): boolean {
  return state.listening || state.phase === "listening" || state.phase === "thinking" || state.speaking;
}

/** After Jarvis is done, Core waits this long before giving the mic back (a follow-up question opens the mic again in time). */
export const SETTLE_MS = 900;
/** The longest friends stay quiet, whatever happens (a stuck panel, a lost event): then everything comes back. */
export const CAP_MS = 90_000;
/** The "Friends can hear you" card stays this long. */
export const BACK_MS = 2600;
/** Friends at or below this call volume aren't turned down further. */
export const TURN_DOWN_FLOOR = 15;
/** A crash marker older than this is dropped unused. */
export const MARKER_MS = 24 * 3600_000;

export type CallRead = {
  channelId: string | null; connecting?: boolean; muted?: boolean; deafened?: boolean; outputVolume?: number;
  inputDevice?: string; users: { id: string; name: string; avatar?: string; volume?: number; speaking?: boolean }[]; self?: { id: string };
};

/** Friends turned down for Jarvis: 30% of where he had them. */
export function turnedDown(level: number): number {
  return Math.max(0, Math.round(level * 0.3));
}

export type QuietPlan = {
  channel: string;
  /** Mute him in Discord (he wasn't muted, and his friends and Jarvis share one mic). */
  mute: boolean;
  /** Already muted or deafened when Jarvis started: it stays as it was. */
  alreadyMuted: boolean;
  /** Party on one mic, Jarvis on the other: nothing needs muting. */
  twoMics: boolean;
  /** The call's volume, from and to. */
  turnDown: { from: number; to: number } | null;
};

/** What to do as Jarvis starts. Null outside a call. */
export function quietPlan(read: CallRead | null | undefined, options: { turnDown: boolean; jarvisMic?: string | null }): QuietPlan | null {
  if (!read?.channelId || read.connecting) return null;
  const twoMics = separateMics(read.inputDevice, options.jarvisMic);
  const alreadyMuted = read.muted === true || read.deafened === true;
  const mute = !twoMics && read.muted === false && read.deafened !== true;
  const level = read.outputVolume;
  const turnDown = options.turnDown && read.deafened !== true && typeof level === "number" && Number.isFinite(level) && level > TURN_DOWN_FLOOR
    ? { from: Math.round(level), to: turnedDown(level) } : null;
  return { channel: read.channelId, mute, alreadyMuted, twoMics, turnDown };
}

/** Give the mic back only if Core took it and it's still taken. */
export function shouldUnmute(weMuted: boolean, now: { muted?: boolean; deafened?: boolean } | null | undefined): boolean {
  if (!weMuted) return false;
  if (!now) return true; // can't read: ask Discord anyway (its own step leaves an unmuted mic alone)
  return now.muted === true && now.deafened !== true;
}

/** Put the call's volume back only if it's still where Core put it (he may have changed it meanwhile). */
export function shouldRestoreVolume(applied: { from: number; to: number } | null | undefined, now: number | null | undefined): boolean {
  if (!applied) return false;
  if (typeof now !== "number" || !Number.isFinite(now)) return true; // can't read: never leave friends turned down
  return Math.abs(now - applied.to) <= 1;
}

/** What Core changed, kept on this PC until it's put back (a crash mid-talk is put right at the next start). */
export type PartyMarker = { channel: string; muted: boolean; volume: { from: number; to: number } | null; at: number };

/** Core 3.4.0 (N0494): what an earlier talk still owes (a marker whose give-back failed) carries into a new talk, so Core's
 *  own leftover mute isn't taken for his choice and the friends' volume goes back to where he had it, not to Core's 30%. */
export function carryOwed(plan: QuietPlan | null, owed: PartyMarker | null, now: { muted?: boolean; deafened?: boolean; outputVolume?: number | null } | null | undefined):
  { plan: QuietPlan | null; weMuted: boolean; volume: { from: number; to: number } | null } {
  if (!plan || !owed) return { plan, weMuted: false, volume: null };
  const weMuted = owed.muted && now?.muted === true && now.deafened !== true;
  const volume = owed.volume && shouldRestoreVolume(owed.volume, now?.outputVolume) ? owed.volume : null;
  return {
    plan: { ...plan, alreadyMuted: weMuted ? false : plan.alreadyMuted, mute: weMuted ? false : plan.mute, turnDown: volume ? null : plan.turnDown },
    weMuted, volume,
  };
}

export function readMarker(raw: string | null, now: number): PartyMarker | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PartyMarker>;
    if (typeof value?.channel !== "string" || !/^\d{16,20}$/.test(value.channel) || typeof value.at !== "number" || now - value.at > MARKER_MS) return null;
    const volume = value.volume && Number.isFinite(value.volume.from) && Number.isFinite(value.volume.to)
      ? { from: Math.max(0, Math.min(100, Math.round(value.volume.from))), to: Math.max(0, Math.min(100, Math.round(value.volume.to))) } : null;
    return { channel: value.channel, muted: value.muted === true, volume, at: value.at };
  } catch { return null; }
}

/** A mic name without the words every mic shares, for comparing Windows' name with Discord's. */
export function micKey(name: string | null | undefined): string {
  if (!name) return "";
  return name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/^\s*\d+\s*-\s*/, "").replace(/\b(microphone|mic|headset|input|default|communications|device)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Two different mics: the call's (Discord's own pick, not "Default") and the one Jarvis listens on. Unsure reads as one mic. */
export function separateMics(discordMic: string | null | undefined, jarvisMic: string | null | undefined): boolean {
  if (!discordMic || !jarvisMic || /^\s*(default|communications)\b/i.test(discordMic)) return false;
  const a = micKey(discordMic), b = micKey(jarvisMic);
  if (a.length < 3 || b.length < 3) return false;
  return a !== b && !a.includes(b) && !b.includes(a);
}

/** The program carrying an Xbox party's voice, when one is using the mic (the Xbox app or Game Bar). Only ever named, never muted:
 *  which program carries the party is unknown until his PC is tested. */
export function xboxPartyApp(apps: readonly { name: string; core?: boolean; active?: boolean }[] | null | undefined): string | null {
  const found = (apps ?? []).find((app) => !app.core && app.active && /^(xbox|gamebar)/i.test(app.name.replace(/\s+/g, "")));
  return found ? found.name : null;
}

// ——— Lines (calm, a little dry, never the same twice running) ———

export const QUIET_LINE = "Friends can’t hear you";
export const BACK_LINE = "Friends can hear you";
export const BACK_SUBS = ["Back to how you had it", "All as you left it", "Your mic is yours again"] as const;
export const STILL_MUTED_LINE = "You’re still muted";
export const STILL_MUTED_SUB = "You were before, so you stay that way";
export const TWO_MICS_LINE = "Two mics, nothing to mute";
export const XBOX_LINE = "Your Xbox party can still hear you";
export const STUCK_LINE = "Discord didn’t answer";
export const STUCK_SUB = "You may still be muted there. I’ll keep trying.";

/** A line from `lines`, not the one used last time. */
export function freshPick<T extends string>(lines: readonly T[], last: string | null): T {
  const choices = lines.filter((line) => line !== last);
  return (choices.length ? choices : lines)[Math.floor(Math.random() * (choices.length || lines.length))];
}

// ——— Each friend's own volume ———

export const VOLUME_STEP = 5;

/** Left or right on a friend: 5 at a time, 0 to 100 (a friend Discord already has above 100 can come down from there). */
export function stepVolume(level: number, direction: -1 | 1): number {
  const now = Number.isFinite(level) ? Math.round(level) : 100;
  const max = now > 100 ? 200 : 100;
  return Math.max(0, Math.min(max, now + direction * VOLUME_STEP));
}

/** Friends in this call whose level Discord lost, to put back once per call. */
export function volumesToPutBack(users: readonly { id: string; volume?: number }[], remembered: Readonly<Record<string, number>>,
  done: ReadonlySet<string>, selfId?: string): { id: string; volume: number }[] {
  return users.flatMap((user) => {
    const want = remembered[user.id];
    if (user.id === selfId || done.has(user.id) || typeof want !== "number" || !Number.isFinite(want) || typeof user.volume !== "number") return [];
    const level = Math.max(0, Math.min(200, Math.round(want)));
    return Math.abs(level - user.volume) > 1 ? [{ id: user.id, volume: level }] : [];
  });
}

// ——— A spoken reply ———

export type Contact = { channel: string; name: string; detail?: string; avatar?: string; dm: boolean };

/** What he said: a reply to someone by name, or to the message that just came in. Null: not a reply. */
export type ReplyWords = { to: "named"; tail: string; loose?: boolean } | { to: "last"; text: string };

const LAST = /^(?:them|him|her|back)\b[\s,:]*/i;

export function parseReplyWords(words: string): ReplyWords | null {
  const said = words.trim().replace(/\s+/g, " ").replace(/^(?:jarvis|hey jarvis|ok jarvis)[\s,]+/i, "").replace(/^please[\s,]+/i, "");
  let match = /^(tell|message|text|write to|send a message to|ask)\s+(.+)$/i.exec(said);
  if (match) {
    const tail = match[2];
    // Core 3.4.0 (code check 56): "Tell me what to play", "ask us…" are questions for Jarvis, never a Discord message.
    if (/^(?:me|us)\b/i.test(tail)) return null;
    if (LAST.test(tail)) return { to: "last", text: cleanText(tail.replace(LAST, "")) };
    // "tell" and "ask" are everyday words: with nobody of that name they go to Jarvis (reply.ts).
    return /^(?:tell|ask)$/i.test(match[1]) ? { to: "named", tail, loose: true } : { to: "named", tail };
  }
  match = /^(?:reply|answer|respond)(?:\s+(.*))?$/i.exec(said);
  if (match) {
    const rest = (match[1] ?? "").trim();
    const named = /^to\s+(.+)$/i.exec(rest);
    if (named && !LAST.test(named[1])) return { to: "named", tail: named[1] };
    return { to: "last", text: cleanText(named ? named[1].replace(LAST, "") : rest.replace(LAST, "")) };
  }
  return null;
}

/** The message itself: the joining words gone, the first letter up. */
export function cleanText(text: string): string {
  // 3.4.0 (N0497): a joining word counts only when a space, comma, colon or the end follows it ("That's fine" keeps "That").
  const body = text.trim().replace(/^(?:that|saying|to say|with|and say|and tell (?:them|him|her))(?=[\s,:]|$)[\s,:]*/i, "").replace(/^[,:;-]\s*/, "").trim();
  if (!body) return "";
  return (body[0].toUpperCase() + body.slice(1)).slice(0, 2000);
}

/** 3.4.0 (N0497, N1448): the whole message, typed over the draft or said again: nothing taken off the front. */
export function wholeText(text: string): string {
  return text.trim().slice(0, 2000);
}

function nameKey(name: string): string {
  return name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

/** A contact answers to the full name, or (for one spoken word) to the first word of its name. */
export function sameName(contactName: string, said: string): boolean {
  const a = nameKey(contactName), b = nameKey(said);
  if (!a || !b) return false;
  return a === b || (!b.includes(" ") && a.split(" ")[0] === b);
}

/** The longest run of words at the start that names someone (up to four), and the words after it. */
export function splitNameAndText(tail: string, contacts: readonly Contact[]): { matches: Contact[]; name: string; text: string } {
  const words = tail.trim().split(/\s+/).filter(Boolean);
  for (let n = Math.min(4, words.length); n >= 1; n--) {
    const name = words.slice(0, n).join(" ");
    const seen = new Set<string>();
    const matches = contacts.filter((contact) => sameName(contact.name, name) && !seen.has(contact.channel) && (seen.add(contact.channel), true));
    if (matches.length) return { matches: preferExact(matches, name).slice(0, 4), name, text: cleanText(words.slice(n).join(" ")) };
  }
  return { matches: [], name: words[0] ?? "", text: cleanText(words.slice(1).join(" ")) };
}

/** One contact named exactly so beats others who only share the first word. */
function preferExact(matches: Contact[], said: string): Contact[] {
  const exact = matches.filter((contact) => nameKey(contact.name) === nameKey(said));
  return exact.length === 1 ? exact : matches;
}

// ——— The reply's steps ———

/** How long a draft waits for a press; after that it's dropped and nothing is sent. */
export const DRAFT_MS = 60_000;

export type ReplyPress = "a" | "b" | "timeout" | "silence";

/** Whether a press sends: only A, only on a draft with words, never while it's sending, and over a game only from the
 *  Control Center (Home first), so the game never gets the press. */
export function pressSends(press: ReplyPress, draft: { text: string; sending?: boolean; overGame: boolean } | null, inCenter: boolean): boolean {
  if (press !== "a" || !draft || draft.sending || !draft.text.trim()) return false;
  return !draft.overGame || inCenter;
}

/** The line under a draft: how to send it, from where he is. */
export function sendHint(overGame: boolean): { keys: ("home" | "a")[]; line: string; leave: string } {
  return overGame
    ? { keys: ["home", "a"], line: "to send", leave: "Leave it, and nothing is sent" }
    : { keys: ["a"], line: "to send", leave: "B, and nothing is sent" };
}
