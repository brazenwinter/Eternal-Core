// Run with: node --test src/eternal/party/partyRules.test.mjs
// Core 3.2.0 (boards M32Party, M32Reply): Jarvis in a party and spoken Discord replies. The pure rules (partyRules.ts, hudView.ts)
// and guards on the sources: never left muted, mute is a set and not a toggle, nothing sent without A (Home first over a game), and
// no log line carries what he said, a message or a friend's name.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CAP_MS, cleanText, jarvisBusy, micKey, parseReplyWords, pressSends, quietPlan, readMarker, sameName, sendHint, separateMics,
  shouldRestoreVolume, shouldUnmute, splitNameAndText, stepVolume, turnedDown, volumesToPutBack, xboxPartyApp, freshPick, BACK_SUBS } from "./partyRules.ts";
import { hudExtra } from "./hudView.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const call = (over = {}) => ({ channelId: "300000000000000000", connecting: false, muted: false, deafened: false, outputVolume: 80,
  users: [{ id: "500000000000000001", name: "Rhea" }], self: { id: "500000000000000000" }, ...over });

test("Jarvis has him while the mic is open, home thinks or Jarvis speaks", () => {
  assert.equal(jarvisBusy({ listening: true, phase: "idle", speaking: false }), true);
  assert.equal(jarvisBusy({ listening: false, phase: "thinking", speaking: false }), true);
  assert.equal(jarvisBusy({ listening: false, phase: "answer", speaking: true }), true);
  for (const phase of ["idle", "answer", "muted", "trouble", "command", "firstTime"]) assert.equal(jarvisBusy({ listening: false, phase, speaking: false }), false, phase);
});

test("in a call: mute him, turn friends down; out of one: nothing", () => {
  assert.equal(quietPlan(null, { turnDown: true }), null);
  assert.equal(quietPlan(call({ channelId: null }), { turnDown: true }), null);
  assert.equal(quietPlan(call({ connecting: true }), { turnDown: true }), null);
  const plan = quietPlan(call(), { turnDown: true });
  assert.deepEqual(plan, { channel: "300000000000000000", mute: true, alreadyMuted: false, twoMics: false, turnDown: { from: 80, to: 24 } });
  assert.equal(quietPlan(call(), { turnDown: false }).turnDown, null);
  assert.equal(turnedDown(100), 30);
});

test("muted before? He stays muted, and nothing is toggled", () => {
  const muted = quietPlan(call({ muted: true }), { turnDown: true });
  assert.equal(muted.mute, false);
  assert.equal(muted.alreadyMuted, true);
  const deaf = quietPlan(call({ muted: true, deafened: true }), { turnDown: true });
  assert.equal(deaf.mute, false);
  assert.equal(deaf.turnDown, null);
  // Friends already low aren't pushed lower.
  assert.equal(quietPlan(call({ outputVolume: 12 }), { turnDown: true }).turnDown, null);
});

test("two mics: nothing needs muting, but only when Core is sure", () => {
  assert.equal(separateMics("Microphone (DJI Mic 3)", "Headset Microphone (DualSense Wireless Controller)"), true);
  assert.equal(separateMics("Default", "DualSense"), false);
  assert.equal(separateMics("Microphone (DualSense Wireless Controller)", "Headset Microphone (DualSense Wireless Controller)"), false);
  assert.equal(separateMics("2- Microphone (DualSense Wireless Controller)", "DualSense Wireless Controller"), false);
  assert.equal(separateMics(undefined, "DualSense"), false);
  assert.equal(separateMics("DJI Mic 3", null), false);
  assert.equal(micKey("2- Microphone (USB Audio)"), "usb audio");
  const plan = quietPlan(call({ inputDevice: "DJI Mic 3 Receiver" }), { turnDown: true, jarvisMic: "Headset Microphone (DualSense Wireless Controller)" });
  assert.equal(plan.twoMics, true);
  assert.equal(plan.mute, false);
});

test("giving back: only what Core took, and never leaving him muted", () => {
  assert.equal(shouldUnmute(false, { muted: true }), false); // he muted himself before: Core never touches it
  assert.equal(shouldUnmute(true, { muted: true }), true);
  assert.equal(shouldUnmute(true, { muted: false }), false);
  assert.equal(shouldUnmute(true, { muted: true, deafened: true }), false);
  assert.equal(shouldUnmute(true, null), true); // can't read: ask Discord anyway (its own step is a set)
  assert.equal(shouldRestoreVolume({ from: 80, to: 24 }, 24), true);
  assert.equal(shouldRestoreVolume({ from: 80, to: 24 }, 50), false); // he changed it meanwhile
  assert.equal(shouldRestoreVolume({ from: 80, to: 24 }, undefined), true);
  assert.equal(shouldRestoreVolume(null, 24), false);
  assert.ok(CAP_MS <= 120_000);
});

