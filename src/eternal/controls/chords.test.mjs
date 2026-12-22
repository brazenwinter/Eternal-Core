// Core 2.3.0: input.ts's View chords (shortcuts.ts reads them): View + a button is a shortcut and never reaches a screen;
// View alone does nothing, except on a pad with no stick click, where it is L3. Runs the real polling loop, as
// src/inputFocus.test.mjs does.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { focusedLevel, horizontalRepeater } from "../../rightStick.ts";
import { browserPadProfile, genericPad } from "../../padProfiles.ts";

const input = readFileSync(new URL("../../input.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const source = input.slice(input.indexOf("let coreHomePress"), input.indexOf("export function setHomeHandler("))
  + input.slice(input.indexOf("// Core: per-controller button remapping"), input.indexOf("function updatePadOwnership("))
  + input.slice(input.indexOf("const BUTTONS:"), input.indexOf("/** Stops any rumble"))
  + input.slice(input.indexOf("function bindInputWindow("), input.indexOf("export function bindPanelInput("));
const script = stripTypeScriptTypes(source.replace(/^export /gm, ""));

const VIEW = 1 << 4, MENU = 1 << 6, A = 1 << 0, X = 1 << 2, DOWN = 1 << 12;

function controller() {
  let time = 0;
  const events = [], chords = [], handlers = {};
  const document = { hasFocus: () => true, hidden: false, documentElement: { toggleAttribute() {} }, addEventListener(name, fn) { handlers[name] = fn; } };
  const window = { document, navigator: { getGamepads: () => [] }, requestAnimationFrame() {}, addEventListener(name, fn) { handlers[name] = fn; } };
  const entry = { repeatPad: { current: () => false }, verticalStick: { current: undefined } };
  const api = runInNewContext(script + "\nbindInputWindow(window); ({ poll, setNativeNavigation, setCoreChord, setCoreViewAlone })", {
    window, document, focusedLevel, horizontalRepeater, entries: [entry], leadEntry: () => entry, performance: { now: () => time },
    dispatch: (action, repeat, _, phase) => { events.push([action, repeat, phase]); return entry; },
    console: { error(error) { throw error; } }, padProfile: {}, padOwnership: {}, nativeState: null,
    setDevice() {}, claimPad() {}, updatePadOwnership() {}, browserPadProfile, genericPad,
    corePipChord() { chords.push(["pip"]); }, coreCaptureButton() {},
    lastPadPress: 0, lastKeyboardOrPointerAt: 0, recentNativeInput: null, recentBrowserInput: null,
    deferredBrowserInput: null, browserClaim: null, onKey() {}, onMouseSide() {}, markActivity() {},
    installMouseIdle() {}, lastInput: 0,
  });
  api.setCoreChord((_pad, phase, button, held, withView) => chords.push([phase, button, [...held].sort().join("+"), withView]));
  let small = false;
  api.setCoreViewAlone((_pad, phase) => { if (!small) return false; if (phase === "hold") chords.push(["home"]); return true; });
  return {
    events, chords, small: () => { small = true; },
    at(t, buttons) { time = t; api.setNativeNavigation([{ id: 1, axes: [0, 0, 0, 0, 0, 0], buttons }]); api.poll(t); },
  };
}

test("View + X is a chord: X never reaches a screen, View never taps", () => {
  const p = controller();
  p.at(0, 0); p.at(10, VIEW); p.at(30, VIEW | X); p.at(60, VIEW | X); p.at(90, VIEW); p.at(120, 0);
  assert.deepEqual(p.events, []);
  assert.deepEqual(p.chords, [["press", "x", "x", true], ["release", "x", "", true]]);
});

test("a button still held after View is let go stays the chord's until it's let go", () => {
  const p = controller();
  p.at(0, 0); p.at(10, VIEW); p.at(30, VIEW | A); p.at(60, A); p.at(200, A); p.at(260, 0); p.at(300, A);
  assert.deepEqual(p.chords, [["press", "a", "a", true], ["end", undefined, "a", true]]);
  assert.deepEqual(p.events, [["a", false, "press"]]); // only the new press after both were let go
});

test("View alone does nothing on a pad with stick clicks, and is L3 on one without", () => {
  const p = controller();
  p.at(0, 0); p.at(10, VIEW); p.at(100, 0); p.at(110, 0);
  assert.deepEqual(p.events, [["view", false, "press"]]); // App.tsx answers it with nothing in Core
  const q = controller(); q.small();
  q.at(0, 0); q.at(10, VIEW); q.at(100, 0); q.at(110, 0);
  assert.deepEqual(q.events, [["l3", false, "press"]]);
});

test("View held alone 0.6 s on a pad with no stick click is Home, once, and no tap after", () => {
  const p = controller(); p.small();
  p.at(0, 0); p.at(10, VIEW); p.at(500, VIEW); p.at(620, VIEW); p.at(900, VIEW); p.at(950, 0); p.at(960, 0);
  assert.deepEqual(p.chords, [["home"]]);
  assert.deepEqual(p.events, []);
});

test("View + Menu is still picture in picture; View + down can be held", () => {
  const p = controller();
  p.at(0, 0); p.at(10, VIEW); p.at(20, VIEW | MENU); p.at(80, 0);
  assert.deepEqual(p.chords, [["pip"]]);
  const q = controller();
  q.at(0, 0); q.at(10, VIEW); q.at(20, VIEW | DOWN); q.at(1200, VIEW | DOWN); q.at(1300, 0);
  assert.deepEqual(q.chords[0], ["press", "down", "down", true]);
  assert.deepEqual(q.events, []);
});
