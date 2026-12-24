// Run with: node --test src/eternal/voice/panelRules.test.mjs
// Core 2.5.0, voice items 3, 4, 5, 8: the hold-Y panel's rules (panelRules.ts) and the guards on VoicePanel.tsx itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cardSizeLine, comboWords, endChoice, levelBars, listeningHead, listeningLine, modelValue, mutedHint, otherMic, otherMicLabel,
  shortMicName, shownPhase, startChoice, TROUBLE_LINES } from "./panelRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const model = (state, sizeMb = 490) => ({ state, sizeMb, bytesDone: 0, bytesTotal: 0, reason: null });

test("preparing never says go ahead", () => {
  for (const words of ["", "open persona"]) {
    const line = listeningLine("preparing", words);
    assert.equal(line.text, "One moment, sir.");
    assert.doesNotMatch(line.text, /go ahead/i);
  }
  assert.equal(listeningHead("preparing", "y"), "Hold Y");
  assert.equal(listeningHead("preparing", "view"), "Hold Select");
  // Core 3.1.0 (X2): the pad's own word for Select.
  assert.equal(listeningHead("preparing", "view", "touchpad"), "Hold touchpad");
  assert.equal(listeningHead("preparing", "view", "−"), "Hold −");
  // Only once the mic is truly open.
  assert.deepEqual(listeningLine("listening", ""), { text: "Go ahead, sir.", waiting: true });
  assert.deepEqual(listeningLine("listening", "Open Persona three"), { text: "Open Persona three", waiting: false });
  assert.equal(listeningHead("listening", "y"), "Listening");
});

test("the ears part's phase wins; an older build waits for Windows", () => {
  assert.equal(shownPhase("preparing", true), "preparing");
  assert.equal(shownPhase("listening", false), "listening");
  assert.equal(shownPhase(undefined, false), "preparing");
  assert.equal(shownPhase(undefined, true), "listening");
});

test("muted shows the muted panel and never listens", () => {
  assert.equal(startChoice({ muted: true, model: model("none"), cardLater: false }), "muted");
  assert.equal(startChoice({ muted: true, model: null, cardLater: true }), "muted");
  assert.deepEqual(endChoice({ words: "", reason: "muted" }), { show: "muted" });
  // The panel's own code: the muted choice returns before voice_start is ever reached.
  const panel = read("../controls/VoicePanel.tsx");
  const start = panel.slice(panel.indexOf("export function startTalking"), panel.indexOf("function listen("));
  const muted = start.indexOf('choice === "muted"');
  const listen = start.indexOf("listen(source, held)");
  assert.ok(muted > 0 && listen > muted, "the muted check comes before listening starts");
  assert.match(start.slice(muted, listen), /showMuted\(\); return;/);
  // Only listen() opens the mic (startListening calls voice_start).
  assert.equal(panel.split("startListening as").length - 1, 1);
  assert.ok(panel.indexOf("startListening as") > panel.indexOf("function listen("));
});

test("the first-time card shows once, only while Core's own ears could be downloaded", () => {
  assert.equal(startChoice({ muted: false, model: model("none"), cardLater: false }), "firstTime");
  assert.equal(startChoice({ muted: false, model: model("none"), cardLater: true }), "listen");
  assert.equal(startChoice({ muted: false, model: model("none", 0), cardLater: false }), "listen");
  assert.equal(startChoice({ muted: false, model: model("ready"), cardLater: false }), "listen");
  assert.equal(startChoice({ muted: false, model: model("downloading"), cardLater: false }), "listen");
  assert.equal(startChoice({ muted: false, model: null, cardLater: false }), "listen");
  assert.equal(cardSizeLine(489.6), "One download, 490 MB. Nothing is sent to Microsoft.");
});

