// Core 3.2.0 (board M32Party, signed off 24 Dec): Jarvis in a party. While he talks to Jarvis in a Discord call (Select held mid-game,
// Y in Core, the search's voice, "Say it again" on a reply), Discord mutes him, and while the switch in the Discord card is on his
// friends are turned down so Jarvis hears him; both come back when Jarvis is done. Every time:
// - Core changes only what it found: a mic that was muted stays muted, friends he set lower stay lower.
// - Never left muted: the mic comes back when Jarvis is done, closed, timed out or failed, at the latest CAP_MS after the start, and
//   a crash mid-talk is put right at the next start (the marker below, kept in this PC's page storage).
// - Mute is a set, never a toggle (discord_api.js "voice-self-mute"), so a lost answer can't flip it the wrong way.
// - Xbox party chat: Core only looks (which program uses the mic) and says plainly that the party can still hear him. Nothing is
//   muted there until a test on his PC shows which program carries the party.
// - Each friend's own volume is kept in Core (eternal.partyVolumes) and put back once per call when Discord's copy differs.
// Logs are `[core:party] …`: what happened, never what he said, a message or a friend's name. No Discord token is read: everything
// goes through Core's Discord page (discord_api.js), as the Discord tab does.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { observeDiscordState } from "../../discord";
import { discordApi, discordVoiceVolume, type DiscordVoiceState } from "../../discordData";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { BACK_LINE, BACK_MS, BACK_SUBS, CAP_MS, carryOwed, freshPick, jarvisBusy, QUIET_LINE, quietPlan, readMarker, SETTLE_MS, shouldRestoreVolume,
  shouldUnmute, STILL_MUTED_LINE, STILL_MUTED_SUB, STUCK_LINE, STUCK_SUB, TWO_MICS_LINE, volumesToPutBack, xboxPartyApp, XBOX_LINE,
  type PartyMarker } from "./partyRules";

export type PartyFriend = { id: string; name: string; avatar?: string; speaking?: boolean };
/** What the screens show: the line under Jarvis while friends can't hear him, then the card as they can again. */
export type PartyView = {
  state: "idle" | "quiet" | "back";
  line: string; sub: string | null;
  /** Up to three friends in the call (they shrink and dim while he talks to Jarvis). */
  friends: PartyFriend[];
  /** Core muted him (else he was muted already, or two mics meant nothing needed it). */
  muted: boolean; turnedDown: boolean;
  /** An Xbox party is using the mic: named, never muted. */
  xbox: string | null;
  /** Party on one mic, Jarvis on the other: nothing was muted. */
  twoMics: boolean;
  /** Discord didn't give something back yet (the card says so, in pink). */
  warn: boolean;
};

const IDLE: PartyView = { state: "idle", line: "", sub: null, friends: [], muted: false, turnedDown: false, xbox: null, twoMics: false, warn: false };
export const useParty = create<PartyView>(() => IDLE);

const MARKER_KEY = "core.party.restore";
const READ_MS = 2500;

const log = (line: string, level: "info" | "warn" = "info") => { try { api.log(level, `[core:party] ${line}`); } catch { /* outside the app */ } };

type Session = { run: number; channel: string | null; weMuted: boolean; volume: { from: number; to: number } | null; stillMuted: boolean; twoMics: boolean };
let session: Session | null = null;
let starting: Promise<void> | null = null;
/** 3.4.0 (N0493, N1434): the give-back still running. A new talk, and the marker's put-back, wait for it before reading the
 *  call, so Core's own mute and 30% are never read as his settings and an old give-back never unmutes him mid-talk. */
let finishing: Promise<void> | null = null;
let run = 0;
let settleTimer = 0;
let capTimer = 0;
let backTimer = 0;
let lastSub: string | null = null;
let busyNow: () => boolean = () => false;

function linked(): boolean {
  return isTauri && useStore.getState().accounts?.discordLinked === true;
}

/** One read of the call, or null (no Discord, no answer in time). */
async function readCall(): Promise<DiscordVoiceState | null> {
  if (!linked()) return null;
  let timer = 0;
  try {
    return await Promise.race([
      discordApi<DiscordVoiceState>("voice"),
      new Promise<null>((done) => { timer = window.setTimeout(() => done(null), READ_MS); }),
    ]);
  } catch { return null; } finally { window.clearTimeout(timer); }
}