test("the crash marker reads back only what it should", () => {
  const now = 1_000_000_000_000;
  const good = JSON.stringify({ channel: "300000000000000000", muted: true, volume: { from: 80, to: 24 }, at: now - 1000 });
  assert.deepEqual(readMarker(good, now), { channel: "300000000000000000", muted: true, volume: { from: 80, to: 24 }, at: now - 1000 });
  assert.equal(readMarker(JSON.stringify({ channel: "abc", muted: true, at: now }), now), null);
  assert.equal(readMarker(JSON.stringify({ channel: "300000000000000000", muted: true, at: now - 2 * 24 * 3600_000 }), now), null);
  assert.equal(readMarker("{not json", now), null);
  assert.equal(readMarker(null, now), null);
});

test("Xbox party: named when its program is using the mic, never Core, never idle", () => {
  assert.equal(xboxPartyApp([{ name: "XboxPcApp", active: true }]), "XboxPcApp");
  assert.equal(xboxPartyApp([{ name: "GameBar", active: true }]), "GameBar");
  assert.equal(xboxPartyApp([{ name: "XboxPcApp", active: false }]), null);
  assert.equal(xboxPartyApp([{ name: "Discord", active: true }, { name: "Core", core: true, active: true }]), null);
  assert.equal(xboxPartyApp(null), null);
});

test("each friend's volume: 5 at a time, 0 to 100, and put back once per call", () => {
  assert.equal(stepVolume(72, 1), 77);
  assert.equal(stepVolume(98, 1), 100);
  assert.equal(stepVolume(100, 1), 100);
  assert.equal(stepVolume(3, -1), 0);
  assert.equal(stepVolume(150, -1), 145);
  const users = [{ id: "a", volume: 100 }, { id: "b", volume: 40 }, { id: "me", volume: 100 }, { id: "c" }];
  assert.deepEqual(volumesToPutBack(users, { a: 72, b: 40, me: 10, c: 50 }, new Set(), "me"), [{ id: "a", volume: 72 }]);
  assert.deepEqual(volumesToPutBack(users, { a: 72 }, new Set(["a"]), "me"), []);
});

test("spoken replies: who it's for and the words", () => {
  assert.deepEqual(parseReplyWords("Tell Rhea on my way, give me ten minutes"), { to: "named", tail: "Rhea on my way, give me ten minutes", loose: true });
  assert.deepEqual(parseReplyWords("message Rhea on my way"), { to: "named", tail: "Rhea on my way" });
  assert.equal(parseReplyWords("Tell me what to play"), null, "code check 56: a question for Jarvis");
  assert.equal(parseReplyWords("ask us something"), null);
  assert.deepEqual(parseReplyWords("reply on my way"), { to: "last", text: "On my way" });
  assert.deepEqual(parseReplyWords("reply to Kai be right there"), { to: "named", tail: "Kai be right there" });
  assert.deepEqual(parseReplyWords("tell them I'll be there"), { to: "last", text: "I'll be there" });
  assert.deepEqual(parseReplyWords("Jarvis, answer saying yes"), { to: "last", text: "Yes" });
  assert.equal(parseReplyWords("open Persona three"), null);
  assert.equal(parseReplyWords("what's the weather"), null);
  assert.equal(cleanText("that i'm on my way"), "I'm on my way");
  assert.equal(cleanText("   "), "");
});

test("names: the full name, or one first word; two matches ask which", () => {
  const contacts = [
    { channel: "100000000000000001", name: "Rhea", dm: true },
    { channel: "100000000000000002", name: "Kai", dm: true, detail: "kai.r" },
    { channel: "100000000000000003", name: "Kai Moreno", dm: true },
    { channel: "100000000000000004", name: "Big Mo", dm: true },
  ];
  assert.equal(sameName("Zoë", "zoe"), true);
  const rhea = splitNameAndText("Rhea on my way", contacts);
  assert.deepEqual(rhea.matches.map((c) => c.channel), ["100000000000000001"]);
  assert.equal(rhea.text, "On my way");
  const mo = splitNameAndText("big mo be right there", contacts);
  assert.deepEqual(mo.matches.map((c) => c.channel), ["100000000000000004"]);
  assert.equal(mo.text, "Be right there");
  // "Kai" is exactly one contact's name: that one, not Kai Moreno too.
  assert.deepEqual(splitNameAndText("Kai one sec", contacts).matches.map((c) => c.channel), ["100000000000000002"]);
  const twoKais = [{ channel: "1", name: "Kai Lane", dm: true }, { channel: "2", name: "Kai Moreno", dm: true }];
  assert.equal(splitNameAndText("Kai one sec", twoKais).matches.length, 2);
  assert.deepEqual(splitNameAndText("Nobody here", contacts).matches, []);
});

test("only A sends: never B, silence or time; over a game only from the Control Center", () => {
  const draft = { text: "On my way", overGame: true };
  for (const press of ["b", "timeout", "silence"]) assert.equal(pressSends(press, draft, true), false, press);
  assert.equal(pressSends("a", draft, false), false); // A over a game would reach the game
  assert.equal(pressSends("a", draft, true), true); // Home, then A
  assert.equal(pressSends("a", { text: "On my way", overGame: false }, false), true); // in Core, A alone
  assert.equal(pressSends("a", { text: "  ", overGame: false }, false), false);
  assert.equal(pressSends("a", { text: "x", overGame: false, sending: true }, false), false);
  assert.equal(pressSends("a", null, true), false);
  assert.deepEqual(sendHint(true).keys, ["home", "a"]);
  assert.deepEqual(sendHint(false).keys, ["a"]);
});

