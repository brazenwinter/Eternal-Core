// Core 3.1.0 (emulation item 10): Change disc while playing.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { canChange, discValue } from "./discRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("Core changes discs where the emulator lets it, and says so where it can't", () => {
  assert.equal(canChange({ discs: 3, current: 1, way: "retroarch", line: "" }), true);
  assert.equal(canChange({ discs: 2, current: 1, way: "duckstation", line: "" }), true);
  assert.equal(canChange({ discs: 2, current: 1, way: "dolphin", line: "" }), false);
  assert.equal(canChange({ discs: 2, current: 1, way: "none", line: "" }), false);
  assert.equal(discValue({ discs: 3, current: 2, way: "retroarch", line: "" }), "2/3");
  assert.equal(discValue({ discs: 3, current: 2, way: "none", line: "" }), undefined);
});

test("the row sits in Now Playing's options and Core's in-game menu", () => {
  assert.match(source("../controlCenter/slot.tsx"), /\.\.\.discRows\(game, leave\)/);
  assert.match(source("./emulators.tsx"), /core-emu-disc/);
  // It gives the game the screen back before the disc goes in.
  assert.match(source("./discs.tsx"), /leave\(\(\) => void nextDisc\(game\.id\), true\)/);
});