function saveMarker(marker: PartyMarker | null) {
  try {
    if (marker && (marker.muted || marker.volume)) localStorage.setItem(MARKER_KEY, JSON.stringify(marker));
    else localStorage.removeItem(MARKER_KEY);
  } catch { /* storage full or blocked: the cap and the retries still bring everything back */ }
}

async function setMute(on: boolean): Promise<boolean> {
  try { await discordApi<DiscordVoiceState>("voice-self-mute", { value: on ? "on" : "off" }); return true; } catch { return false; }
}

function friendsOf(read: DiscordVoiceState | null): PartyFriend[] {
  const self = read?.self?.id;
  return (read?.users ?? []).filter((user) => user.id !== self).slice(0, 3).map((user) => ({ id: user.id, name: user.name, avatar: user.avatar, speaking: user.speaking }));
}

/** Xbox party chat: who is using the mic, named only. */
async function lookForXbox(): Promise<string | null> {
  if (!isTauri) return null;
  try {
    const state = await core<{ apps: { name: string; core: boolean; active: boolean }[] }>("mic_state");
    return xboxPartyApp(state.apps);
  } catch { return null; }
}

async function begin() {
  const mine = ++run;
  window.clearTimeout(backTimer);
  if (finishing) await finishing;
  if (mine !== run) return;
  let owed: PartyMarker | null = null;
  try { owed = readMarker(localStorage.getItem(MARKER_KEY), Date.now()); } catch { owed = null; }
  const [read, xbox] = await Promise.all([readCall(), lookForXbox()]);
  if (mine !== run) return;
  if (xbox) log(`an Xbox party may be live (${xbox} is using the mic): left alone, it can still hear you (untested)`);
  const { useVoice } = await import("../search/voice");
  const { useMic } = await import("../system/mic");
  const carried = carryOwed(quietPlan(read, { turnDown: eternalSettings().partyTurnDown !== false, jarvisMic: useVoice.getState().mic ?? useMic.getState().device }), owed, read);
  const plan = carried.plan;
  if (carried.weMuted || carried.volume) log(`an earlier give-back hadn't finished: carried on (mic ${carried.weMuted ? "Core's" : "his"}, friends ${carried.volume ? "still down" : "his"})`);
  const current: Session = { run: mine, channel: plan?.channel ?? null, weMuted: carried.weMuted, volume: carried.volume, stillMuted: !!plan?.alreadyMuted, twoMics: !!plan?.twoMics };
  session = current;
  if (!plan && !xbox) return; // not in a call: nothing to say
  if (plan) {
    // The marker goes first: if Core stops between here and the end, the next start puts things back.
    saveMarker({ channel: plan.channel, muted: plan.mute || carried.weMuted, volume: plan.turnDown ?? carried.volume, at: Date.now() });
    if (plan.mute) {
      current.weMuted = await setMute(true);
      if (!current.weMuted) {
        // Discord's answer can be lost after its one press landed: if the call reads muted now (it read unmuted a moment ago),
        // Core counts it as its own mute, so it's given back at the end and he's never left muted.
        const after = await readCall();
        if (after?.muted === true && after.deafened !== true && after.channelId === plan.channel) current.weMuted = true;
        log(current.weMuted ? "Discord's answer was lost, but the call reads muted: Core will give the mic back" : "Discord didn't mute you for Jarvis", "warn");
      }
    }
    if (plan.turnDown) {
      const ok = await discordVoiceVolume(plan.channel, "output", plan.turnDown.to).catch(() => false);
      current.volume = ok ? plan.turnDown : carried.volume;
      if (!ok) log("friends weren't turned down for Jarvis", "warn");
    }
    saveMarker({ channel: plan.channel, muted: current.weMuted, volume: current.volume, at: Date.now() });
    log(`quiet for Jarvis: muted ${current.weMuted ? "yes" : plan.alreadyMuted ? "already" : plan.twoMics ? "not needed (two mics)" : "no"}, friends down ${current.volume ? "yes" : "no"}`);
  }
  const line = plan?.twoMics ? TWO_MICS_LINE : plan ? QUIET_LINE : XBOX_LINE;
  useParty.setState({ state: "quiet", line, sub: plan && xbox ? XBOX_LINE : null, friends: friendsOf(read), muted: current.weMuted,
    turnedDown: !!current.volume, xbox, twoMics: current.twoMics, warn: false });
  window.clearTimeout(capTimer);
  capTimer = window.setTimeout(() => { if (session === current) { log(`still quiet after ${CAP_MS / 1000} s: put back`, "warn"); void finish("cap"); } }, CAP_MS);
  // He may have let go while Discord answered.
  if (!busyNow()) scheduleFinish();
}

