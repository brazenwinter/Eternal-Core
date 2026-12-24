import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { AUTOPLAY_MS, bestIsReady, countsDown, nextPhase, ringFill, secondsLeft } from "./eternal/streams/autoplayRules.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the countdown reads 3, 2, 1, then plays", () => {
  assert.deepEqual([0, 900, 1100, 2500, 2999, 3000].map((ms) => secondsLeft(ms)), [3, 3, 2, 1, 1, 0]);
  assert.equal(ringFill(AUTOPLAY_MS / 2), 0.5);
  assert.equal(ringFill(AUTOPLAY_MS * 2), 1);
});

test("it waits for a Best match and for the opening press to settle", () => {
  assert.equal(bestIsReady(false, true, 0), false);
  assert.equal(bestIsReady(true, false, 1000), false);
  assert.equal(bestIsReady(true, false, 4000), true);
  assert.equal(bestIsReady(true, true, 0), true);
  assert.equal(nextPhase("waiting", { ready: true, idleMs: 100, elapsedMs: 0 }), "waiting");
  assert.equal(nextPhase("waiting", { ready: true, idleMs: 800, elapsedMs: 0 }), "counting");
  // The opening press's release doesn't count; a move once it has settled does.
  assert.equal(nextPhase("waiting", { ready: false, idleMs: 1900, elapsedMs: 0, sinceArmMs: 2000 }), "waiting");
  assert.equal(nextPhase("waiting", { ready: false, idleMs: 200, elapsedMs: 0, sinceArmMs: 2000 }), "stopped");
});

test("any button stops it; untouched, it plays after four seconds", () => {
  assert.equal(nextPhase("counting", { ready: true, idleMs: 300, elapsedMs: 2000 }), "stopped");
  assert.equal(nextPhase("counting", { ready: true, idleMs: 2600, elapsedMs: 2000 }), "counting");
  assert.equal(nextPhase("counting", { ready: true, idleMs: 4600, elapsedMs: 4000 }), "done");
  assert.equal(nextPhase("stopped", { ready: true, idleMs: 9000, elapsedMs: 9000 }), "stopped");
});

// Core 3.2.0 (final check): ANY press stops it, and so do leaving the screen and the window losing the focus.
test("only a live countdown can be stopped", () => {
  assert.deepEqual(["off", "waiting", "counting", "stopped", "done"].map(countsDown), [false, true, true, false, false]);
});

test("every press counts, whatever took it: pad buttons and sticks, any key, a click or the wheel", () => {
  const input = read("./input.ts");
  assert.match(input, /export const rawIdleFor = \(\) => Date\.now\(\) - Math\.max\(lastInput, lastRawInput\);/);
  // Both pad sources, every frame: the browser's pads and SDL's.
  assert.match(input, /if \(!pad\?\.connected\) continue;\n    noteRawPad\(pad\);/);
  assert.match(input, /if \(pad\.index < 0\) noteRawPad\(pad\);/);
  // Any key at all (before any key is filtered out), and a mouse click or the wheel.
  assert.match(input, /function onKey\(e: KeyboardEvent\) \{\n  if \(e\.isTrusted\) lastRawInput = Date\.now\(\);/);
  assert.match(input, /if \(event\.type === "pointerdown" \|\| event\.type === "wheel"\) lastRawInput = Date\.now\(\);/);
  const autoplay = read("./eternal/streams/autoplay.ts");
  assert.match(autoplay, /idleMs: rawIdleFor\(\)/);
  assert.doesNotMatch(autoplay, /\bidleFor\(\)/);
});

test("leaving the screen or the window losing the focus stops it for good; a new ask to watch starts a new one", () => {
  const autoplay = read("./eternal/streams/autoplay.ts");
  assert.match(autoplay, /window\.addEventListener\("blur", blurred\)/);
  assert.match(autoplay, /document\.addEventListener\("visibilitychange", hidden\)/);
  assert.match(autoplay, /if \(!armed \|\| !on \|\| spent\.current\.has\(armed\)\)/);
  assert.match(autoplay, /if \(countsDown\(phase\)\) \{ spent\.current\.add\(armed\);/);
  const tab = read("./views/StreamingTab.tsx");
  assert.match(tab, /if \(watch\) setArmAsk\(\(n\) => n \+ 1\);/);
  assert.match(tab, /autoArm === sourceId \? `\$\{autoArm\}#\$\{armAsk\}` : null/);
});
