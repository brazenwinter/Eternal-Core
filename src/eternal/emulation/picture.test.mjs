// Run with: node --test src/eternal/emulation/picture.test.mjs
// Core 3.1.0, emulation items 7, 19 and 21: the rules behind Emulation graphics' Core rows, and checks that the rows, the
// tile and the launch read the same settings. The black frames table itself is tested in Rust (eternal/picture.rs), where
// the launch enforces it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FLASH_WARNING, RUN_AHEAD_CONSOLES, blackFramesTurnedOn, effectiveValue, inheritedValue, runAheadOn, toggled, tunedText, whyText,
  withPick, withRunAhead, withTrial,
} from "./pictureModel.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n"); // Windows checkouts have CRLF

test("defaults: made for this TV and the console look on, black frames off everywhere", () => {
  const none = {};
  assert.equal(effectiveValue(none, "tuned", {}), true);
  assert.equal(effectiveValue(none, "look", { profile: "ra" }), true);
  for (const scope of [{}, { profile: "ra" }, { game: "g", console: "snes" }, { game: "g", console: "ps2" }]) {
    assert.equal(effectiveValue(none, "blackFrames", scope), false, JSON.stringify(scope));
  }
});

test("the game wins over its profile, the profile over all consoles", () => {
  const p = { all: { look: false, blackFrames: true }, profiles: { ra: { look: true } }, games: { g1: { look: false, blackFrames: false } } };
  assert.equal(effectiveValue(p, "look", { profile: "other" }), false);
  assert.equal(effectiveValue(p, "look", { profile: "ra" }), true);
  assert.equal(effectiveValue(p, "look", { game: "g0", profile: "ra" }), true);
  assert.equal(effectiveValue(p, "look", { game: "g1", profile: "ra" }), false);
  assert.equal(effectiveValue(p, "blackFrames", { game: "g0", console: "snes" }), true);
  assert.equal(effectiveValue(p, "blackFrames", { game: "g1", console: "snes" }), false);
  // Black frames have no profile scope (all consoles and one game), and PS2/PS3 follow their trial row, never "all".
  assert.equal(inheritedValue(p, "blackFrames", { profile: "ra" }), false);
  assert.equal(effectiveValue(p, "blackFrames", { game: "g0", console: "ps2" }), false);
  assert.equal(effectiveValue(withTrial(p, "ps2", true), "blackFrames", { game: "g0", console: "ps2" }), true);
});

test("a press flips the row, and flipping back follows the wider scope again", () => {
  const scope = { game: "g", profile: "ra", console: "snes" };
  const on = toggled({}, "blackFrames", scope);
  assert.deepEqual(on.games, { g: { blackFrames: true } });
  const back = toggled(on, "blackFrames", scope);
  assert.deepEqual(back.games, {}, "the game's own value is gone, not stored as false");
  // All consoles: back to the default removes the value.
  const offAll = toggled({}, "look", {});
  assert.deepEqual(offAll.all, { look: false });
  assert.equal(toggled(offAll, "look", {}).all, undefined);
  // A game that differs from all consoles keeps its own value.
  const allOn = { all: { blackFrames: true } };
  assert.deepEqual(toggled(allOn, "blackFrames", scope).games, { g: { blackFrames: false } });
  // The profile scope.
  assert.deepEqual(toggled({}, "tuned", { profile: "pcsx2" }).profiles, { pcsx2: { tuned: false } });
});

test("run-ahead: one switch per console, SNES and older, on by default where the plan says", () => {
  const on = Object.fromEntries(RUN_AHEAD_CONSOLES.map((entry) => [entry.id, runAheadOn({}, entry.id)]));
  assert.deepEqual(on, { nes: true, fds: false, snes: true, "master-system": true, "mega-drive": true, gb: true, gbc: true });
  for (const heavier of ["gba", "n64", "nds", "ps1"]) assert.equal(runAheadOn({}, heavier), false, heavier);
  assert.equal(runAheadOn(withRunAhead({}, "snes", false), "snes"), false);
  // The same console ids as Rust's table.
  const rust = read("../../../src-tauri/src/eternal/picture.rs");
  for (const entry of RUN_AHEAD_CONSOLES) assert.ok(rust.includes(`("${entry.id}", ${entry.on})`), entry.id);
});

