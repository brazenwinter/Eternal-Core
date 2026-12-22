// Run with: node --experimental-strip-types --test src/eternal/media/pipBigRow.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { BIG_IDLE_MS, BIG_ROW, bigMayFade, bigRowEnabled, pressActsWhileFaded, settleBigFocus, stepBigFocus } from "./pipBigRow.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the row has the nine controls of the board, in order", () => {
  assert.deepEqual([...BIG_ROW], ["back", "play", "forward", "subtitles", "audio", "next", "corner", "full", "close"]);
});

test("left and right skip what can't be pressed and stop at the ends", () => {
  const bare = { hasNext: false, canFull: true };
  assert.equal(stepBigFocus("forward", 1, bare), "corner"); // no subtitles, audio or next episode
  assert.equal(stepBigFocus("corner", -1, bare), "forward");
  assert.equal(stepBigFocus("close", 1, bare), "close");
  assert.equal(stepBigFocus("back", -1, bare), "back");
  const full = { subtitles: null, audio: "English", audioTracks: 2, hasNext: true, canFull: true };
  assert.equal(stepBigFocus("forward", 1, full), "subtitles");
  assert.equal(stepBigFocus("audio", 1, full), "next");
  assert.equal(stepBigFocus("corner", 1, { canFull: false }), "close");
});

test("subtitles count when off; one audio track can't switch", () => {
  assert.ok(bigRowEnabled("subtitles", { subtitles: null }));
  assert.ok(!bigRowEnabled("subtitles", {}));
  assert.ok(!bigRowEnabled("audio", { audio: "English", audioTracks: 1 }));
  assert.ok(bigRowEnabled("audio", { audio: "English", audioTracks: 3 }));
});

test("a button that goes away hands the focus to Pause", () => {
  assert.equal(settleBigFocus("next", { hasNext: false }), "play");
  assert.equal(settleBigFocus("close", {}), "close");
});

test("the controls fade after 10 s, never while paused, counting down or holding", () => {
  assert.equal(BIG_IDLE_MS, 10_000);
  assert.ok(bigMayFade({ playing: true, nextShowing: false, holding: false }));
  assert.ok(!bigMayFade({ playing: false, nextShowing: false, holding: false }));
  assert.ok(!bigMayFade({ playing: true, nextShowing: true, holding: false }));
  assert.ok(!bigMayFade({ playing: true, nextShowing: false, holding: true }));
});

test("after the fade, the first press only wakes them (hold B still closes)", () => {
  for (const button of ["a", "b", "left", "right", "up", "down", "lb", "rb", "x"]) assert.ok(!pressActsWhileFaded(button), button);
  assert.ok(pressActsWhileFaded("hold-b"));
});

test("Home never stays see-through behind picture in picture", () => {
  const mpv = source("../../views/MpvPlayback.tsx");
  assert.match(mpv, /const seeThrough = streamSeeThrough\(started, videoOut, pipHeld\);/);
  const home = source("../streams/pipHome.ts");
  assert.match(home, /return started && videoOut && !held;/);
  assert.match(source("../streams/streams.css"), /html\.core-pip-holds-stream \.app > \.aster-streaming-player \{ visibility: hidden;/);
});

test("hold B closes after one second, as the control rules say", () => {
  const rust = source("../../../src-tauri/src/eternal/pip.rs");
  assert.match(rust, /const HOLD_B: std::time::Duration = std::time::Duration::from_millis\(1000\);/);
  assert.match(source("./PipBigInput.tsx"), /CONFIRM_MS/);
});