/** Gives back what Core took. Tries again a few times; never leaves him muted on purpose. */
function finish(reason: "done" | "cap" | "closing"): Promise<void> {
  const job = giveBack(reason).finally(() => { if (finishing === job) finishing = null; });
  finishing = job;
  return job;
}

async function giveBack(reason: "done" | "cap" | "closing") {
  if (finishing) await finishing.catch(() => {});
  window.clearTimeout(settleTimer);
  window.clearTimeout(capTimer);
  const current = session;
  session = null;
  run++;
  if (!current) return;
  if (!current.weMuted && !current.volume) {
    if (useParty.getState().state === "quiet") {
      // Nothing was changed: the panel's line goes, and a "still muted" card only when he was muted before.
      if (current.stillMuted && current.channel) showBack(STILL_MUTED_LINE, STILL_MUTED_SUB, true);
      else useParty.setState(IDLE);
    }
    return;
  }
  const now = await readCall();
  let micBack = true;
  if (shouldUnmute(current.weMuted, now)) {
    micBack = false;
    for (let attempt = 0; attempt < 3 && !micBack; attempt++) {
      if (attempt) await new Promise((done) => window.setTimeout(done, 1500));
      micBack = await setMute(false);
    }
  }
  // The call's volume is one Discord setting, written only while in a call: out of one now, it's put back at the next call.
  let volumeBack = true;
  let volumeLater = false;
  if (current.volume) {
    const call = now?.channelId && !now.connecting ? now.channelId : null;
    if (call && shouldRestoreVolume(current.volume, now?.outputVolume)) volumeBack = await discordVoiceVolume(call, "output", current.volume.from).catch(() => false);
    else if (!now && current.channel) volumeBack = await discordVoiceVolume(current.channel, "output", current.volume.from).catch(() => false);
    else if (!call) volumeLater = true;
  }
  log(`back (${reason}): mic ${current.weMuted ? (micBack ? "unmuted" : "NOT unmuted") : "untouched"}, friends ${current.volume ? (volumeLater ? "at the next call" : volumeBack ? "back" : "NOT back") : "untouched"}`,
    micBack && volumeBack ? "info" : "warn");
  if (micBack && volumeBack) {
    saveMarker(volumeLater && current.volume ? { channel: current.channel ?? "0000000000000000", muted: false, volume: current.volume, at: Date.now() } : null);
    if (reason !== "closing") showBack(BACK_LINE, (lastSub = freshPick(BACK_SUBS, lastSub)));
  } else {
    saveMarker({ channel: current.channel ?? "0000000000000000", muted: !micBack, volume: volumeBack ? null : current.volume, at: Date.now() });
    if (reason !== "closing") showBack(STUCK_LINE, STUCK_SUB, true);
    // One more go a little later, and at the next start if Core closes first.
    window.setTimeout(() => void putBackFromMarker("retry"), 8000);
  }
}

function showBack(line: string, sub: string, warn = false) {
  const friends = useParty.getState().friends;
  useParty.setState({ state: "back", line, sub, friends, xbox: null, warn });
  window.clearTimeout(backTimer);
  backTimer = window.setTimeout(() => { if (useParty.getState().state === "back") useParty.setState(IDLE); }, BACK_MS);
}

function scheduleFinish() {
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    if (busyNow()) return;
    if (starting) { void starting.then(() => { if (!busyNow()) void finish("done"); }); return; }
    void finish("done");
  }, SETTLE_MS);
}

/** A marker left by a crash (or a failed give-back): put back what's still as Core left it. */
async function putBackFromMarker(why: "start" | "retry" | "call") {
  if (finishing) await finishing.catch(() => {});
  if (session || starting) return;
  let marker: PartyMarker | null = null;
  try { marker = readMarker(localStorage.getItem(MARKER_KEY), Date.now()); } catch { marker = null; }
  if (!marker) { saveMarker(null); return; }
  const now = await readCall();
  if (!now) return; // Discord not ready yet: the marker waits
  let micBack = true;
  if (shouldUnmute(marker.muted, now)) micBack = await setMute(false);
  let volumeBack = true;
  if (marker.volume) {
    // Any call: the volume is one Discord setting. Out of a call it waits for the next one.
    if (now.channelId && !now.connecting) {
      if (shouldRestoreVolume(marker.volume, now.outputVolume)) volumeBack = await discordVoiceVolume(now.channelId, "output", marker.volume.from).catch(() => false);
    } else volumeBack = false;
  }
  log(`put back ${why === "start" ? "after a restart" : why === "call" ? "as a call began" : "after a failed try"}: mic ${marker.muted ? (micBack ? "unmuted" : "not yet") : "untouched"}, friends ${marker.volume ? (volumeBack ? "back" : "not yet") : "untouched"}`,
    micBack && volumeBack ? "info" : "warn");
  if (micBack && volumeBack) saveMarker(null);
  else saveMarker({ ...marker, muted: marker.muted && !micBack, volume: volumeBack ? null : marker.volume });
}

