// Core 3.1.0 (emulation item 4): Consoles rows and the Play check.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { consolesToCheck, playLabel, stateLabel } from "./readinessRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("each console is checked once, and DS always", () => {
  assert.deepEqual(consolesToCheck(["psx", null, "ps2", "psx", undefined]), ["psx", "ps2", "nds"]);
  assert.deepEqual(consolesToCheck([]), ["nds"]);
});

test("one state, one short value; the Play button keeps its word", () => {
  assert.equal(stateLabel("ready"), "Ready");
  assert.equal(stateLabel("bios"), "BIOS missing");
  assert.equal(playLabel("Play", "Can't start"), "Play · Can't start");
  assert.equal(playLabel("Play", null), "Play");
});

test("the rows fix the one thing missing, and BIOS comes only from his RomM", () => {
  const rows = source("./readiness.tsx");
  assert.match(rows, /"romm_fetch_bios"/);
  assert.match(rows, /installEmulator\(preset/);
  assert.match(rows, /setFlow\("emulationLibrarySetup"\)/);
  assert.doesNotMatch(rows, /https?:\/\//, "no public BIOS address anywhere");
  assert.doesNotMatch(rows, /—/, "no em dashes in UI text");
});

test("a file that can't start stops the press with its reason", () => {
  const rows = source("./readiness.tsx");
  // 3.1.0 second wave (board M31Ready): the sheet says why, with Try anyway, instead of a passing toast.
  assert.match(rows, /if \(check\.blocking\) \{ useReadiness\.setState\(\{ blocked: \{ line, play: action\.run \} \}\); return; \}/);
});
