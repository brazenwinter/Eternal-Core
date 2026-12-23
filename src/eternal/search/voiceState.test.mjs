// Core 2.5.0: the page's side of the voice contract (voiceState.ts), and the bridge's promises (voice.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { nextVoice } from "./voiceState.ts";

const idle = { listening: false, words: "", final: "", error: null, phase: "idle", level: 0, mic: null, engine: null, reason: null, detail: null };
function run(events, start = idle) {
  let state = { ...start };
  let finished;
  for (const event of events) {
    const step = nextVoice(state, event);
    state = { ...state, ...step.state };
    if (step.finished) finished = step.finished;
  }
  return { state, finished };
}

test("preparing never counts as listening; ready does", () => {
  const preparing = run([{ kind: "preparing", mic: "DualSense Wireless Controller", turn: 1 }]);
  assert.equal(preparing.state.phase, "preparing");
  assert.equal(preparing.state.listening, true);
  assert.equal(preparing.state.mic, "DualSense Wireless Controller");
  const ready = run([{ kind: "preparing", mic: null }, { kind: "ready", mic: "DJI Mic 3", engine: "core" }]);
  assert.equal(ready.state.phase, "listening");
  assert.equal(ready.state.mic, "DJI Mic 3");
  assert.equal(ready.state.engine, "core");
});

test("levels stay between 0 and 1", () => {
  assert.equal(run([{ kind: "level", level: 0.4 }]).state.level, 0.4);
  assert.equal(run([{ kind: "level", level: 3 }]).state.level, 1);
  assert.equal(run([{ kind: "level", level: Number.NaN }]).state.level, 0);
});

test("words and phrases build what was said; done hands it over", () => {
  const { state, finished } = run([
    { kind: "preparing" }, { kind: "ready", engine: "windows" }, { kind: "words", text: "open" },
    { kind: "phrase", text: "open persona three" }, { kind: "done", reason: null, detail: null, engine: "windows" },
  ]);
  assert.equal(finished.text, "open persona three");
  assert.equal(state.listening, false);
  assert.equal(state.phase, "idle");
  assert.equal(state.reason, null);
});

test("no words: the reason and its plain line, and nothing handed over", () => {
  const { state, finished } = run([{ kind: "preparing" }, { kind: "ready" },
    { kind: "done", reason: "silence", detail: "DJI Mic 3 is connected but not sending sound", engine: "core" }]);
  assert.equal(finished.text, "");
  assert.equal(state.reason, "silence");
  assert.equal(state.detail, "DJI Mic 3 is connected but not sending sound");
  const muted = run([{ kind: "done", reason: "muted", detail: "Your mic is muted" }]);
  assert.equal(muted.state.reason, "muted");
});

test("a cancelled request hands nothing over, even with words", () => {
  const { finished, state } = run([{ kind: "phrase", text: "pause" }, { kind: "done", reason: "cancelled" }]);
  assert.equal(finished.text, "");
  assert.equal(state.reason, "cancelled");
});

test("the bridge keeps the contract's names and never logs his words", () => {
  const source = readFileSync(new URL("./voice.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  for (const name of ["export async function startListening", "export function stopListening", "export function cancelListening", "export const useVoice"]) {
    assert.ok(source.includes(name), name);
  }
  for (const command of ["voice_start", "voice_stop", "voice_cancel", "voice_model_state", "voice_model_download", "voice_model_cancel", "voice_duck"]) {
    assert.ok(source.includes(`"${command}"`), command);
  }
  assert.ok(!/api\.log|console\.(log|info|warn)/.test(source), "voice.ts logs nothing");
  const rust = readFileSync(new URL("../../../src-tauri/src/eternal/voice.rs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  // Every log call in the engine is built from counts, times and reasons: none passes the recognised text.
  // (outcome_line takes the outcome but never reads its text: a Rust test holds it to that.)
  const logs = rust.split("\n").filter((line) => /crate::log::(info|warn)/.test(line) && !line.includes("outcome_line"));
  assert.ok(logs.length > 5);
  for (const line of logs) assert.ok(!/\btext\b/.test(line), line);
});
