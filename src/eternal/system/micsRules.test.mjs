// Run with: node --test src/eternal/system/micsRules.test.mjs
// Core 3.2.0 (board M32Mics): the Microphones page's words and choices (micsRules.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { inUseLine, loudness, mergedMicOrder, movedOrder, pcmSamples, pickAfter, rowLine, shortName, stateWord } from "./micsRules.ts";

const row = (over) => ({ id: "x", name: "Microphone (USB Audio)", kind: "other", live: false, silent: false, muted: false, picked: false, entry: "id:x", ...over });

test("which one is live, and why the others aren't", () => {
  assert.equal(stateWord(row({ live: true }), false), "In use");
  assert.equal(stateWord(row({}), false), "Ready");
  assert.equal(stateWord(row({ kind: "dji", silent: true }), false), "Switched off");
  assert.equal(stateWord(row({ live: true }), true), "Muted", "one mute covers them all");
  assert.equal(rowLine(row({ kind: "dji" })), "Its receiver is in the PC");
  assert.equal(rowLine(row({ kind: "dualsense" })), "On its USB cable");
  assert.equal(rowLine(row({})), "USB");
  assert.equal(inUseLine(row({ kind: "dji" })), "Clipped on, sending sound");
  assert.equal(inUseLine(row({ picked: true })), "Your pick, always used");
});

test("how loud you are", () => {
  assert.equal(loudness([]), "Waiting");
  assert.equal(loudness([0.1, 0.2]), "Quiet");
  assert.equal(loudness([0.2, 0.7, 0.5]), "Good");
  assert.equal(loudness([0.98]), "Loud");
});

test("names, order and the pick", () => {
  assert.equal(shortName("Microphone (DJI MIC 3)"), "DJI MIC 3");
  assert.equal(shortName("Headset Microphone (Wireless Controller)"), "DualSense");
  assert.deepEqual(movedOrder(["dji", "dualsense", "id:desk"], 2, true), ["dji", "id:desk", "dualsense"]);
  assert.deepEqual(movedOrder(["dji", "dualsense"], 0, true), ["dji", "dualsense"]);
  assert.equal(pickAfter(null, "desk"), "desk");
  assert.equal(pickAfter("DESK", "desk"), null, "picking it again lets the order decide");
});

test("three seconds of him, played once", () => {
  // 0x0000, 0x7fff, 0x8000 (little-endian) as base64.
  const samples = pcmSamples(Buffer.from([0, 0, 0xff, 0x7f, 0x00, 0x80]).toString("base64"), (text) => Buffer.from(text, "base64").toString("latin1"));
  assert.equal(samples.length, 3);
  assert.equal(samples[0], 0);
  assert.ok(Math.abs(samples[1] - 32767 / 32768) < 1e-6);
  assert.equal(samples[2], -1);
});

test("Core 3.4.0 (N0566): a move keeps mics that aren't plugged in at their place", () => {
  // The clip-on (b) is unplugged; a and c swap on screen.
  assert.deepEqual(mergedMicOrder(["a", "b", "c"], ["c", "a"]), ["c", "b", "a"]);
  assert.deepEqual(mergedMicOrder([], ["c", "a"]), ["c", "a"], "nothing saved yet");
  assert.deepEqual(mergedMicOrder(["a", "b"], ["d", "a"]), ["d", "b", "a"], "a new mic moved up takes the shown place");
  assert.deepEqual(mergedMicOrder(["a", "b"], ["a", "d"]), ["a", "b", "d"], "one never saved goes at the end");
});
