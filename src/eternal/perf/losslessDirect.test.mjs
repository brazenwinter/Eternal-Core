// Core 3.5.0 (drawing 49): Lossless Scaling's direct way first, the X sheet's live rows, the overlay's temperature.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as rules from "./losslessDirectRules.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const choice = { framegen: "x3", target: 90, flow: 75, scaling: "ls1" };
const status = (over) => ({ installed: true, supported: true, id: "g", game: "G", on: false, worked: null, problem: null,
  profile: { frameGeneration: "LSFG4", mode: "FIXED", multiplier: 2, target: 120, flowScale: 75, scaling: "Off", autoScale: false }, ...over });

test("the direct way only where Aster knows the version; the card says which way", () => {
  assert.equal(rules.directReady(status()), true);
  assert.equal(rules.directReady(status({ supported: false })), false);
  assert.equal(rules.directLine(status({ on: true }), true).line, "Running now · Changes show at once");
  assert.equal(rules.directLine(status({ supported: false }), true).way, "shortcut");
  assert.equal(rules.directLine(null, false).way, "none");
});

test("Core's choice becomes Aster's fields, and starts with the game", () => {
  assert.deepEqual(rules.directFields(choice, true), [["frameGeneration", "LSFG4"], ["mode", "FIXED"], ["multiplier", 3],
    ["flowScale", 75], ["scaling", "LS1"], ["autoScale", true]]);
  assert.deepEqual(rules.directFields({ ...choice, framegen: "adaptive" }, true).slice(1, 3), [["mode", "ADAPTIVE"], ["target", 90]]);
  const off = rules.directFields(choice, false);
  assert.deepEqual(off[0], ["frameGeneration", "Off"]);
  assert.deepEqual(off.at(-1), ["autoScale", false]);
});

test("out of memory is noticed, and the figures follow the pick", () => {
  assert.equal(rules.outOfMemory("Lossless Scaling stopped: the graphics card was running out of memory."), true);
  assert.equal(rules.outOfMemory("Start a game to scale it."), false);
  assert.equal(rules.shownFps(60, { ...choice, framegen: "x2" }), 120);
  assert.equal(rules.shownFps(40, { ...choice, framegen: "adaptive", target: 120 }), 120);
  assert.equal(rules.shownFps(null, choice), null);
  assert.equal(rules.nextOf(rules.FRAME_STEPS, "adaptive"), "x2");
});

test("the tile uses the direct way first and the shortcut press waits for it", () => {
  const tiles = source("../controlCenter/perfTiles.tsx");
  assert.match(tiles, /if \(directOn\) runBusy\("frames", applyDirect\(game, choice, true, true\)/);
  assert.match(tiles, /t\("Flow detail"\)/);
  assert.match(tiles, /t\("Kept for \{game\} only"/);
  assert.match(source("../lossless/lossless.tsx"), /directReady\(await refreshLosslessDirect\(game\)\)/);
  assert.match(source("./Figures.tsx"), /gpuText\(frame\.gpu, frame\.gpuTemp\)/);
  assert.match(source("../../../src-tauri/src/eternal/perf_overlay.rs"), /gpu_temp: Option<f64>/);
});

test("item 31: driver rows never say up to date unless AMD's page does", async () => {
  const { newestWords } = await import("../devices/amdRules.ts");
  assert.equal(newestWords({ source: "amd", version: "25.12.1", upToDate: true, note: null }, false).value, "Up to date");
  assert.equal(newestWords({ source: "amd", version: "25.12.1", upToDate: false, note: null }, false).value, "25.12.1 is out");
  const wu = newestWords({ source: "windows-update", version: "AMD driver", upToDate: true, note: "x" }, false);
  assert.notEqual(wu.value, "Up to date");
  assert.match(wu.detail, /Windows Update/);
  assert.notEqual(newestWords({ source: "none", version: null, upToDate: false, note: "x" }, false).value, "Up to date");
  assert.match(source("../devices/amd.ts"), /id: "core-amd-software"/);
});

test("item 36: only the main window asks for the download line", async () => {
  const queue = source("../downloads/queue.ts");
  assert.match(queue, /if \(!mainWindow\) return;/);
  assert.match(queue, /if \(isTauri && mainWindow\)/);
  assert.match(source("../../../src-tauri/src/eternal/dock.rs"), /overlay=core-dock/);
});

test("OptiScaler's own folder in Core's engine, only where the release knows it", () => {
  const opti = source("../../../src-tauri/src/eternal/optiscaler.rs");
  assert.match(opti, /const OWN: &str = "core-optiscaler";/);
  assert.match(opti, /has\("Libraries", "OptiDllPath"\)/);
  assert.match(opti, /remove_empty_own\(&folder\)/);
});
