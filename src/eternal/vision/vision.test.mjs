// Core 3.5.0 (drawing 50): Aster Vision's row, question and frame rate comparison; Windows power mode's row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as rules from "./visionRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const clear = { verdict: "clear", reason: "", product: null, source: "scan" };

test("a switch only where the shared check says clear", () => {
  assert.deepEqual(rules.visionRow(clear, false, false), { kind: "switch", on: false });
  assert.equal(rules.visionRow({ ...clear, verdict: "no", product: "Easy Anti-Cheat" }, false, true).kind, "anti-cheat");
  assert.equal(rules.visionRow({ ...clear, verdict: "unsure" }, false, true).kind, "unsure");
  assert.equal(rules.visionRow({ ...clear, verdict: "unsure", source: "asking" }, false, false).kind, "checking");
  assert.equal(rules.visionRow(null, false, false).kind, "checking");
  assert.equal(rules.visionRow(clear, true, true).kind, "not-needed");
});

test("the question asks once for each game", () => {
  assert.equal(rules.visionAsks(undefined), true);
  for (const done of ["pending", "skipped", { before: 60, after: 59, at: 1 }]) assert.equal(rules.visionAsks(done), false);
});

test("the comparison needs enough real readings and says when it costs frames", () => {
  assert.equal(rules.averageFps([60, 0, 60]), null);
  assert.equal(rules.averageFps(Array(30).fill(59.6)), 60);
  assert.equal(rules.compareLine("Ember Reach", 60, 59).costs, false);
  assert.equal(rules.compareLine("Ember Reach", 60, 52).costs, true);
  assert.match(rules.compareLine("Ember Reach", 60, 59).line, /60 fps before, 59 with it/);
  assert.equal(rules.COMPARE_SECONDS, 60);
});

test("the held list adds and takes one game", () => {
  assert.deepEqual(rules.held(["a"], "b", true), ["a", "b"]);
  assert.deepEqual(rules.held(["a", "b"], "b", false), ["a"]);
  assert.deepEqual(rules.held(["b"], "b", true), ["b"]);
});

test("Aster Vision is off by default and its rows stay Core's own", () => {
  const settings = source("../settings.ts");
  assert.match(settings, /asterVision: \{\},/);
  assert.match(settings, /asterVisionHeld: \[\],/);
  assert.match(source("../asterGuards.ts"), /export const ASTER_VISION_ROWS: boolean = false;/);
  const rows = source("./rows.tsx");
  assert.match(rows, /initialId="not-now"/);
  assert.match(rows, /gamePowerMode/);
  assert.match(source("../game/GameSettingsPage.tsx"), /\.\.\.visionPower\.rows/);
  assert.match(source("../../../src-tauri/src/eternal/aster_guards.rs"), /!vision_held\(aster, id\)/);
});