test("no words: the real reason, never I didn't catch that for a muted or silent mic", () => {
  assert.deepEqual(endChoice({ words: "open hades" }), { show: "ask" });
  assert.deepEqual(endChoice({ words: "", reason: "silence", detail: "DJI Mic 3 is connected but not sending sound" }),
    { show: "trouble", reason: "silence", line: "I hear silence from this mic.", detail: "DJI Mic 3 is connected but not sending sound" });
  assert.equal(endChoice({ words: "", reason: "mic_blocked" }).line, TROUBLE_LINES.mic_blocked);
  assert.deepEqual(endChoice({ words: "", reason: "cancelled" }), { show: "closed" });
  assert.deepEqual(endChoice({ words: "", error: "Error: Turn on Online speech recognition" }),
    { show: "missed", line: "I can't hear you just now, sir.", detail: "Turn on Online speech recognition" });
  assert.deepEqual(endChoice({ words: "" }), { show: "missed", line: "I didn't catch that, sir.", detail: null });
  for (const reason of Object.keys(TROUBLE_LINES)) assert.doesNotMatch(endChoice({ words: "", reason }).line, /didn't catch/);
});

test("another mic: the DualSense first", () => {
  const devices = [{ id: "dji", name: "Microphone (DJI Mic 3)", isDefault: true, controller: false },
    { id: "usb", name: "Microphone (USB Audio)", isDefault: false, controller: false },
    { id: "ds", name: "Headset Microphone (DualSense Wireless Controller)", isDefault: false, controller: true }];
  assert.equal(otherMic(devices)?.id, "ds");
  assert.equal(otherMicLabel(otherMic(devices)), "Use the DualSense");
  assert.equal(otherMic(devices.slice(0, 2))?.id, "usb");
  assert.equal(otherMicLabel(otherMic(devices.slice(0, 2))), "Use USB Audio");
  assert.equal(otherMic(devices.slice(0, 1)), null);
  assert.equal(shortMicName("Headset Microphone (DualSense Wireless Controller)"), "DualSense mic");
  assert.equal(shortMicName("Microphone (DJI Mic 3)"), "DJI Mic 3");
  assert.equal(shortMicName(null), "Mic");
});

test("the muted line names his own mic shortcut", () => {
  assert.equal(comboWords("view+b"), "View + B");
  assert.equal(comboWords("view+lb@hold"), "hold View + LB");
  assert.equal(mutedHint({ "view+b": { action: "micMute" }, "view+b@hold": { action: "mute" } }), "Press the mic button or View + B to unmute");
  assert.equal(mutedHint({}), "Press the mic button to unmute");
});

test("level bars stay flat in silence and move with the level", () => {
  assert.deepEqual(levelBars([], 4), [0, 0, 0, 0]);
  assert.deepEqual(levelBars([0.5, 2, -1, NaN], 4), [0.5, 1, 0, 0]);
  assert.deepEqual(levelBars([0.1, 0.2, 0.3], 2), [0.2, 0.3]);
});

test("Settings › Audio › Core's own listening says where it is", () => {
  assert.equal(modelValue(null), "Not in this build");
  assert.equal(modelValue(model("none")), "Download · 490 MB");
  assert.equal(modelValue({ state: "downloading", sizeMb: 490, bytesDone: 245, bytesTotal: 490, reason: null }), "Downloading · 50%");
  assert.equal(modelValue(model("ready")), "On this PC");
  assert.match(modelValue({ ...model("failed"), reason: "checksum didn't match" }), /^Didn't finish: checksum didn't match/);
});

test("the panel never logs or keeps his words", () => {
  const panel = read("../controls/VoicePanel.tsx");
  // The command log line names the kind only.
  assert.match(panel, /\[core:voice\] command: \$\{COMMAND_LABELS\[command\.kind\]\} \(matched on the PC\)/);
  for (const line of panel.split("\n").filter((text) => /\blog\(|api\.log\(/.test(text)))
    assert.doesNotMatch(line, /\$\{(?:words|said|text|talk\.words|command\.words)\}/, line);
  // Commands done on the PC are not added to Talk's memory.
  const run = panel.slice(panel.indexOf("function runCommand"), panel.indexOf("// ——— end of commands"));
  assert.doesNotMatch(run, /rememberExchange|keepTalk/);
});