// ——— Each friend's own volume ———

/** Sets one friend's own volume in this call (0 to 200), and keeps it for that friend. False: Discord didn't take it. */
export async function setFriendVolume(channel: string, user: string, volume: number): Promise<boolean> {
  const level = Math.max(0, Math.min(200, Math.round(volume)));
  try {
    await discordApi<{ id: string; volume: number }>("voice-user-volume", { channel, message: user, value: String(level) });
  } catch {
    log("a friend's volume didn't change", "warn");
    return false;
  }
  rememberLater(user, level);
  return true;
}

let rememberTimer = 0;
const toRemember = new Map<string, number>();
function rememberLater(user: string, level: number) {
  toRemember.set(user, level);
  window.clearTimeout(rememberTimer);
  rememberTimer = window.setTimeout(() => {
    const change = Object.fromEntries(toRemember);
    toRemember.clear();
    void setEternal({ partyVolumes: { ...eternalSettings().partyVolumes, ...change } });
    log(`kept ${Object.keys(change).length} friend volume${Object.keys(change).length === 1 ? "" : "s"}`);
  }, 800);
}

let putBackCall: string | null = null;
const putBackDone = new Set<string>();
async function putBackVolumes() {
  const read = await readCall();
  if (!read?.channelId || read.connecting || !read.userVolumes) return;
  if (putBackCall !== read.channelId) { putBackCall = read.channelId; putBackDone.clear(); }
  const list = volumesToPutBack(read.users, eternalSettings().partyVolumes ?? {}, putBackDone, read.self?.id);
  let count = 0;
  for (const { id, volume } of list) {
    putBackDone.add(id);
    try { await discordApi("voice-user-volume", { channel: read.channelId, message: id, value: String(volume) }); count++; } catch { /* left as Discord has it */ }
  }
  for (const user of read.users) putBackDone.add(user.id);
  if (count) log(`put back ${count} friend volume${count === 1 ? "" : "s"} for this call`);
}

// ——— Start-up ———

let watching = false;

/** Main window only, once (index.ts). */
export function watchParty() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  void Promise.all([import("../search/voice"), import("../controls/VoicePanel"), import("../jarvis/voice")]).then(([voice, panel, speech]) => {
    busyNow = () => jarvisBusy({ listening: voice.useVoice.getState().listening, phase: panel.useTalk.getState().phase,
      speaking: speech.useJarvisSpeaking.getState().speaking });
    const check = () => {
      if (busyNow()) {
        window.clearTimeout(settleTimer);
        if (!session && !starting) starting = begin().catch(() => undefined).finally(() => { starting = null; });
      } else if (session || starting) scheduleFinish();
    };
    voice.useVoice.subscribe(check);
    panel.useTalk.subscribe(check);
    speech.useJarvisSpeaking.subscribe(check);
  });
  // A crash mid-talk: once Discord's page is up, put back what Core changed.
  window.setTimeout(() => void putBackFromMarker("start"), 12_000);
  window.addEventListener("beforeunload", () => { if (session?.weMuted) void setMute(false); });
  // Joining a call: each friend's kept volume, once per call.
  let inCall = false;
  observeDiscordState((state) => {
    const now = !!state?.inCall;
    if (now && !inCall) window.setTimeout(() => { void putBackFromMarker("call"); void putBackVolumes(); }, 1500);
    if (!now) { putBackCall = null; putBackDone.clear(); }
    inCall = now;
  });
}

/** Tests and the tour: whether Core holds anything of his right now. */
export function partyHolding(): { muted: boolean; turnedDown: boolean } {
  return { muted: !!session?.weMuted, turnedDown: !!session?.volume };
}
