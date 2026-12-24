// Run with: node --test src/eternal/control/widgetLines.test.mjs
// Core 3.2.0 (tour C1 to C4, board Tour31Widgets): the Core Control widget's words and its CSS rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { batteryWords, padLine, promotes, shortPadName } from "./widgetLines.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("C2: the widget names the Steam Controller in full, without the year", () => {
  assert.equal(shortPadName("steam2026", "Steam Controller (2026)"), "Steam Controller");
  assert.equal(shortPadName("dualsense", "DualSense"), "DualSense");
  assert.equal(shortPadName("generic", "Controller", "PowerA Fusion"), "PowerA Fusion");
  assert.equal(shortPadName("nothing-known", "Odd Pad (v2)"), "Odd Pad");
});

test("C4: battery percent with how it's connected; unknown says only the connection", () => {
  assert.equal(batteryWords(78, "78%", "Bluetooth"), "78% · Bluetooth");
  assert.equal(batteryWords(null, "Wired", "USB"), "Wired");
  assert.equal(batteryWords(null, "Charging", "USB"), "Charging · USB");
  assert.equal(batteryWords(null, null, "Wireless"), "Wireless");
  assert.equal(batteryWords(null, null, null), "");
});

test("C4: what the game sees, and A makes a pad player 1", () => {
  assert.equal(padLine({ player: 1, pads: 2, game: true, hidden: true, name: "Steam Controller" }), "Game sees: Xbox pad (Core Control)");
  assert.equal(padLine({ player: 1, pads: 1, game: true, hidden: false, name: "DualSense" }), "Game sees: your DualSense as it is");
  assert.equal(padLine({ player: 2, pads: 2, game: false, hidden: false, name: "Xbox Series" }), "Player 2 · A makes it player 1");
  assert.equal(promotes(2, 2), true);
  assert.equal(promotes(1, 2), false);
  assert.equal(promotes(0, 1), false, "one pad: A enters as on every widget");
});

test("C1: the page dots sit 14 px above the foot like every widget (no bottom: 0 override)", () => {
  const css = read("./control.css");
  assert.doesNotMatch(css, /\.core-ctl-widget\.is-2[0-9] \.core-wdots\s*\{\s*bottom:\s*0/);
  assert.doesNotMatch(css, /\.core-ctl-widget\.is-31 \.core-wdots\s*\{[^}]*bottom/);
});

test("C3/C4: an unknown battery draws a dim outline, not an empty space", () => {
  const widget = read("./ControlWidget.tsx");
  assert.match(widget, /core-ctl-batt is-unknown/);
  assert.match(read("./control.css"), /\.core-ctl-batt\.is-unknown/);
});