test("lines change: never the same one twice running", () => {
  for (let i = 0; i < 20; i++) assert.notEqual(freshPick(BACK_SUBS, BACK_SUBS[0]), BACK_SUBS[0]);
});

test("over a game: a reply wins, the line sits under Jarvis, the card stands alone after", () => {
  const idle = { state: "idle", line: "", sub: null, friends: [], muted: false, turnedDown: false, xbox: null, twoMics: false, warn: false };
  const quiet = { ...idle, state: "quiet", line: "Friends can’t hear you", friends: [{ id: "1", name: "Rhea", speaking: true }], muted: true };
  const back = { ...quiet, state: "back", line: "Friends can hear you" };
  const draft = { step: "draft", to: { channel: "1", name: "Rhea", dm: true }, text: "On my way", overGame: true, at: 0, sending: false, note: null, listening: false, editing: false };
  assert.equal(hudExtra(idle, { step: "idle" }, true), null);
  assert.equal(hudExtra(quiet, { step: "idle" }, true).kind, "party");
  assert.equal(hudExtra(quiet, { step: "idle" }, false), null);
  assert.equal(hudExtra(back, { step: "idle" }, true).back, true);
  assert.equal(hudExtra(back, { step: "idle" }, false).kind, "back");
  const reply = hudExtra(quiet, draft, true);
  assert.equal(reply.kind, "reply");
  assert.deepEqual(reply.keys, ["Home", "A"]);
  assert.equal(hudExtra(idle, { ...draft, overGame: false }, false), null); // in Core the page shows it, not the window
  assert.equal(JSON.stringify(hudExtra(quiet, { step: "idle" }, true).friends), JSON.stringify([{ id: "1", name: "Rhea" }]));
});

test("sources: mute is a set, the give-back is guarded, the reply hooks are in place, nothing logs words", () => {
  const api = read("../../../src-tauri/src/discord_api.js");
  assert.match(api, /case "voice-self-mute":/);
  assert.match(api, /if \(before\.deafened \|\| before\.muted === want\) return before;/);
  assert.match(api, /case "voice-user-volume":/);
  const party = read("./party.ts");
  assert.match(party, /CAP_MS/);
  assert.match(party, /beforeunload/);
  assert.match(party, /MARKER_KEY/);
  assert.match(party, /attempt < 3/);
  assert.doesNotMatch(party, /voice-mute"/); // never the toggle
  const reply = read("./reply.ts");
  assert.match(reply, /pressSends\(press, state, inCenter\)/);
  assert.match(reply, /discordApi\("send", \{ channel: to\.channel, text \}\)/);
  const panel = read("../controls/VoicePanel.tsx");
  assert.match(panel, /if \((?:!toHome && )?takeSpokenReply\(words\)\) \{ close\(\); return; \}/);
  assert.match(panel, /<PartyLine \/>/);
  const views = read("./ReplyViews.tsx");
  assert.match(views, /sendReply\("a", inCenter\)/);
  assert.match(read("../../components/QuickMenu.tsx"), /<CoreReplyCard priority=\{CENTER_PRIORITY \+ 6\} leave=\{leave\} \/>/);
  // Every log line: no words, no text, no names.
  for (const [name, source] of [["party.ts", party], ["reply.ts", reply]]) {
    for (const line of source.match(/log\(`[^`]*`/g) ?? []) assert.doesNotMatch(line, /\$\{(?:text|words|to\.name|name|state\.text|payload|friend|found\.name)/, `${name}: ${line}`);
    for (const line of source.match(/log\("[^"]*"/g) ?? []) assert.ok(line.length < 200, name);
  }
});

// Core 3.4.0 (N0497, N1448): a typed or re-said reply keeps its first word; only a joining word followed by a space goes.
import { cleanText as cleanText34, wholeText } from "./partyRules.ts";
test("Core 3.4.0: replies keep their own first words", () => {
  assert.equal(cleanText34("That's fine"), "That's fine");
  assert.equal(cleanText34("that i'm on my way"), "I'm on my way");
  assert.equal(wholeText("  With you in ten "), "With you in ten");
  assert.equal(wholeText("That"), "That");
});

import { carryOwed, quietPlan as quietPlan34 } from "./partyRules.ts";
test("Core 3.4.0 (N0494): a give-back still owed carries into the next talk", () => {
  const read = { channelId: "1234567890123456", muted: true, deafened: false, outputVolume: 30 };
  const plan = quietPlan34(read, { turnDown: true });
  const owed = { channel: "1234567890123456", muted: true, volume: { from: 100, to: 30 }, at: Date.now() };
  const carried = carryOwed(plan, owed, read);
  assert.equal(carried.weMuted, true);
  assert.equal(carried.plan.alreadyMuted, false);
  assert.deepEqual(carried.volume, { from: 100, to: 30 });
  assert.equal(carried.plan.turnDown, null);
  assert.deepEqual(carryOwed(plan, null, read), { plan, weMuted: false, volume: null });
});
