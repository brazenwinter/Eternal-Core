// Run with: node --test src/eternal/streams/mpvSmooth.test.mjs
// Core 3.3.0 (N14): smooth motion and display sync go on and off together.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { settleSmoothMotion, smoothStep } from "./mpvSmooth.ts";

test("display sync not on yet is looked at twice more, then both are set off together", () => {
  assert.equal(smoothStep(false, "no", 0), "none");
  assert.equal(smoothStep(true, "yes", 0), "on");
  assert.equal(smoothStep(true, "no", 0), "wait");
  assert.equal(smoothStep(true, null, 1), "wait");
  assert.equal(smoothStep(true, "no", 2), "off");
});

test("a film whose display sync never starts gets both settings off, and one line", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const set = [], lines = [];
  const mpv = { getText: async () => "no", setProperty: async (name, value) => { set.push([name, value]); }, log: (level, line) => lines.push([level, line]) };
  const done = settleSmoothMotion(true, "no", mpv, () => true);
  for (let round = 0; round < 4; round++) { await Promise.resolve(); t.mock.timers.tick(4000); await Promise.resolve(); await Promise.resolve(); }
  await done;
  assert.deepEqual(set, [["interpolation", "no"], ["video-sync", "audio"]]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0][0], "warn");
});

test("the player looks again after its first read", () => {
  const player = readFileSync(new URL("../../views/MpvPlayback.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(player.includes('settleSmoothMotion(engine.smoothMotion, state["display-sync-active"]'));
});