test("the flashing warning shows the first time black frames go on anywhere", () => {
  assert.equal(blackFramesTurnedOn({}, { all: { blackFrames: true } }), true);
  assert.equal(blackFramesTurnedOn({}, { games: { g: { blackFrames: true } } }), true);
  assert.equal(blackFramesTurnedOn({}, withTrial({}, "ps3", true)), true);
  assert.equal(blackFramesTurnedOn({ all: { blackFrames: true } }, { all: { blackFrames: true }, games: { g: { blackFrames: true } } }), false);
  assert.equal(blackFramesTurnedOn({}, { all: { look: false } }), false);
  assert.ok(FLASH_WARNING.split(". ").length <= 2 && !FLASH_WARNING.includes("\n"), "one line");
  const picture = read("./picture.tsx");
  assert.match(picture, /if \(!before\.flashWarned && blackFramesTurnedOn\(before, next\)\)/);
});

test("every reason the launch can report has a line, and none uses an em dash", () => {
  const rust = read("../../../src-tauri/src/eternal/picture.rs");
  const block = rust.match(/pub enum Why \{([\s\S]*?)\}/)[1];
  const reasons = [...block.matchAll(/^\s+(\w+),/gm)].map((match) => match[1][0].toLowerCase() + match[1].slice(1));
  assert.ok(reasons.length >= 10, reasons.join());
  for (const why of reasons) {
    const line = whyText(why);
    assert.ok(line && line.length > 2, why);
    assert.doesNotMatch(line, /\u2014/, why);
  }
  assert.equal(whyText("needsVulkan", "pcsx2"), "Set PCSX2's renderer to Vulkan first");
  for (const file of ["./picture.tsx", "./pictureModel.ts"]) assert.doesNotMatch(read(file), /\u2014/, file);
});

test("hardcore: his pick per game is kept and can be cleared", () => {
  const picked = withPick({}, "g", "blackFrames");
  assert.deepEqual(picked.hardcorePick, { g: "blackFrames" });
  assert.deepEqual(withPick(picked, "g", null).hardcorePick, {});
});

test("made for this TV says the scale and roughly what it reaches", () => {
  assert.equal(tunedText({ scale: 5, height: 2240 }), "5× here, about 4K");
  assert.equal(tunedText({ scale: 4, height: 1792 }), "4× here, about 1440p");
  assert.match(tunedText(null), /whole-number steps/);
});

test("the rows are in the pages that exist, and the tile sits where Upscaling sits", () => {
  const graphics = read("../../components/EmulationGraphicsSettings.tsx");
  assert.match(graphics, /const picture = usePictureGlobal\(!scopeId\);/);
  assert.match(graphics, /\.\.\.\(id === "crt" \? picture\.actions : \[\]\),/);
  assert.match(graphics, /id === "crt" \? picture\.rows\(focus, saving\) : null/);
  const native = read("../../components/EmulatorNativeSettings.tsx");
  assert.match(native, /const pictureRows = usePicturePanelRows\(\{ profile: id, preset, game \}\);/);
  assert.match(native, /if \(isPictureRow\(row\.id\)\) return pictureContext\(row, !!game\);/);
  const tiles = read("../controlCenter/perfTiles.tsx");
  assert.match(tiles, /blackFrames \?\? upscaling/);
  const settings = read("../settings.ts");
  assert.match(settings, /picture: \{\},/);
  // Rust reads the same keys.
  const rust = read("../../../src-tauri/src/eternal/picture.rs");
  assert.match(rust, /aster_value\(settings, &\["eternal", "picture"\]\)/);
  for (const key of ["blackFrames", "runAhead", "hardcorePick", "trial"]) {
    const snake = key.replace(/[A-Z]/g, (letter) => "_" + letter.toLowerCase());
    assert.ok(rust.includes(`pub ${snake}:`), key);
  }
  assert.match(rust, /#\[serde\(rename_all = "camelCase", default\)\]/);
});

test("the launch path takes the picture through small separate calls", () => {
  const emulators = read("../../../src-tauri/src/emulators.rs");
  assert.match(emulators, /crate::eternal::picture::for_launch\(/);
  assert.match(emulators, /&& !picture\.hardcore_yields\(\);/);
  assert.match(emulators, /match picture\.tuned_target\(\)/);
  assert.match(emulators, /crate::eternal::picture::retroarch\(&picture, &mut video,/);
  assert.match(emulators, /crate::eternal::picture::duckstation_recover\(/);
  assert.match(emulators, /crate::eternal::picture::duckstation\(&picture,/);
  assert.match(emulators, /crate::eternal::picture::presenter\(&picture, binary\)/);
  assert.match(emulators, /picture\.take_screen\(\)/);
  const plugin = read("../../../src-tauri/src/eternal/mod.rs");
  assert.match(plugin, /picture::picture_status[,\]]/);
  assert.match(read("../../../src-tauri/src/eternal/build_support.rs"), /"picture_status",/);
});
